from datetime import datetime, timedelta
import secrets

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.routing import APIRoute
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from backend.config import settings
from backend.db import get_db
from backend.models import TelegramBot, TelegramLinkToken, User
from backend.schemas import (
    TelegramBotUpdate, TelegramChatID, TelegramChatIDResponse, TelegramLinkStartResponse,
    TelegramLinkStatusResponse, TelegramPreferencesUpdate, TelegramTestResponse,
)
from backend.services.auth_service import get_current_user
from backend.services.telegram_bot import EMPTY_DIGEST, lock_links, poller, retire_links, unlink_account
from backend.services.telegram_client import (
    TOKEN_FORMAT, TelegramClient, TelegramError, lock_bot, remember_identity, resolve_token,
)
from backend.services.telegram_digest import digest_text, in_quiet_hours, user_zone


class TelegramRoute(APIRoute):
    def get_route_handler(self):
        handler = super().get_route_handler()

        async def validate(request: Request):
            try:
                return await handler(request)
            except RequestValidationError as error:
                # FastAPI's default error includes the raw request field value.
                field = error.errors()[0]["loc"][-1]
                detail = {
                    "token": "Enter a Telegram bot token.",
                    "chat_id": "Enter a positive Telegram chat ID as text.",
                }.get(field, "Enter valid Telegram settings. Use HH:MM for times.")
                raise HTTPException(422, detail) from None

        return validate


router = APIRouter(prefix="/notifications", tags=["notifications"], route_class=TelegramRoute)


class WriteOnlyToken(str):
    def __repr__(self):
        return "[redacted]"


async def admin_user(current_user: User = Depends(get_current_user)):
    if not current_user.is_admin:
        raise HTTPException(403, "Only admins can manage the Telegram bot.")
    return current_user


async def telegram_status(db, user):
    bot = await db.get(TelegramBot, 1)
    token, source = resolve_token(bot)
    state, error = poller.state(token)
    return TelegramLinkStatusResponse(
        configured=bool(token), token_source=source,
        bot_username=bot.username if source == "settings" else poller.username(token),
        bot_state=state, bot_error=error, can_manage_instance=user.is_admin,
        linked=bool(user.telegram_chat_id), telegram_chat_id=user.telegram_chat_id,
        telegram_username=user.telegram_username, telegram_linked_at=user.telegram_linked_at,
        notifications_enabled=user.telegram_notifications_enabled,
        reminder_notifications=user.telegram_reminder_notifications,
        subscription_notifications=user.telegram_subscription_notifications,
        daily_digest_enabled=user.telegram_daily_digest, digest_time=user.telegram_digest_time,
        quiet_hours_start=user.telegram_quiet_hours_start, quiet_hours_end=user.telegram_quiet_hours_end,
        timezone=user.timezone,
    )


@router.get("/telegram", response_model=TelegramLinkStatusResponse)
async def get_telegram_settings(current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    return await telegram_status(db, current_user)


@router.patch("/telegram", response_model=TelegramLinkStatusResponse)
async def update_telegram_preferences(
    payload: TelegramPreferencesUpdate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    user = await db.get(User, current_user.id, with_for_update=True, populate_existing=True)
    values = payload.model_dump(exclude_unset=True)
    start = values.get("quiet_hours_start", user.telegram_quiet_hours_start)
    end = values.get("quiet_hours_end", user.telegram_quiet_hours_end)
    digest_time = values.get("digest_time", user.telegram_digest_time)
    if bool(start) != bool(end) or (start and start == end):
        raise HTTPException(422, "Set both quiet hours to different times, or clear both.")
    if payload.daily_digest_enabled and in_quiet_hours(digest_time, start, end):
        raise HTTPException(422, "The daily digest time must be outside quiet hours.")

    user.telegram_notifications_enabled = payload.notifications_enabled
    user.telegram_reminder_notifications = payload.reminder_notifications
    user.telegram_daily_digest = payload.daily_digest_enabled
    if "subscription_notifications" in values:
        user.telegram_subscription_notifications = payload.subscription_notifications
    user.telegram_quiet_hours_start = start
    user.telegram_quiet_hours_end = end
    user.telegram_digest_time = digest_time
    await db.commit()
    return await telegram_status(db, user)


@router.put("/telegram/bot", response_model=TelegramLinkStatusResponse)
async def save_telegram_bot(
    payload: TelegramBotUpdate,
    user: User = Depends(admin_user),
    db: AsyncSession = Depends(get_db),
):
    token = WriteOnlyToken(payload.token.get_secret_value().strip())
    if len(token) > 250 or not TOKEN_FORMAT.fullmatch(token):
        raise HTTPException(400, "Enter a valid BotFather token.")
    await db.close()
    client = TelegramClient(token)
    try:
        identity = await client.identity()
        await client.check_webhook()
    except TelegramError as error:
        if error.status_code in {400, 401, 404}:
            raise HTTPException(400, "Telegram rejected the bot token.") from None
        if error.status_code == 409:
            raise HTTPException(409, "Another app has already set up a webhook for this bot.") from None
        raise HTTPException(502, "Jotty could not reach Telegram. Try again shortly.") from None

    bot = await lock_bot(db)
    bot.token = token
    remember_identity(bot, identity)
    await db.commit()
    poller.wake()
    return await telegram_status(db, user)


@router.delete("/telegram/bot", response_model=TelegramLinkStatusResponse)
async def delete_telegram_bot(user: User = Depends(admin_user), db: AsyncSession = Depends(get_db)):
    bot = await lock_bot(db)
    old_token, _ = resolve_token(bot)
    bot.token = None
    if old_token != resolve_token(bot)[0]:
        bot.username = None
    await db.commit()
    poller.wake()
    return await telegram_status(db, user)


async def issue_link(db, user, now, chat_id=None):
    await retire_links(db, user.id, now)
    link = TelegramLinkToken(
        user_id=user.id, chat_id=chat_id, token=secrets.token_urlsafe(24),
        created_at=now, expires_at=now + timedelta(minutes=settings.TELEGRAM_LINK_TOKEN_TTL_MINUTES),
    )
    db.add(link)
    return link


@router.post("/telegram/link-token", response_model=TelegramLinkStartResponse)
async def create_telegram_link_token(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    bot = await db.get(TelegramBot, 1)
    token, source = resolve_token(bot)
    if not token:
        raise HTTPException(409, "Telegram is not configured on this instance.")
    username = bot.username if source == "settings" else poller.username(token)
    if not username:
        raise HTTPException(409, "Jotty is still connecting to Telegram. Try again shortly.")
    await lock_links(db)
    link = await issue_link(db, current_user, datetime.utcnow())
    await db.commit()
    return TelegramLinkStartResponse(
        link_code=link.token, expires_at=link.expires_at, bot_username=username,
        link_url=f"https://t.me/{username}?start={link.token}",
    )


@router.post("/telegram/chat-id", response_model=TelegramChatIDResponse)
async def request_telegram_chat_link(
    payload: TelegramChatID,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    await lock_links(db)
    now = datetime.utcnow()
    if await db.scalar(select(TelegramLinkToken.id).where(
        TelegramLinkToken.user_id == user.id, TelegramLinkToken.chat_id.is_not(None),
        TelegramLinkToken.created_at > now - timedelta(seconds=30),
    ).limit(1)):
        raise HTTPException(429, "Wait 30 seconds before requesting another connection.")
    token, _ = resolve_token(await db.get(TelegramBot, 1))
    failure = "Open the bot in Telegram and press Start, then try again."
    if not token:
        raise HTTPException(400, failure)
    chat_id = payload.chat_id
    move = await db.scalar(select(User.id).where(User.telegram_chat_id == chat_id, User.id != user.id))
    message = f"Connect this chat to Jotty account {user.username}?"
    if move:
        message += " Connecting will move this chat from its currently linked account."
    link = await issue_link(db, user, now, chat_id)
    client = TelegramClient(token)
    try:
        await client.send(chat_id, message, client.keyboard(chat_id, [
            ("Connect", f"l:y:{link.token}"), ("Cancel", f"l:n:{link.token}"),
        ]))
    except TelegramError:
        # Nothing was delivered, so the request does not count towards the limit.
        await db.rollback()
        raise HTTPException(400, failure) from None
    await db.commit()
    return TelegramChatIDResponse(expires_at=link.expires_at)


@router.delete("/telegram/link", response_model=TelegramLinkStatusResponse)
async def unlink_telegram(current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    await lock_links(db)
    user = await db.get(User, current_user.id, with_for_update=True, populate_existing=True)
    unlink_account(user)
    await retire_links(db, user.id, datetime.utcnow())
    await db.commit()
    return await telegram_status(db, user)


@router.post("/telegram/test", response_model=TelegramTestResponse)
async def send_telegram_test_message(
    current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db),
):
    token, _ = resolve_token(await db.get(TelegramBot, 1))
    if not token:
        raise HTTPException(409, "Telegram is not configured on this instance.")
    chat_id = current_user.telegram_chat_id
    if not chat_id:
        raise HTTPException(409, "Telegram is not linked for this account.")
    await db.close()
    try:
        await TelegramClient(token).send(
            chat_id, "Jotty test message\n\nYour Telegram connection is working for this self-hosted instance.",
        )
    except TelegramError:
        raise HTTPException(502, "Jotty could not send the Telegram test message.") from None
    return TelegramTestResponse(delivered=True, detail="Test message sent")


@router.post("/telegram/digest", response_model=TelegramTestResponse)
async def send_telegram_digest(current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    chat_id = current_user.telegram_chat_id
    if not chat_id:
        raise HTTPException(409, "Telegram is not linked for this account.")
    token, _ = resolve_token(await db.get(TelegramBot, 1))
    if not token:
        raise HTTPException(502, "Jotty could not send the Telegram digest.")
    now = datetime.now(user_zone(current_user.timezone))
    message = await digest_text(db, current_user.id, now) or EMPTY_DIGEST
    await db.close()
    try:
        await TelegramClient(token).send(chat_id, message)
    except TelegramError:
        raise HTTPException(502, "Jotty could not send the Telegram digest.") from None
    return TelegramTestResponse(delivered=True, detail="Digest sent")
