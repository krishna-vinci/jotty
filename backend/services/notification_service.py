import asyncio
import logging
from datetime import datetime

import httpx
from sqlalchemy import and_, or_, select
from sqlalchemy.ext.asyncio import async_sessionmaker
from sqlalchemy.orm import selectinload

from backend.config import settings
from backend.models import (
    NotificationDelivery,
    NotificationEvent,
    Task,
    TaskReminder,
    User,
)

logger = logging.getLogger(__name__)


def build_telegram_webhook_url() -> str | None:
    if not settings.PUBLIC_URL or not settings.TELEGRAM_WEBHOOK_SECRET:
        return None
    base = settings.PUBLIC_URL.rstrip("/")
    return f"{base}/api/v1/webhooks/telegram/{settings.TELEGRAM_WEBHOOK_SECRET}"


def build_telegram_start_link(link_code: str) -> str | None:
    if not settings.TELEGRAM_BOT_USERNAME:
        return None
    username = settings.TELEGRAM_BOT_USERNAME.lstrip("@")
    return f"https://t.me/{username}?start={link_code}"


async def _post_telegram(method: str, payload: dict) -> dict:
    bot_token = settings.TELEGRAM_BOT_TOKEN
    if not bot_token:
        raise RuntimeError("Telegram bot token is not configured")

    url = f"https://api.telegram.org/bot{bot_token}/{method}"
    async with httpx.AsyncClient(timeout=10.0) as client:
        response = await client.post(url, json=payload)
        response.raise_for_status()
        data = response.json()
        if not data.get("ok"):
            raise RuntimeError(data.get("description") or "Telegram API request failed")
        return data


async def send_telegram_message(
    chat_id: str, text: str, reply_markup: dict | None = None
) -> None:
    payload = {
        "chat_id": chat_id,
        "text": text,
        "disable_web_page_preview": True,
    }
    if reply_markup is not None:
        payload["reply_markup"] = reply_markup
    await _post_telegram("sendMessage", payload)


async def set_telegram_webhook() -> str:
    webhook_url = build_telegram_webhook_url()
    if not webhook_url:
        raise RuntimeError("PUBLIC_URL and TELEGRAM_WEBHOOK_SECRET must be configured")

    await _post_telegram("setWebhook", {"url": webhook_url})
    return webhook_url


def format_task_reminder_message(task: Task, reminder: TaskReminder) -> str:
    lines = [f"Reminder: {task.content}"]
    if task.project and task.project.name:
        lines.append(f"Project: {task.project.name}")
    if task.due_date:
        lines.append(f"Due: {task.due_date.isoformat(sep=' ', timespec='minutes')}")
    lines.append(
        f"Reminder time: {reminder.reminder.isoformat(sep=' ', timespec='minutes')}"
    )
    if task.description:
        preview = task.description.strip()
        if len(preview) > 240:
            preview = f"{preview[:237]}..."
        lines.append("")
        lines.append(preview)
    return "\n".join(lines)


async def send_ntfy_notification(title: str, description: str, priority: int = 3):
    ntfy_url = settings.NTFY_URL
    if not ntfy_url:
        logger.warning("NTFY_URL is not configured. Skipping Ntfy notification.")
        return

    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            headers = {"Title": title, "Priority": str(priority)}
            response = await client.post(
                ntfy_url, data=description.encode("utf-8"), headers=headers
            )
            response.raise_for_status()
            logger.info("Ntfy notification sent to %s", ntfy_url)
    except Exception as exc:
        logger.error("Failed to send ntfy notification: %s", exc)


async def process_due_notifications(session_factory: async_sessionmaker) -> None:
    if not settings.TELEGRAM_BOT_TOKEN:
        return

    now = datetime.utcnow()
    async with session_factory() as session:
        reminder_query = (
            select(TaskReminder)
            .options(selectinload(TaskReminder.task).selectinload(Task.project))
            .join(Task, Task.id == TaskReminder.task_id)
            .outerjoin(
                NotificationEvent,
                and_(
                    NotificationEvent.kind == "task_reminder_due",
                    NotificationEvent.reminder_id == TaskReminder.id,
                    NotificationEvent.user_id == Task.owner_id,
                ),
            )
            .outerjoin(
                NotificationDelivery,
                and_(
                    NotificationDelivery.event_id == NotificationEvent.id,
                    NotificationDelivery.channel == "telegram",
                ),
            )
            .where(TaskReminder.reminder <= now, Task.status != "completed")
            .where(
                or_(
                    NotificationDelivery.id.is_(None),
                    NotificationDelivery.status != "sent",
                )
            )
            .order_by(TaskReminder.reminder.asc())
            .limit(settings.NOTIFICATION_DELIVERY_BATCH_SIZE)
        )
        reminder_result = await session.execute(reminder_query)
        reminders = reminder_result.scalars().all()

        for reminder in reminders:
            task = reminder.task
            if not task or not task.owner_id:
                continue

            event_result = await session.execute(
                select(NotificationEvent).where(
                    NotificationEvent.kind == "task_reminder_due",
                    NotificationEvent.reminder_id == reminder.id,
                    NotificationEvent.user_id == task.owner_id,
                )
            )
            event = event_result.scalars().first()

            user_result = await session.execute(
                select(User).where(User.id == task.owner_id)
            )
            user = user_result.scalars().first()
            if not user:
                continue

            if not event:
                event = NotificationEvent(
                    kind="task_reminder_due",
                    task_id=task.id,
                    reminder_id=reminder.id,
                    user_id=user.id,
                    payload={
                        "task_content": task.content,
                        "reminder_at": reminder.reminder.isoformat(),
                    },
                )
                session.add(event)
                await session.flush()

            delivery_result = await session.execute(
                select(NotificationDelivery).where(
                    NotificationDelivery.event_id == event.id,
                    NotificationDelivery.channel == "telegram",
                )
            )
            delivery = delivery_result.scalars().first()
            if not delivery:
                delivery = NotificationDelivery(
                    event_id=event.id,
                    user_id=user.id,
                    channel="telegram",
                )
                session.add(delivery)
                await session.flush()
            elif delivery.status == "sent":
                continue
            elif delivery.status == "failed" and delivery.attempts >= 3:
                continue

            if (
                not user.telegram_notifications_enabled
                or not user.telegram_reminder_notifications
            ):
                delivery.status = "skipped"
                delivery.last_error = (
                    "Reminder notifications are disabled for this user"
                )
                delivery.failed_at = now
                continue

            if not user.telegram_chat_id:
                delivery.status = "skipped"
                delivery.last_error = "Telegram is not linked for this user"
                delivery.failed_at = now
                continue

            delivery.attempts += 1
            try:
                await send_telegram_message(
                    user.telegram_chat_id,
                    format_task_reminder_message(task, reminder),
                )
                delivery.status = "sent"
                delivery.sent_at = datetime.utcnow()
                delivery.last_error = None
            except Exception as exc:
                delivery.status = "failed"
                delivery.failed_at = datetime.utcnow()
                delivery.last_error = str(exc)
                logger.error(
                    "Failed to deliver reminder %s to telegram user %s: %s",
                    reminder.id,
                    user.id,
                    exc,
                )

        await session.commit()


async def notification_worker(session_factory: async_sessionmaker) -> None:
    interval = max(settings.NOTIFICATION_SCAN_INTERVAL_SECONDS, 15)
    while True:
        try:
            await process_due_notifications(session_factory)
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            logger.exception("Notification worker iteration failed: %s", exc)
        await asyncio.sleep(interval)
