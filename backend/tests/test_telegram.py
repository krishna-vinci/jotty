"""Telegram bot acceptance against disposable PostgreSQL and fake transports."""
import asyncio
from collections import deque
from datetime import date, datetime, timedelta, timezone
import importlib
import json
import logging
import os
from pathlib import Path
import unittest
from unittest.mock import AsyncMock, patch
from uuid import uuid4

from alembic.migration import MigrationContext
from alembic.operations import Operations
from fastapi import Depends, Header
import httpx
from sqlalchemy import delete, select, text, update
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from backend.config import settings
from backend.db import get_db
from backend.main import app
from backend.models import (
    Base, ChatConversation, ChatMessage, ChatProposal, NotificationDelivery, NotificationEvent,
    Project, ProjectUserShare, Task, TaskAssignee, TaskReminder, TelegramBot, TelegramLinkToken,
    User, WebPushDelivery, WebPushSubscription,
)
from backend.routers import notifications
from backend.services import chat_service, notification_service, telegram_bot, telegram_client, telegram_digest
from backend.services.auth_service import get_current_user
from backend.services.telegram_client import TelegramClient, TelegramError, utf16_length


TOKEN = "123456:fixture-token"
OTHER_TOKEN = "654321:fixture-other"
PATH = "/v1/notifications/telegram"
PI_FIXTURE = json.loads(Path(__file__).with_name("fixtures").joinpath("chat_pi_round.json").read_text())
PREFERENCES = {"notifications_enabled": True, "reminder_notifications": True, "daily_digest_enabled": True}
DIGEST_NOW = datetime(2026, 12, 8, 2, 30, tzinfo=timezone.utc)  # 08:00 in Kolkata


class TelegramTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        url = os.getenv("DATABASE_URL")
        if not url or make_url(url).database != "telegram_test":
            self.skipTest("A dedicated telegram_test PostgreSQL database is required")
        schema = "telegram_" + uuid4().hex
        admin = create_async_engine(url)
        self.addAsyncCleanup(admin.dispose)
        async with admin.begin() as conn:
            await conn.execute(text(f'CREATE SCHEMA "{schema}"'))

        async def drop():
            async with admin.begin() as conn:
                await conn.execute(text(f'DROP SCHEMA "{schema}" CASCADE'))

        self.addAsyncCleanup(drop)
        self.engine = create_async_engine(url, connect_args={"server_settings": {"search_path": schema}})
        self.addAsyncCleanup(self.engine.dispose)
        async with self.engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
        self.sessions = async_sessionmaker(self.engine, expire_on_commit=False)
        async with self.sessions.begin() as db:
            self.owner = User(username="owner", email="owner@example.test", password_hash="unused",
                              timezone="Asia/Kolkata", is_admin=True)
            self.other = User(username="other", email="other@example.test", password_hash="unused")
            db.add_all([self.owner, self.other])
            await db.flush()
            self.project = Project(name="Work", owner_id=self.owner.id)
            db.add(self.project)

        async def test_db():
            async with self.sessions() as db:
                yield db

        async def test_user(x_test_user: int = Header(), db=Depends(get_db)):
            return await db.get(User, x_test_user)

        self.enterContext(patch.dict(app.dependency_overrides, {get_db: test_db, get_current_user: test_user}))
        self.enterContext(patch.object(chat_service, "async_session", self.sessions))
        self.enterContext(patch.object(settings, "TELEGRAM_BOT_TOKEN", None))
        self.enterContext(patch.object(settings, "TELEGRAM_API_URL", "https://telegram.test"))
        self.enterContext(patch.object(settings, "PI_DRAFT_URL", ""))
        self.enterContext(patch.object(settings, "PUBLIC_URL", "https://jotty.test"))
        self.enterContext(patch.object(notification_service, "web_push_configured", return_value=False))
        self.bot = telegram_bot.TelegramPoller()
        self.enterContext(patch.object(notifications, "poller", self.bot))
        self.calls = []
        self.hooks = {}
        self.updates = asyncio.Queue()
        self.in_poll = asyncio.Event()
        transport = httpx.MockTransport(self.fake_telegram)
        self.enterContext(patch.object(telegram_client, "make_http_client",
                                     lambda: httpx.AsyncClient(transport=transport)))
        self.http = httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://jotty.test")
        self.addAsyncCleanup(self.http.aclose)
        self.client = TelegramClient(TOKEN)

    async def fake_telegram(self, request):
        self.assertEqual(request.url.host, "telegram.test")
        if request.url.path.startswith("/file/bot"):
            self.calls.append((TOKEN, "download", request.url.path))
            return httpx.Response(200, content=b"fake voice")
        token, method = request.url.path.removeprefix("/bot").split("/")
        data = json.loads(request.content)
        self.calls.append((token, method, data))
        if method in self.hooks:
            response = await self.hooks[method](token, data, request)
            if response is not None:
                return response
        if method == "getMe":
            if token not in {TOKEN, OTHER_TOKEN}:
                return self.telegram_error(401, token)
            result = {"id": int(token.split(":")[0]), "username": "other_bot" if token == OTHER_TOKEN else "my_bot"}
        elif method == "getWebhookInfo":
            result = {"url": ""}
        elif method == "getUpdates":
            self.assertEqual(self.engine.pool.checkedout(), 0)
            self.in_poll.set()
            result = await self.updates.get()
        elif method == "getFile":
            result = {"file_path": "voice/file.oga"}
        else:
            result = True
        return httpx.Response(200, json={"ok": True, "result": result})

    @staticmethod
    def telegram_error(status, detail="Rejected", retry_after=None):
        return httpx.Response(status, json={
            "ok": False, "description": detail, "error_code": status,
            "parameters": {"retry_after": retry_after},
        })

    async def request(self, method, suffix="", *, user=None, status=200, **kwargs):
        response = await self.http.request(method, PATH + suffix, headers={"X-Test-User": str((user or self.owner).id)},
                                           **kwargs)
        self.assertEqual(response.status_code, status, response.text)
        self.assertNotIn(TOKEN, response.text)
        self.assertNotIn(OTHER_TOKEN, response.text)
        return response.json()

    async def set_bot(self, token=TOKEN):
        return await self.request("PUT", "/bot", json={"token": token})

    async def change(self, model, row_id, **values):
        async with self.sessions.begin() as db:
            await db.execute(update(model).where(model.id == row_id).values(**values))

    async def get(self, model, row_id):
        async with self.sessions() as db:
            return await db.get(model, row_id)

    async def all(self, model):
        async with self.sessions() as db:
            return (await db.scalars(select(model).order_by(model.id))).all()

    async def link(self, user=None, chat_id="101", **fields):
        await self.change(User, (user or self.owner).id, telegram_chat_id=chat_id, **fields)

    async def seed_task(self, content, *, owner=None, project=None, due=None, priority=None, reminder=None,
                        assignee=None, status="pending"):
        async with self.sessions.begin() as db:
            task = Task(content=content, owner_id=(owner or self.owner).id,
                        project_id=project.id if project else None, due_date=due, status=status, priority=priority)
            db.add(task)
            await db.flush()
            if reminder:
                db.add(TaskReminder(task_id=task.id, reminder=reminder))
            if assignee:
                db.add(TaskAssignee(task_id=task.id, user_id=assignee.id))
            return task

    def sent(self, method="sendMessage"):
        return [data for _, name, data in self.calls if name == method]

    async def message(self, value=None, chat_id=101, chat_type="private", sender=None, **fields):
        sender = chat_id if sender is None else sender
        await self.bot.handle_update(self.sessions, self.client, {"message": {
            "chat": {"id": chat_id, "type": chat_type}, "from": {"id": sender, "username": "telegram_user"},
            "text": value, **fields,
        }}, "my_bot")

    async def callback(self, data, chat_id=101, chat_type="private", original="Original message"):
        await self.bot.handle_update(self.sessions, self.client, {"callback_query": {
            "id": uuid4().hex, "data": data, "from": {"id": chat_id, "username": "telegram_user"},
            "message": {"message_id": 42, "chat": {"id": chat_id, "type": chat_type}, "text": original},
        }}, "my_bot")

    def buttons(self, payload=None):
        payload = payload or self.sent()[-1]
        buttons = [button for row in payload["reply_markup"]["inline_keyboard"] for button in row]
        self.assertTrue(all(len(button["callback_data"].encode()) <= 64 for button in buttons))
        return {button["text"]: button["callback_data"] for button in buttons}

    async def wait_for(self, predicate):
        async with asyncio.timeout(5):
            while not predicate():
                await asyncio.sleep(0.01)

    def start_polling(self):
        job = asyncio.create_task(self.bot.run(self.sessions))

        async def stop():
            job.cancel()
            await asyncio.gather(job, return_exceptions=True)

        self.addAsyncCleanup(stop)
        return job

    async def test_token_admin_precedence_and_fallback(self):
        fallback = (await self.request("GET"))
        self.assertEqual((fallback["configured"], fallback["bot_state"], fallback["token_source"]), (False, "off", None))
        settings.TELEGRAM_BOT_TOKEN = OTHER_TOKEN
        self.assertEqual((await self.request("GET"))["token_source"], "env")
        await self.request("PUT", "/bot", user=self.other, status=403, json={"token": TOKEN})
        await self.request("DELETE", "/bot", user=self.other, status=403)
        saved = await self.set_bot()
        self.assertEqual((saved["bot_username"], saved["token_source"]), ("my_bot", "settings"))
        self.assertTrue(saved["can_manage_instance"])
        self.assertFalse((await self.request("GET", user=self.other))["can_manage_instance"])
        export = await self.http.get("/v1/export/json", headers={"X-Test-User": str(self.owner.id)})
        self.assertEqual(export.status_code, 200)
        self.assertNotIn(TOKEN, export.text)
        removed = await self.request("DELETE", "/bot")
        self.assertEqual((removed["token_source"], removed["bot_state"]), ("env", "connecting"))
        self.assertIsNone((await self.get(TelegramBot, 1)).token)
        methods = [name for _, name, _ in self.calls]
        self.assertEqual(methods, ["getMe", "getWebhookInfo"])

    async def test_secret_safe_errors_logging_and_bad_inputs(self):
        self.assertEqual((await self.request("PUT", "/bot", status=400, json={"token": "123:not-valid"})).keys(),
                         {"detail"})
        invalid = await self.request("PUT", "/bot", status=422, json={"token": {"secret": TOKEN}})
        self.assertIsInstance(invalid["detail"], str)

        async def connect_error(token, data, request):
            raise httpx.ConnectError(f"Could not connect to {request.url}", request=request)

        self.hooks["getMe"] = connect_error
        with self.assertLogs(level="DEBUG") as logs:
            await self.request("PUT", "/bot", status=502, json={"token": TOKEN})
            with self.assertRaises(TelegramError) as captured:
                await self.client.identity()
            self.assertIsNone(captured.exception.__context__)
            logging_sentinel = logging.getLogger("test.telegram")
            logging_sentinel.debug("Logging capture active")
        self.assertNotIn(TOKEN, "\n".join(logs.output))
        self.assertNotIn(TOKEN, str(captured.exception))

        async def rejected(token, data, request):
            return self.telegram_error(401, f"Bad request at {request.url}", 23)

        self.hooks["getMe"] = rejected
        with self.assertRaises(TelegramError) as rejected_error:
            await self.client.identity()
        self.assertNotIn(TOKEN, rejected_error.exception.description)
        self.assertEqual(rejected_error.exception.retry_after, 23)
        self.hooks.pop("getMe")
        with self.assertLogs(level="DEBUG") as logs:
            await self.set_bot()
            logging_sentinel.debug("Logging capture active")
        self.assertNotIn(TOKEN, "\n".join(logs.output))

    async def test_foreign_webhook_rejected_old_jotty_webhook_removed(self):
        webhook = "https://example.test/another-app"

        async def info(*args):
            return httpx.Response(200, json={"ok": True, "result": {"url": webhook}})

        self.hooks["getWebhookInfo"] = info
        await self.request("PUT", "/bot", status=409, json={"token": TOKEN})
        self.assertIsNone(await self.get(TelegramBot, 1))
        self.assertEqual(self.sent("deleteWebhook"), [])
        webhook = "https://old-jotty.test/api/v1/webhooks/telegram/retired-secret"
        await self.set_bot()
        self.start_polling()
        await self.wait_for(self.in_poll.is_set)
        self.assertEqual(self.sent("deleteWebhook"), [{"drop_pending_updates": False}])
        self.assertEqual(self.sent("getUpdates")[-1], {"timeout": 25, "allowed_updates": ["message", "callback_query"]})
        self.assertEqual([command["command"] for command in self.sent("setMyCommands")[0]["commands"]],
                         ["start", "today", "add", "new", "help"])

    async def test_poll_offsets_committed_before_handling_and_token_switch(self):
        await self.set_bot()
        handled = []

        async def handler(sessions, client, item, username):
            saved = await self.get(TelegramBot, 1)
            self.assertEqual(saved.last_update_id, item["update_id"])
            handled.append((username, item["update_id"]))
            if item["update_id"] == 8:
                raise RuntimeError(TOKEN)

        self.enterContext(patch.object(self.bot, "handle_update", side_effect=handler))
        self.start_polling()
        with self.assertLogs(telegram_bot.logger, "WARNING") as logs:
            await self.updates.put([{"update_id": 8}, {"update_id": 9}])
            await self.wait_for(lambda: len(handled) == 2 and len(self.sent("getUpdates")) >= 2)
        self.assertEqual(handled, [("my_bot", 8), ("my_bot", 9)])
        self.assertNotIn(TOKEN, "\n".join(logs.output))
        self.assertEqual(self.sent("getUpdates")[-1]["offset"], 10)

        await self.set_bot(OTHER_TOKEN)
        await self.wait_for(lambda: any(name == "getUpdates" and token == OTHER_TOKEN for token, name, _ in self.calls))
        self.assertNotIn("offset", self.sent("getUpdates")[-1])
        self.assertIsNone((await self.get(TelegramBot, 1)).last_update_id)
        await self.updates.put([{"update_id": 2}])
        await self.wait_for(lambda: len(handled) == 3)
        self.assertEqual(handled[-1], ("other_bot", 2))

    async def test_poll_401_and_409_report_error_state(self):
        await self.set_bot()
        status = 409

        async def reject(token, data, request):
            return httpx.Response(status, text="Plain upstream error with " + TOKEN)

        self.hooks["getUpdates"] = reject
        self.start_polling()
        await self.wait_for(lambda: self.bot.state(TOKEN)[0] == "error")
        response = await self.request("GET")
        self.assertEqual(response["bot_state"], "error")
        self.assertIn("another app", response["bot_error"])
        status = 401
        self.bot.wake()
        await self.wait_for(lambda: self.bot.state(TOKEN)[0] == "error")
        self.assertIn("rejected", (await self.request("GET"))["bot_error"])

    async def test_start_link_one_use_expired_and_group_ignored(self):
        await self.set_bot()
        link = await self.request("POST", "/link-token")
        self.assertEqual(link["link_url"], "https://t.me/my_bot?start=" + link["link_code"])
        await self.message("/start " + link["link_code"], chat_type="group")
        await self.message("/start " + link["link_code"], sender=102)
        self.assertIsNone((await self.get(User, self.owner.id)).telegram_chat_id)
        self.assertEqual(self.sent(), [])
        await asyncio.gather(self.message("/start@my_bot " + link["link_code"]),
                             self.message("/start " + link["link_code"], chat_id=202))
        linked = await self.get(User, self.owner.id)
        self.assertIn(linked.telegram_chat_id, {"101", "202"})
        self.assertEqual(sum("Connected" in message["text"] for message in self.sent()), 1)
        self.assertEqual(sum("invalid or expired" in message["text"] for message in self.sent()), 1)
        expired = await self.request("POST", "/link-token")
        token = next(row for row in await self.all(TelegramLinkToken) if row.token == expired["link_code"])
        await self.change(TelegramLinkToken, token.id, expires_at=datetime(2000, 1, 1))
        await self.message("/start " + expired["link_code"])
        self.assertIn("invalid or expired", self.sent()[-1]["text"])

    async def test_paste_requires_correct_chat_moves_link_and_throttles(self):
        await self.set_bot()
        await self.link(self.other)
        response = await self.request("POST", "/chat-id", json={"chat_id": "101"})
        self.assertEqual(response.keys(), {"expires_at"})
        self.assertIn("move this chat", self.sent()[-1]["text"])
        buttons = self.buttons()
        self.assertIsNone((await self.get(User, self.owner.id)).telegram_chat_id)
        await self.request("POST", "/chat-id", status=429, json={"chat_id": "202"})
        await self.callback(buttons["Connect"], chat_id=202)
        self.assertIsNone((await self.get(User, self.owner.id)).telegram_chat_id)
        await self.callback(buttons["Connect"])
        self.assertEqual((await self.get(User, self.owner.id)).telegram_chat_id, "101")
        self.assertIsNone((await self.get(User, self.other.id)).telegram_chat_id)
        self.assertIn("Connected", self.sent("editMessageText")[-1]["text"])
        self.assertEqual(self.sent("editMessageText")[-1]["reply_markup"], {"inline_keyboard": []})
        await self.callback(buttons["Connect"])
        self.assertIn("invalid or expired", self.sent("answerCallbackQuery")[-1]["text"])

    async def test_disabled_account_cancel_replaced_request_and_unreachable_chat(self):
        await self.set_bot()
        await self.request("POST", "/chat-id", json={"chat_id": "101"})
        first = self.buttons()
        pasted = (await self.all(TelegramLinkToken))[0]
        await self.change(TelegramLinkToken, pasted.id, created_at=datetime.utcnow() - timedelta(seconds=31))
        await self.request("POST", "/chat-id", json={"chat_id": "101"})
        second = self.buttons()
        await self.callback(first["Connect"])
        self.assertIn("invalid or expired", self.sent("answerCallbackQuery")[-1]["text"])
        await self.callback(second["Cancel"])
        self.assertIn("cancelled", self.sent("editMessageText")[-1]["text"])
        link = await self.request("POST", "/link-token")
        await self.change(User, self.owner.id, status=1)
        await self.message("/start " + link["link_code"])
        self.assertIn("unavailable", self.sent()[-1]["text"])
        self.assertIsNone((await self.get(User, self.owner.id)).telegram_chat_id)

        async def denied(*args):
            return self.telegram_error(403)

        self.hooks["sendMessage"] = denied
        failure = await self.request("POST", "/chat-id", user=self.other, status=400, json={"chat_id": "123"})
        self.assertEqual(failure["detail"], "Open the bot in Telegram and press Start, then try again.")
        self.hooks.pop("sendMessage")
        await self.request("POST", "/chat-id", user=self.other, json={"chat_id": "123"})
        await self.request("POST", "/chat-id", user=self.other, status=429, json={"chat_id": "123"})
        self.assertEqual((await self.request("DELETE", "/link", user=self.other))["linked"], False)

    async def test_nonprivate_and_unlinked_messages_cannot_use_commands(self):
        for command in ("/today", "/add secret", "/new", "/help", "look at my tasks", "/start"):
            await self.message(command)
            self.assertIn("chat ID is 101", self.sent()[-1]["text"])
        self.assertEqual(await self.all(Task), [])
        self.assertEqual(await self.all(ChatConversation), [])
        size = len(self.sent())
        await self.message("/add no", chat_type="supergroup")
        self.assertEqual(len(self.sent()), size)
        await self.callback("unused", chat_type="supergroup")
        self.assertEqual(len(self.sent("answerCallbackQuery")), 1)

    async def test_commands_today_literal_add_help_and_unsupported_content(self):
        await self.link()
        await self.message("/add@my_bot  <literal> tomorrow  ")
        task, = await self.all(Task)
        self.assertEqual(task.content, " <literal> tomorrow  ")
        self.assertEqual((await self.get(Project, task.project_id)).name, "Inbox")
        self.assertIsNone(task.due_date)
        await self.message("/add")
        self.assertEqual(self.sent()[-1]["text"], "Usage: /add <task text>")
        await self.message("/today")
        self.assertIn("No date", self.sent()[-1]["text"])
        await self.message("/help@my_bot")
        self.assertTrue(all(command in self.sent()[-1]["text"] for command in ("/help", "/today", "/add", "/new")))
        await self.message(photo=[{}])
        self.assertEqual(self.sent()[-1]["text"], "Send text or voice only.")

    def enable_fake_pi(self):
        responses = deque()
        self.enterContext(patch.object(settings, "PI_DRAFT_URL", "http://pi.test"))
        model_name = PI_FIXTURE["model"]
        provider = PI_FIXTURE["provider"]

        async def models(method, path):
            self.assertEqual(path, "/models")
            self.assertEqual(self.engine.pool.checkedout(), 0)
            return {"model": f"{provider}/{model_name}", "models": [f"{provider}/{model_name}"],
                    "context_window": 128_000}

        async def stream(payload):
            self.assertEqual(self.engine.pool.checkedout(), 0)
            entry = responses.popleft()
            if callable(entry):
                entry = await entry()
            answer, actions = entry
            content = [{"type": "text", "text": answer}]
            if actions:
                content.append({"type": "toolCall", "id": "test-proposal", "name": "propose_changes",
                                "arguments": {"summary": "Review these changes", "actions": actions}})
            yield json.dumps({"type": "done", "provider": provider, "message": {
                **PI_FIXTURE, "content": content, "stopReason": "toolUse" if actions else "stop",
            }})

        self.enterContext(patch.object(chat_service, "pi_request", models))
        self.enterContext(patch.object(chat_service, "stream_chat", stream))
        return responses

    async def finish_message(self, message):
        await self.message(message)
        for job in list(self.bot.turns.values()):
            await job

    async def test_assistant_proposal_round_trip_and_double_apply(self):
        await self.link()
        pi = self.enable_fake_pi()
        pi.append(("**Here is a plan.**", [{"kind": "create_task", "title": "Create a real task"}]))
        await self.finish_message("Make a task")
        reply = self.sent()[-2:]
        self.assertEqual(reply[0]["text"], "<b>Here is a plan.</b>")
        self.assertIn("Create a real task", reply[1]["text"])
        self.assertEqual((await self.all(ChatConversation))[0].title, "Telegram")
        self.assertEqual(len(await self.all(ChatMessage)), 2)
        buttons = self.buttons(reply[1])
        await self.callback(buttons["Apply"])
        await self.callback(buttons["Apply"])
        self.assertEqual([task.content for task in await self.all(Task)], ["Create a real task"])
        self.assertEqual((await self.all(ChatProposal))[0].status, "applied")
        self.assertIn("Changes applied", self.sent("editMessageText")[-1]["text"])
        self.assertEqual(len(self.sent("answerCallbackQuery")), 2)

    async def test_assistant_conflict_dismiss_and_foreign_proposal(self):
        await self.link()
        await self.link(self.other, "202")
        pi = self.enable_fake_pi()
        task = await self.seed_task("Original task")
        pi.append(("Change proposed.", [{"kind": "update_task", "task_id": task.id, "title": "Changed"}]))
        await self.finish_message("Change it")
        buttons = self.buttons()
        proposal = (await self.all(ChatProposal))[0]
        foreign = self.buttons({"reply_markup": self.client.keyboard("202", [("Apply", f"p:a:{proposal.id}")])})
        await self.callback(foreign["Apply"], chat_id=202)
        self.assertIn("Proposal not found", self.sent("answerCallbackQuery")[-1]["text"])
        await self.change(Task, task.id, content="Edited elsewhere", updated_at=datetime.utcnow())
        await self.callback(buttons["Apply"])
        self.assertIn("changed or can no longer be applied", self.sent("editMessageText")[-1]["text"])
        self.assertEqual((await self.get(ChatProposal, proposal.id)).status, "needs_review")
        await self.callback(buttons["Dismiss"])
        self.assertEqual((await self.get(ChatProposal, proposal.id)).status, "dismissed")
        self.assertEqual((await self.get(Task, task.id)).content, "Edited elsewhere")

    async def test_long_proposal_fully_shown_before_buttons_and_escapes_citations(self):
        await self.link()
        pi = self.enable_fake_pi()
        title = '<a href="javascript:bad">& hostile</a>'
        task = await self.seed_task(title)
        notes = "<&" * 1900 + " end-of-notes"
        actions = [{"kind": "create_task", "title": "First entry", "notes": notes,
                    "due": "2026-12-09T10:00:00Z"},
                   {"kind": "create_task", "title": "Last entry"}]
        pi.append((f'**[{title}](/tasks/{task.id})** and [site](https://example.test/path?a=1&b=2)', actions))
        await self.finish_message("Plan these")
        answer, *proposal_messages = self.sent()
        self.assertIn(f'https://jotty.test/tasks/{task.id}', answer["text"])
        self.assertIn("&lt;a href=&quot;javascript:bad&quot;&gt;&amp; hostile&lt;/a&gt;", answer["text"])
        self.assertIn("a=1&amp;b=2", answer["text"])
        self.assertGreater(len(proposal_messages), 1)
        self.assertTrue(all(utf16_length(part["text"]) <= 4096 for part in proposal_messages))
        self.assertTrue(all("reply_markup" not in part for part in proposal_messages[:-1]))
        self.assertIn("end-of-notes", "".join(part["text"] for part in proposal_messages))
        self.assertIn("Due date: 2026-12-09 15:30", "".join(part["text"] for part in proposal_messages))
        self.assertIn("Last entry", proposal_messages[-1]["text"])
        self.assertIn("Apply all 2", self.buttons(proposal_messages[-1]))

    async def test_assistant_markup_fallback_and_plain_citation_without_public_url(self):
        await self.link()
        settings.PUBLIC_URL = None
        pi = self.enable_fake_pi()
        task = await self.seed_task("<literal>")
        pi.append((f"**Read** [older label](/tasks/{task.id})", []))

        async def reject_markup(token, data, request):
            if data.get("parse_mode") == "HTML":
                return self.telegram_error(400)

        self.hooks["sendMessage"] = reject_markup
        await self.finish_message("Read the task")
        self.assertEqual(self.sent()[0]["text"], "<b>Read</b> &lt;literal&gt;")
        self.assertEqual(self.sent()[-1]["text"], "Read <literal>")
        self.assertNotIn("parse_mode", self.sent()[-1])

    async def test_assistant_busy_rollover_and_new(self):
        await self.link()
        pi = self.enable_fake_pi()
        running, finish = asyncio.Event(), asyncio.Event()

        async def pause():
            running.set()
            await finish.wait()
            return "First answer", []

        pi.append(pause)
        await self.message("First")
        await self.wait_for(running.is_set)
        await self.message("Second")
        self.assertEqual(self.sent()[-1]["text"], telegram_bot.BUSY)
        await self.message("/add While busy")
        self.assertEqual(self.sent()[-1]["text"], "Task added to your Inbox.")
        self.assertTrue(self.sent("sendChatAction"))
        job = self.bot.turns[self.owner.id]
        finish.set()
        await job
        first_id = (await self.get(User, self.owner.id)).telegram_conversation_id
        pi.append(("Continued", []))
        await self.finish_message("Follow-up")
        self.assertEqual((await self.get(User, self.owner.id)).telegram_conversation_id, first_id)
        await self.change(ChatConversation, first_id, updated_at=datetime.now(timezone.utc) - timedelta(hours=12))
        pi.append(("Rolled over", []))
        await self.finish_message("Late follow-up")
        second_id = (await self.get(User, self.owner.id)).telegram_conversation_id
        self.assertNotEqual(second_id, first_id)
        await self.message("/new")
        self.assertIsNone((await self.get(User, self.owner.id)).telegram_conversation_id)
        pi.append(("New conversation", []))
        await self.finish_message("New")
        self.assertEqual(len(await self.all(ChatConversation)), 3)

    async def test_assistant_disabled_audio_limits_and_shutdown_stops_turn(self):
        await self.link()
        await self.finish_message("Hello")
        self.assertEqual(self.sent()[-1]["text"], telegram_bot.UNAVAILABLE)
        for field, value in (("duration", 301), ("file_size", 10 * 1024 * 1024 + 1)):
            await self.message(voice={"file_id": "audio", field: value})
            await self.bot.turns[self.owner.id]
            self.assertIn("5 minutes and 10 MB", self.sent()[-1]["text"])
        self.assertEqual(self.sent("getFile"), [])

        async def transcribe(file):
            self.assertEqual(self.engine.pool.checkedout(), 0)
            self.assertEqual(file.filename, "file.oga")
            self.assertEqual(await file.read(), b"fake voice")
            return "Heard words"

        self.enterContext(patch.object(telegram_bot, "transcribe_upload", side_effect=transcribe))
        pi = self.enable_fake_pi()
        running = asyncio.Event()

        async def pause():
            running.set()
            await asyncio.Future()

        pi.append(pause)
        await self.set_bot()
        poll_job = self.start_polling()
        await self.wait_for(self.in_poll.is_set)
        await self.message(audio={"file_id": "audio", "duration": 20})
        await self.wait_for(running.is_set)
        self.assertIn("I heard: Heard words", [item["text"] for item in self.sent()])
        poll_job.cancel()
        await asyncio.gather(poll_job, return_exceptions=True)
        self.assertEqual((await self.all(ChatMessage))[-1].status, "stopped")

    async def make_reminder(self):
        await self.link()
        settings.TELEGRAM_BOT_TOKEN = TOKEN
        now = datetime.utcnow().replace(second=0, microsecond=0)
        task = await self.seed_task("Remember this", due=now - timedelta(hours=1), reminder=now)
        await notification_service.process_due_notifications(self.sessions)
        delivery, = await self.all(NotificationDelivery)
        self.assertEqual(delivery.status, "sent")
        self.assertIn(f"{(now + timedelta(hours=5, minutes=30)):%Y-%m-%d %H:%M}", self.sent()[-1]["text"])
        return task, delivery, self.buttons(), now

    async def test_reminder_done_uses_task_path_and_once_only(self):
        task, delivery, buttons, _ = await self.make_reminder()
        await self.callback(buttons["Done"])
        self.assertEqual((await self.get(Task, task.id)).status, "completed")
        acted_at = (await self.get(NotificationDelivery, delivery.id)).acted_at
        self.assertIsNotNone(acted_at)
        await self.callback(buttons["Snooze 1 hour"])
        self.assertEqual((await self.get(NotificationDelivery, delivery.id)).acted_at, acted_at)
        self.assertEqual(len(await self.all(TaskReminder)), 1)

    async def test_reminder_snoozes_one_hour(self):
        _, _, buttons, _ = await self.make_reminder()
        before = datetime.utcnow() + timedelta(hours=1)
        await self.callback(buttons["Snooze 1 hour"])
        await self.callback(buttons["Snooze 1 hour"])
        _, added = await self.all(TaskReminder)
        self.assertLess(abs(added.reminder - before), timedelta(seconds=3))

    async def test_reminder_tomorrow_keeps_local_clock(self):
        _, _, buttons, original = await self.make_reminder()
        await self.callback(buttons["Tomorrow"])
        _, added = await self.all(TaskReminder)
        self.assertEqual(added.reminder, original + timedelta(days=1))

    async def test_reminder_foreign_delivery_lost_access_and_completed(self):
        task, delivery, buttons, _ = await self.make_reminder()
        await self.link(self.other, "202")
        foreign = self.client.keyboard("202", [("Done", f"r:d:{delivery.id}")])
        await self.callback(self.buttons({"reply_markup": foreign})["Done"], chat_id=202)
        self.assertIn("no longer available", self.sent("answerCallbackQuery")[-1]["text"])
        await self.change(Task, task.id, owner_id=self.other.id)
        await self.callback(buttons["Done"])
        self.assertIn("no longer be edited", self.sent("answerCallbackQuery")[-1]["text"])
        self.assertIsNone((await self.get(NotificationDelivery, delivery.id)).acted_at)
        await self.change(Task, task.id, owner_id=self.owner.id, status="completed")
        await self.callback(buttons["Tomorrow"])
        self.assertIn("already completed", self.sent("editMessageText")[-1]["text"])

    async def test_quiet_hours_validation_and_optional_fields(self):
        for values in (
            {"quiet_hours_start": "22:00"},
            {"quiet_hours_start": "22:00", "quiet_hours_end": "22:00"},
            {"quiet_hours_start": "22:00", "quiet_hours_end": "06:00", "digest_time": "23:00"},
            {"quiet_hours_start": "99:00"},
            {"digest_time": None},
        ):
            invalid = await self.request("PATCH", status=422, json=PREFERENCES | values)
            self.assertIsInstance(invalid["detail"], str)
        valid = await self.request("PATCH", json=PREFERENCES | {
            "quiet_hours_start": "22:00", "quiet_hours_end": "06:00", "digest_time": "06:00",
            "subscription_notifications": False,
        })
        self.assertEqual(valid["digest_time"], "06:00")
        preserved = await self.request("PATCH", json=PREFERENCES)
        self.assertEqual((preserved["quiet_hours_start"], preserved["quiet_hours_end"]), ("22:00", "06:00"))
        self.assertEqual(preserved["digest_time"], "06:00")
        self.assertFalse(preserved["subscription_notifications"])
        await self.request("PATCH", json=PREFERENCES | {"quiet_hours_start": None, "quiet_hours_end": None})

    async def test_quiet_hours_hold_telegram_only_without_attempt(self):
        settings.TELEGRAM_BOT_TOKEN = TOKEN
        await self.link(telegram_quiet_hours_start="22:00", telegram_quiet_hours_end="06:00")
        at = datetime(2026, 12, 7, 19, 0)  # 00:30 local on the 8th
        await self.seed_task("Quiet time", reminder=at - timedelta(minutes=1))
        async with self.sessions.begin() as db:
            db.add(WebPushSubscription(user_id=self.owner.id, endpoint="https://push.test/fixture",
                                       p256dh_key="fixture", auth_key="fixture", created_at=at - timedelta(days=1)))
        clock = self.enterContext(patch.object(notification_service, "datetime", wraps=datetime))
        clock.utcnow.return_value = at
        self.enterContext(patch.object(notification_service, "web_push_configured", return_value=True))
        push = self.enterContext(patch.object(notification_service, "send_web_push", new_callable=AsyncMock))
        await notification_service.process_due_notifications(self.sessions)
        self.assertFalse(self.sent())
        delivery, = await self.all(NotificationDelivery)
        self.assertEqual((delivery.attempts, delivery.status), (0, "pending"))
        self.assertEqual((await self.all(WebPushDelivery))[0].status, "sent")
        push.assert_awaited_once()
        clock.utcnow.return_value = datetime(2026, 12, 8, 0, 30)  # 06:00 local
        await notification_service.process_due_notifications(self.sessions)
        self.assertEqual((await self.get(NotificationDelivery, delivery.id)).attempts, 1)
        self.assertEqual(len(self.sent()), 1)
        push.assert_awaited_once()

    async def test_digest_sections_limits_assignment_archive_and_local_boundary(self):
        await self.link(telegram_daily_digest=True)
        local = DIGEST_NOW.astimezone(telegram_digest.user_zone("Asia/Kolkata"))
        midnight = datetime(2026, 12, 7, 18, 30)
        for i in range(11):
            await self.seed_task(f"Overdue item {i}", due=midnight + timedelta(minutes=i))
            await self.seed_task(f"Today item {i}", due=midnight + timedelta(hours=12, minutes=i))
        for i in range(6):
            await self.seed_task(f"Priority item {i}", priority=i)
        await self.seed_task("Has reminder and no date", reminder=midnight)
        await self.seed_task("Overdue with reminder", due=midnight - timedelta(days=1), reminder=midnight)
        await self.seed_task("Assignment without access", owner=self.other, assignee=self.owner)
        await self.seed_task("Completed task", status="completed")
        async with self.sessions.begin() as db:
            archived = Project(name="Archived", owner_id=self.owner.id, archived_at=midnight)
            shared = Project(name="Shared", owner_id=self.other.id)
            db.add_all([archived, shared])
            await db.flush()
            share = ProjectUserShare(project_id=shared.id, user_id=self.owner.id, permission="read")
            db.add(share)
            await db.flush()
            share_id = share.id
        await self.seed_task("Archived item", project=archived)
        await self.seed_task("Readable assigned item", owner=self.other, project=shared, assignee=self.owner,
                             priority=10)
        async with self.sessions() as db:
            digest = await telegram_digest.digest_text(db, self.owner.id, local)
        self.assertLess(digest.index("Overdue"), digest.index("Today"))
        self.assertLess(digest.index("Today"), digest.index("No date"))
        self.assertEqual(digest.count("… and 2 more"), 3)
        self.assertIn("Readable assigned item", digest)
        self.assertNotIn("Assignment without access", digest)
        self.assertNotIn("Archived item", digest)
        self.assertNotIn("Completed task", digest)
        self.assertNotIn("Priority item 0", digest)
        async with self.sessions.begin() as db:
            await db.execute(delete(ProjectUserShare).where(ProjectUserShare.id == share_id))
            await db.execute(delete(Task).where(Task.content.in_(["Today item 0", "Today item 1"])))
            refreshed = await telegram_digest.digest_text(db, self.owner.id, local)
        self.assertNotIn("Readable assigned item", refreshed)
        self.assertIn("Has reminder and no date — reminder 00:00", refreshed.split("No date")[0])
        self.assertEqual(refreshed.count("Overdue with reminder"), 1)

    async def test_digest_window_once_local_day_and_send_now(self):
        settings.TELEGRAM_BOT_TOKEN = TOKEN
        await self.link(telegram_daily_digest=True)
        await self.seed_task("Future", due=datetime(2026, 12, 10))
        await telegram_digest.process_daily_digests(self.sessions, now=DIGEST_NOW - timedelta(minutes=1))
        await telegram_digest.process_daily_digests(self.sessions, now=DIGEST_NOW + timedelta(hours=3))
        self.assertEqual(self.sent(), [])
        await telegram_digest.process_daily_digests(self.sessions, now=DIGEST_NOW)
        await telegram_digest.process_daily_digests(self.sessions, now=DIGEST_NOW + timedelta(hours=1))
        self.assertEqual([msg["text"] for msg in self.sent()], ["Nothing due today. 1 open task later."])
        self.assertEqual((await self.get(User, self.owner.id)).telegram_digest_sent_on, date(2026, 12, 8))
        await self.request("POST", "/digest")
        self.assertEqual(len(self.sent()), 2)
        self.assertEqual((await self.get(User, self.owner.id)).telegram_digest_sent_on, date(2026, 12, 8))
        await self.request("POST", "/digest", user=self.other, status=409)

    async def test_digest_retries_marks_403_and_isolates_users(self):
        settings.TELEGRAM_BOT_TOKEN = TOKEN
        await self.link(telegram_daily_digest=True)
        await self.link(self.other, "202", timezone="Asia/Kolkata", telegram_daily_digest=True)
        await self.seed_task("Owner digest")
        await self.seed_task("Second user digest", owner=self.other)
        rejects = iter([502, 403])

        async def fail_first(token, data, request):
            if data["chat_id"] == "101":
                return self.telegram_error(next(rejects))

        self.hooks["sendMessage"] = fail_first
        with self.assertLogs(telegram_digest.logger, "WARNING"):
            await telegram_digest.process_daily_digests(self.sessions, now=DIGEST_NOW)
        self.assertIsNone((await self.get(User, self.owner.id)).telegram_digest_sent_on)
        self.assertEqual((await self.get(User, self.other.id)).telegram_digest_sent_on, DIGEST_NOW.date())
        await telegram_digest.process_daily_digests(self.sessions, now=DIGEST_NOW + timedelta(minutes=1))
        await telegram_digest.process_daily_digests(self.sessions, now=DIGEST_NOW + timedelta(minutes=2))
        self.assertEqual((await self.get(User, self.owner.id)).telegram_digest_sent_on, DIGEST_NOW.date())
        self.assertEqual([data["chat_id"] for data in self.sent()], ["101", "202", "101"])

    async def test_digest_no_tasks_marks_day_and_send_now_fails_safely(self):
        settings.TELEGRAM_BOT_TOKEN = TOKEN
        await self.link(telegram_daily_digest=True)
        await telegram_digest.process_daily_digests(self.sessions, now=DIGEST_NOW)
        self.assertEqual(self.sent(), [])
        self.assertEqual((await self.get(User, self.owner.id)).telegram_digest_sent_on, DIGEST_NOW.date())
        await self.request("POST", "/digest")
        self.assertEqual(self.sent()[-1]["text"], telegram_bot.EMPTY_DIGEST)

        async def reject(*args):
            return self.telegram_error(403, TOKEN)

        self.hooks["sendMessage"] = reject
        await self.request("POST", "/digest", status=502)
        await self.request("POST", "/test", status=502)

    async def test_migration_upgrade_downgrade_upgrade_preserves_existing_links(self):
        await self.link(telegram_daily_digest=True)
        migration = importlib.import_module("backend.alembic.versions.a2b3c4d5e6f7_add_telegram_bot")

        def round_trip(connection):
            with Operations.context(MigrationContext.configure(connection)):
                migration.downgrade()
                for _ in range(2):
                    migration.upgrade()
                    result = connection.execute(text(
                        "SELECT telegram_chat_id, telegram_daily_digest, telegram_digest_time FROM users WHERE id = :id"
                    ), {"id": self.owner.id}).one()
                    self.assertEqual(tuple(result), ("101", True, "08:00"))
                    self.assertEqual(connection.scalar(text("SELECT id FROM telegram_bot")), 1)
                    if _ == 0:
                        migration.downgrade()

        async with self.engine.begin() as connection:
            await connection.run_sync(round_trip)


if __name__ == "__main__":
    unittest.main()
