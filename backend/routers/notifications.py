from datetime import datetime, timedelta
import secrets

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import delete
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.future import select

from backend.config import settings
from backend.db import get_db
from backend.models import TelegramLinkToken, User
from backend.schemas import (
    TelegramLinkStartResponse,
    TelegramLinkStatusResponse,
    TelegramPreferencesUpdate,
    TelegramTestResponse,
    TelegramWebhookRegistrationResponse,
)
from backend.services.auth_service import get_current_user
from backend.services.notification_service import (
    build_telegram_start_link,
    build_telegram_webhook_url,
    send_telegram_message,
    set_telegram_webhook,
)

router = APIRouter(prefix="/notifications", tags=["notifications"])
webhook_router = APIRouter(tags=["notifications"])


def _telegram_configured() -> bool:
    return bool(settings.TELEGRAM_BOT_TOKEN)


def _telegram_status_response(current_user: User) -> TelegramLinkStatusResponse:
    return TelegramLinkStatusResponse(
        configured=_telegram_configured(),
        mode=settings.TELEGRAM_MODE,
        bot_username=settings.TELEGRAM_BOT_USERNAME,
        webhook_url=build_telegram_webhook_url(),
        can_manage_instance=current_user.is_admin,
        linked=bool(current_user.telegram_chat_id),
        telegram_chat_id=current_user.telegram_chat_id,
        telegram_username=current_user.telegram_username,
        telegram_linked_at=current_user.telegram_linked_at,
        notifications_enabled=current_user.telegram_notifications_enabled,
        reminder_notifications=current_user.telegram_reminder_notifications,
        subscription_notifications=current_user.telegram_subscription_notifications,
        daily_digest_enabled=current_user.telegram_daily_digest,
        quiet_hours_start=current_user.telegram_quiet_hours_start,
        quiet_hours_end=current_user.telegram_quiet_hours_end,
    )


def _parse_start_token(text: str) -> str | None:
    stripped = text.strip()
    if not stripped.startswith("/start"):
        return None
    parts = stripped.split(maxsplit=1)
    if len(parts) < 2:
        return None
    return parts[1].strip() or None


@router.get("/telegram", response_model=TelegramLinkStatusResponse)
async def get_telegram_settings(current_user: User = Depends(get_current_user)):
    return _telegram_status_response(current_user)


@router.patch("/telegram", response_model=TelegramLinkStatusResponse)
async def update_telegram_preferences(
    payload: TelegramPreferencesUpdate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    current_user.telegram_notifications_enabled = payload.notifications_enabled
    current_user.telegram_reminder_notifications = payload.reminder_notifications
    current_user.telegram_subscription_notifications = (
        payload.subscription_notifications
    )
    current_user.telegram_daily_digest = payload.daily_digest_enabled
    current_user.telegram_quiet_hours_start = payload.quiet_hours_start
    current_user.telegram_quiet_hours_end = payload.quiet_hours_end
    await db.commit()
    await db.refresh(current_user)
    return _telegram_status_response(current_user)


@router.post("/telegram/link-token", response_model=TelegramLinkStartResponse)
async def create_telegram_link_token(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    if not _telegram_configured():
        raise HTTPException(
            status_code=409, detail="Telegram is not configured on this instance"
        )
    if settings.TELEGRAM_MODE != "webhook":
        raise HTTPException(
            status_code=409,
            detail="Only webhook mode is implemented for Telegram linking right now",
        )

    await db.execute(
        delete(TelegramLinkToken).where(TelegramLinkToken.user_id == current_user.id)
    )

    expires_at = datetime.utcnow() + timedelta(
        minutes=settings.TELEGRAM_LINK_TOKEN_TTL_MINUTES
    )
    token = secrets.token_urlsafe(24)[:48]
    link_token = TelegramLinkToken(
        user_id=current_user.id,
        token=token,
        expires_at=expires_at,
    )
    db.add(link_token)
    await db.commit()

    return TelegramLinkStartResponse(
        link_code=token,
        expires_at=expires_at,
        bot_username=settings.TELEGRAM_BOT_USERNAME,
        link_url=build_telegram_start_link(token),
    )


@router.delete("/telegram/link", response_model=TelegramLinkStatusResponse)
async def unlink_telegram(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    current_user.telegram_chat_id = None
    current_user.telegram_username = None
    current_user.telegram_linked_at = None
    await db.execute(
        delete(TelegramLinkToken).where(TelegramLinkToken.user_id == current_user.id)
    )
    await db.commit()
    await db.refresh(current_user)
    return _telegram_status_response(current_user)


@router.post("/telegram/test", response_model=TelegramTestResponse)
async def send_telegram_test_message(
    current_user: User = Depends(get_current_user),
):
    if not _telegram_configured():
        raise HTTPException(
            status_code=409, detail="Telegram is not configured on this instance"
        )
    if not current_user.telegram_chat_id:
        raise HTTPException(
            status_code=409, detail="Telegram is not linked for this account"
        )

    try:
        await send_telegram_message(
            current_user.telegram_chat_id,
            "Jotty test message\n\nYour Telegram connection is working for this self-hosted instance.",
        )
    except Exception as exc:
        raise HTTPException(
            status_code=502, detail=f"Failed to send Telegram message: {exc}"
        ) from exc

    return TelegramTestResponse(delivered=True, detail="Test message sent")


@router.post(
    "/telegram/webhook/register", response_model=TelegramWebhookRegistrationResponse
)
async def register_telegram_webhook(
    current_user: User = Depends(get_current_user),
):
    if not current_user.is_admin:
        raise HTTPException(
            status_code=403, detail="Only admins can register the Telegram webhook"
        )
    if settings.TELEGRAM_MODE != "webhook":
        raise HTTPException(
            status_code=409, detail="Telegram mode is not set to webhook"
        )

    try:
        webhook_url = await set_telegram_webhook()
    except Exception as exc:
        raise HTTPException(
            status_code=502, detail=f"Failed to register Telegram webhook: {exc}"
        ) from exc

    return TelegramWebhookRegistrationResponse(ok=True, webhook_url=webhook_url)


@webhook_router.post("/webhooks/telegram/{secret}")
async def telegram_webhook(
    secret: str,
    payload: dict,
    db: AsyncSession = Depends(get_db),
):
    expected_secret = settings.TELEGRAM_WEBHOOK_SECRET
    if not expected_secret or secret != expected_secret:
        raise HTTPException(status_code=404, detail="Not found")

    message = payload.get("message") or {}
    text = message.get("text") or ""
    chat = message.get("chat") or {}
    chat_id = str(chat.get("id") or "")
    telegram_username = chat.get("username")

    if not chat_id:
        return {"ok": True}

    start_token = _parse_start_token(text)
    if start_token:
        token_result = await db.execute(
            select(TelegramLinkToken).where(TelegramLinkToken.token == start_token)
        )
        link_token = token_result.scalars().first()
        if (
            not link_token
            or link_token.consumed_at
            or link_token.expires_at < datetime.utcnow()
        ):
            await send_telegram_message(
                chat_id,
                "That Jotty link code is invalid or expired. Generate a fresh code from Settings -> Notifications.",
            )
            return {"ok": True}

        user_result = await db.execute(
            select(User).where(User.id == link_token.user_id)
        )
        user = user_result.scalars().first()
        if not user:
            await send_telegram_message(
                chat_id, "That Jotty account could not be found."
            )
            return {"ok": True}

        existing_user_result = await db.execute(
            select(User).where(User.telegram_chat_id == chat_id, User.id != user.id)
        )
        existing_user = existing_user_result.scalars().first()
        if existing_user:
            existing_user.telegram_chat_id = None
            existing_user.telegram_username = None
            existing_user.telegram_linked_at = None

        user.telegram_chat_id = chat_id
        user.telegram_username = telegram_username
        user.telegram_linked_at = datetime.utcnow()
        link_token.consumed_at = datetime.utcnow()
        await db.commit()

        await send_telegram_message(
            chat_id,
            f"Connected to Jotty for {user.username}. Reminders and task alerts can now be delivered here.",
        )
        return {"ok": True}

    await send_telegram_message(
        chat_id,
        "Jotty Telegram is connected. More commands are coming next. For now, link from the web app and use reminders/test message there.",
    )
    return {"ok": True}
