import asyncio
from contextlib import aclosing
from datetime import datetime, timedelta, timezone
from html import escape
from io import BytesIO
import logging
import re
from urllib.parse import urlsplit
from uuid import uuid4

from fastapi import HTTPException, UploadFile
from pydantic import ValidationError
from sqlalchemy import select, text, update

from backend.api import apply_task_patch, insert_task, insert_task_reminder, lock_task_patch, transcribe_upload
from backend.config import settings
from backend.models import (
    ChatConversation, NotificationDelivery, NotificationEvent, TaskReminder, TelegramBot, TelegramLinkToken, User,
)
from backend.permissions import require_task
from backend.schemas import ChatMessageResponse, ChatTurnRequest, TaskCreate, TaskReminderCreate
from backend.services import chat_apply, chat_service
from backend.services.chat_tools import local_time
from backend.services.telegram_client import (
    MAX_FILE_BYTES, MAX_MESSAGE_UNITS, TelegramClient, TelegramError, clip_text, lock_bot,
    remember_identity, resolve_token, utf16_length,
)
from backend.services.telegram_digest import digest_text, user_zone


logger = logging.getLogger(__name__)
LINK_LOCK_ID = 734284012
COMMANDS = {
    "start": "Get instructions to connect Jotty",
    "today": "Show today's digest",
    "add": "Add a task to the Inbox",
    "new": "Start a new Assistant conversation",
    "help": "Show this command list",
}
BUSY = "Still working on your last message."
UNAVAILABLE = "The Assistant is unavailable. /add still works."
EMPTY_DIGEST = "You have no open tasks."
LINK_ERROR = "That Jotty link code is invalid or expired. Generate a fresh code in Settings → Notifications."
COMMAND = re.compile(r"/([a-z]+)(?:@([A-Za-z0-9_]+))?(?:\s([\s\S]*))?\Z")
MARKDOWN = re.compile(r"\*\*([^\n]+?)\*\*|(?<!!)\[([^\]\n]+)\]\((/tasks/\d{1,10}|https?://[^\s)]+)\)")


def unlink_account(user):
    user.telegram_chat_id = None
    user.telegram_username = None
    user.telegram_linked_at = None


async def lock_links(db):
    await db.execute(text("SELECT pg_advisory_xact_lock(:key)"), {"key": LINK_LOCK_ID})


async def retire_links(db, user_id, now):
    await db.execute(update(TelegramLinkToken).where(
        TelegramLinkToken.user_id == user_id, TelegramLinkToken.consumed_at.is_(None),
    ).values(consumed_at=now))


async def consume_link(sessions, code, chat_id, username, *, pasted=False, cancel=False):
    async with sessions.begin() as db:
        await lock_links(db)
        link = await db.scalar(select(TelegramLinkToken).where(TelegramLinkToken.token == code))
        now = datetime.utcnow()
        if (link is None or link.consumed_at or link.expires_at <= now
                or link.chat_id != (chat_id if pasted else None)):
            return False, LINK_ERROR
        user = await db.get(User, link.user_id, with_for_update=True)
        if user is None or user.status != 0:
            return False, "That Jotty account is unavailable."
        link.consumed_at = now
        if cancel:
            return True, "Connection cancelled."
        previous = await db.scalar(select(User).where(User.telegram_chat_id == chat_id, User.id != user.id)
                                   .with_for_update())
        if previous:
            unlink_account(previous)
            await db.flush()
        user.telegram_chat_id = chat_id
        user.telegram_username = username
        user.telegram_linked_at = now
        return True, f"Connected to Jotty for {user.username}."


def private_chat(message, sender):
    chat = message.get("chat") or {}
    chat_id = chat.get("id")
    if type(chat_id) is int and chat_id > 0 and chat.get("type") == "private" and sender.get("id") == chat_id:
        return str(chat_id)
    return None


async def linked_user(db, chat_id, *, lock=False):
    query = select(User).where(User.telegram_chat_id == chat_id, User.status == 0)
    return await db.scalar(query.with_for_update() if lock else query)


class TelegramPoller:
    def __init__(self):
        self.changed = asyncio.Event()
        self._token = None
        self._username = None
        self._state = "connecting"
        self._error = None
        self.turns = {}

    def wake(self):
        self._token = None
        self._username = None
        self.changed.set()

    def state(self, token):
        if not token:
            return "off", None
        if token != self._token:
            return "connecting", None
        return self._state, self._error

    def username(self, token):
        return self._username if token == self._token else None

    async def stop_turns(self):
        jobs = list(self.turns.values())
        for job in jobs:
            job.cancel()
        await asyncio.gather(*jobs, return_exceptions=True)
        self.turns.clear()

    async def interruptible(self, operation):
        action = asyncio.create_task(operation)
        changed = asyncio.create_task(self.changed.wait())
        try:
            await asyncio.wait((action, changed), return_when=asyncio.FIRST_COMPLETED)
            return None if self.changed.is_set() else action.result()
        finally:
            for job in (action, changed):
                if not job.done():
                    job.cancel()
            await asyncio.gather(action, changed, return_exceptions=True)

    async def prepare(self, client):
        identity = await client.identity()
        await client.check_webhook()
        await client.call("deleteWebhook", {"drop_pending_updates": False})
        await client.call("setMyCommands", {
            "commands": [{"command": name, "description": description} for name, description in COMMANDS.items()],
        })
        return identity

    async def run(self, sessions):
        active_token = identity = None
        delay = 1
        try:
            while True:
                self.changed.clear()
                token = None
                try:
                    async with sessions() as db:
                        token, _ = resolve_token(await db.get(TelegramBot, 1))
                    if token != active_token:
                        await self.stop_turns()
                        active_token, identity, delay = token, None, 1
                        self._username = None
                    if self.changed.is_set():
                        continue
                    if not token:
                        await self.changed.wait()
                        continue

                    client = TelegramClient(token)
                    self._token = token
                    if identity is None:
                        self._state, self._error = "connecting", None
                        candidate = await self.interruptible(self.prepare(client))
                        if candidate is None:
                            continue
                        async with sessions.begin() as db:
                            bot = await lock_bot(db)
                            if resolve_token(bot)[0] != token:
                                continue
                            remember_identity(bot, candidate)
                        identity = candidate
                        self._state, self._error = "ok", None
                    self._username = identity[1]

                    async with sessions() as db:
                        bot = await db.get(TelegramBot, 1)
                        if resolve_token(bot)[0] != token:
                            continue
                        offset = bot.last_update_id if bot else None
                    payload = {"timeout": 25, "allowed_updates": ["message", "callback_query"]}
                    if offset is not None:
                        payload["offset"] = offset + 1
                    updates = await self.interruptible(client.call("getUpdates", payload, timeout=35))
                    if self.changed.is_set():
                        continue
                    if not isinstance(updates, list):
                        raise TelegramError()
                    self._state, self._error, delay = "ok", None, 1
                    for item in sorted(
                        (item for item in updates if isinstance(item, dict)
                         and type(item.get("update_id")) is int and 0 <= item["update_id"] < 2**63 - 1),
                        key=lambda item: item["update_id"],
                    ):
                        if self.changed.is_set():
                            break
                        if await self.commit_offset(sessions, token, identity[0], item["update_id"]):
                            try:
                                await self.handle_update(sessions, client, item, identity[1])
                            except Exception:
                                logger.warning("Telegram update %s failed", item["update_id"])
                    # Fake or impatient Telegram servers may return immediately.
                    await asyncio.sleep(0)
                except Exception as error:
                    if self.changed.is_set():
                        continue
                    retry = error.retry_after if isinstance(error, TelegramError) else None
                    self._token = token
                    self._state = "error"
                    self._error = str(error) if isinstance(error, TelegramError) else "Jotty could not poll Telegram."
                    logger.warning("Telegram polling failed. %s", self._error)
                    try:
                        await asyncio.wait_for(self.changed.wait(), timeout=max(delay, retry or 0))
                    except TimeoutError:
                        pass
                    delay = min(60, delay * 2)
        finally:
            await self.stop_turns()

    async def commit_offset(self, sessions, token, bot_id, update_id):
        async with sessions.begin() as db:
            bot = await lock_bot(db)
            if (resolve_token(bot)[0] != token or bot.bot_id != bot_id
                    or (bot.last_update_id is not None and bot.last_update_id >= update_id)):
                return False
            bot.last_update_id = update_id
            return True

    async def handle_update(self, sessions, client, item, bot_username):
        if callback := item.get("callback_query"):
            await self.handle_callback(sessions, client, callback)
            return
        message = item.get("message") or {}
        sender = message.get("from") or {}
        chat_id = private_chat(message, sender)
        if chat_id is None:
            return
        content = message.get("text") or ""
        match = COMMAND.fullmatch(content)
        command, mention, argument = match.groups() if match else (None, None, None)
        if mention and mention.casefold() != bot_username.casefold():
            return
        if command == "start" and argument and argument.strip():
            _, outcome = await consume_link(sessions, argument.strip(), chat_id, sender.get("username"))
            await client.send(chat_id, outcome)
            return

        async with sessions.begin() as db:
            user = await linked_user(db, chat_id, lock=True)
            if user is None or command == "start":
                outcome = f"Your Telegram chat ID is {chat_id}. Enter it in Jotty Settings → Notifications."
            elif command == "help":
                outcome = "\n".join(f"/{name} — {description}" for name, description in COMMANDS.items())
            elif command == "today":
                outcome = await digest_text(db, user.id, datetime.now(user_zone(user.timezone))) or EMPTY_DIGEST
            elif command == "add":
                if not argument or not argument.strip() or "\x00" in argument:
                    outcome = "Usage: /add <task text>"
                else:
                    await insert_task(db, TaskCreate(content=argument), user.id)
                    outcome = "Task added to your Inbox."
            elif command == "new":
                user.telegram_conversation_id = None
                outcome = "Your next message will start a new Assistant conversation."
            elif user.id in self.turns:
                outcome = BUSY
            elif content.strip() or message.get("voice") or message.get("audio"):
                user_id = user.id
                outcome = None
            else:
                outcome = "Send text or voice only."

        if outcome is not None:
            await client.send(chat_id, outcome)
        else:
            self.turns[user_id] = asyncio.create_task(self.assistant(
                sessions, client, chat_id, user_id, content, message.get("voice") or message.get("audio"),
            ))

    async def handle_callback(self, sessions, client, callback):
        answer = outcome = None
        try:
            message = callback.get("message") or {}
            sender = callback.get("from") or {}
            chat_id = private_chat(message, sender)
            if chat_id is None:
                return
            data = client.verify_callback(chat_id, callback.get("data") or "")
            parts = data.split(":")
            if len(parts) != 3:
                answer = "This button is no longer available."
                return
            kind, action, value = parts
            if kind == "l" and action in {"y", "n"}:
                ok, detail = await consume_link(sessions, value, chat_id, sender.get("username"),
                                                pasted=True, cancel=action == "n")
                if ok:
                    outcome = detail
                else:
                    answer = detail
            elif value.isascii() and value.isdecimal() and len(value) <= 10 and 0 < int(value) < 2**31:
                async with sessions.begin() as db:
                    user = await linked_user(db, chat_id, lock=True)
                    if user is None:
                        answer = "Link this chat in Jotty Settings → Notifications."
                    elif kind == "p" and action in {"a", "d"}:
                        outcome = await proposal_action(db, user.id, int(value), action)
                    elif kind == "r" and action in {"d", "s", "t"}:
                        outcome = await reminder_action(db, user, int(value), action)
                    else:
                        answer = "This button is no longer available."
            else:
                answer = "This button is no longer available."
        except HTTPException as error:
            answer = str(error.detail)
        except Exception:
            answer = "Jotty could not handle this button."
            raise
        finally:
            try:
                await client.answer(callback["id"], answer)
            except TelegramError:
                logger.warning("Telegram callback acknowledgement failed")
        if outcome:
            original = message.get("text") or ""
            outcome = clip_text(outcome, 1500)
            suffix = f"\n\n{outcome}"
            edited = clip_text(original, MAX_MESSAGE_UNITS - utf16_length(suffix)) + suffix if original else outcome
            if original.endswith(suffix):
                return
            try:
                await client.edit(chat_id, message["message_id"], edited)
            except TelegramError as error:
                if error.status_code != 400:
                    raise

    async def typing(self, client, chat_id):
        while True:
            try:
                await client.call("sendChatAction", {"chat_id": chat_id, "action": "typing"})
            except TelegramError:
                pass
            await asyncio.sleep(4)

    async def assistant(self, sessions, client, chat_id, user_id, content, audio):
        turn = None
        typing = asyncio.create_task(self.typing(client, chat_id))
        try:
            if audio:
                try:
                    if (audio.get("duration", 0) > 300 or audio.get("file_size", 0) > MAX_FILE_BYTES):
                        raise TelegramError(413)
                    filename, content_bytes = await client.get_file(audio["file_id"])
                    with BytesIO(content_bytes) as file:
                        content = await transcribe_upload(UploadFile(file, filename=filename))
                except TelegramError as error:
                    await client.send(chat_id, "Audio must be at most 5 minutes and 10 MB."
                                      if error.status_code == 413 else "Jotty could not download that audio.")
                    return
                except (HTTPException, KeyError):
                    await client.send(chat_id, "Jotty could not transcribe that audio.")
                    return

            try:
                payload = ChatTurnRequest(turn_id=uuid4(), text=content)
            except ValidationError:
                await client.send(chat_id, "Send a message with 1 to 8000 characters of text.")
                return

            async with sessions.begin() as db:
                user = await linked_user(db, chat_id, lock=True)
                if user is None or user.id != user_id:
                    return
                conversation = await db.get(ChatConversation, user.telegram_conversation_id) if user.telegram_conversation_id else None
                cutoff = datetime.now(timezone.utc) - timedelta(hours=12)
                if (conversation is None or conversation.user_id != user_id or conversation.updated_at < cutoff):
                    conversation = ChatConversation(user_id=user_id, title="Telegram")
                    db.add(conversation)
                    await db.flush()
                    user.telegram_conversation_id = conversation.id
                first, assistant = await chat_service.begin_turn(db, conversation.id, user_id, payload)
                turn = chat_service.Turn(conversation.id, assistant.id, user_id, None, user.timezone, user.is_admin)

            if audio:
                await send_formatted(client, chat_id, [("I heard: " + content, "", "")])
            async with aclosing(chat_service.run_turn(turn, first)) as events:
                async for event in events:
                    if event["type"] == "message":
                        reply = ChatMessageResponse.model_validate(event["message"])
                        async with sessions() as db:
                            current = await linked_user(db, chat_id)
                            allowed = current is not None and current.id == user_id
                        if allowed:
                            await send_assistant_reply(client, chat_id, reply, turn.timezone_name)
        except chat_service.TurnConflict:
            await client.send(chat_id, BUSY)
        except asyncio.CancelledError:
            if turn is not None:
                await chat_service.finish_turn(turn, "stopped")
            raise
        except Exception:
            if turn is not None:
                await chat_service.finish_turn(turn, "error", "Jotty could not finish this chat turn.")
            logger.warning("Telegram Assistant turn failed for user %s", user_id)
        finally:
            typing.cancel()
            await asyncio.gather(typing, return_exceptions=True)
            self.turns.pop(user_id, None)


async def proposal_action(db, user_id, proposal_id, action):
    if action == "d":
        view = await chat_apply.dismiss(db, proposal_id, user_id)
        return "Proposal dismissed." if view.status == "dismissed" else "This proposal is no longer pending."
    try:
        await chat_apply.apply(db, proposal_id, user_id, selected=None)
        return "Changes applied."
    except chat_apply.ApplyConflict as error:
        return error.detail


async def reminder_action(db, user, delivery_id, action):
    delivery = await db.scalar(select(NotificationDelivery).where(
        NotificationDelivery.id == delivery_id, NotificationDelivery.user_id == user.id,
        NotificationDelivery.channel == "telegram",
    ).with_for_update())
    if delivery is None or delivery.status != "sent":
        raise HTTPException(404, "This reminder is no longer available.")
    if delivery.acted_at is not None:
        return "This reminder was already handled."
    event = await db.get(NotificationEvent, delivery.event_id)
    if not event or event.kind != "task_reminder_due" or event.user_id != user.id or event.task_id is None:
        raise HTTPException(404, "This reminder is no longer available.")
    try:
        if action == "d":
            patch = {"status": "completed"}
            task, projects = await lock_task_patch(db, event.task_id, user.id, patch)
        else:
            task = await require_task(db, event.task_id, user.id, "write", lock=True)
    except HTTPException:
        raise HTTPException(404, "That task was deleted or can no longer be edited.") from None
    now = datetime.utcnow()
    delivery.acted_at = now
    if task.status == "completed":
        return "That task is already completed."
    if action == "d":
        await apply_task_patch(db, task, user.id, patch, projects)
        return "Task completed."
    zone = user_zone(user.timezone)
    if action == "s":
        when = now + timedelta(hours=1)
    else:
        original = await db.get(TaskReminder, event.reminder_id)
        if original is None:
            raise HTTPException(404, "This reminder is no longer available.")
        tomorrow = local_time(now, zone).date() + timedelta(days=1)
        when = datetime.combine(tomorrow, local_time(original.reminder, zone).time(), zone)
    reminder = insert_task_reminder(db, task, TaskReminderCreate(reminder=when))
    return f"Reminder set for {local_time(reminder.reminder, zone):%Y-%m-%d %H:%M}."


def markup_spans(content, citations):
    position = 0
    for match in MARKDOWN.finditer(content):
        yield content[position:match.start()], "", ""
        position = match.end()
        bold, label, href = match.groups()
        if bold:
            for value, opening, closing in markup_spans(bold, citations):
                yield value, "<b>" + opening, closing + "</b>"
            continue
        if href.startswith("/tasks/"):
            citation = citations.get(int(href.rsplit("/", 1)[-1]))
            label = citation or label
            base = settings.WEBHOOK_PUBLIC_URL or settings.PUBLIC_URL
            href = base.rstrip("/") + href if citation and base else ""
        try:
            parsed = urlsplit(href)
            escaped_href = escape(href)
            valid = parsed.scheme in {"http", "https"} and parsed.hostname and utf16_length(escaped_href) < 1000
        except ValueError:
            valid = False
        yield (label, f'<a href="{escaped_href}">', "</a>") if valid else (label, "", "")
    yield content[position:], "", ""


def formatted_chunks(spans):
    plain, html, used = [], [], 0
    for value, opening, closing in spans:
        overhead = utf16_length(opening + closing)
        raw, encoded = [], []
        for char in value:
            escaped = escape(char)
            size = utf16_length(escaped)
            if used + overhead + size > MAX_MESSAGE_UNITS:
                if raw:
                    plain.append("".join(raw))
                    html.append(opening + "".join(encoded) + closing)
                if plain:
                    yield "".join(plain), "".join(html)
                plain, html, used, raw, encoded = [], [], 0, [], []
            raw.append(char)
            encoded.append(escaped)
            used += size
        if raw:
            plain.append("".join(raw))
            html.append(opening + "".join(encoded) + closing)
            used += overhead
    if plain:
        yield "".join(plain), "".join(html)


async def send_formatted(client, chat_id, spans, keyboard=None):
    chunks = [(plain, html) for plain, html in formatted_chunks(spans) if plain.strip()]
    for index, (plain, html) in enumerate(chunks):
        markup = keyboard if index == len(chunks) - 1 else None
        try:
            await client.send(chat_id, html, markup, parse_mode="HTML")
        except TelegramError as error:
            if error.status_code != 400:
                raise
            await client.send(chat_id, plain, markup)


def proposal_value(field, value, zone):
    if value is None:
        return "None"
    if isinstance(value, list):
        return ", ".join(proposal_value(field, item, zone) for item in value) or "None"
    if field in {"due_date", "reminders"}:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
        return parsed.astimezone(zone).strftime("%Y-%m-%d %H:%M")
    return str(value)


async def send_assistant_reply(client, chat_id, reply, timezone_name):
    if reply.status == "error":
        await client.send(chat_id, UNAVAILABLE)
        return
    if reply.text:
        await send_formatted(client, chat_id, markup_spans(reply.text, {
            task.id: task.content for task in reply.tasks if task.id is not None
        }))
    if proposal := reply.proposal:
        zone = user_zone(timezone_name)
        spans = [(proposal.summary, "<b>", "</b>")]
        titles = {row.key: row.title for row in proposal.rows}
        if proposal.new_project:
            spans.append((f"\nNew project: {proposal.new_project.name}", "", ""))
        for row in proposal.rows:
            spans.append((f"\n\n{row.kind.title()} {row.title}", "<b>", "</b>"))
            if row.project_name:
                spans.append((f"\nProject: {row.project_name}", "", ""))
            if row.parent_key:
                spans.append((f"\nSubtask of {titles[row.parent_key]}", "", ""))
            for change in row.changes:
                name = change.field.replace("_", " ").capitalize()
                value = proposal_value(change.field, change.after, zone)
                if row.kind != "create":
                    value = f"{proposal_value(change.field, change.before, zone)} → {value}"
                spans.append((f"\n{name}: {value}", "", ""))
            if row.warning:
                spans.append((f"\nWarning: {row.warning}", "", ""))
        buttons = []
        if proposal.rows and all(row.available for row in proposal.rows):
            count = len(proposal.rows)
            buttons.append(("Apply" if count == 1 else f"Apply all {count}", f"p:a:{proposal.id}"))
        buttons.append(("Dismiss", f"p:d:{proposal.id}"))
        await send_formatted(client, chat_id, spans, client.keyboard(chat_id, buttons))


poller = TelegramPoller()
