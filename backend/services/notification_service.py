import asyncio
import logging
from datetime import datetime, timedelta

from sqlalchemy import and_, or_, select, text
from sqlalchemy.ext.asyncio import async_sessionmaker
from sqlalchemy.orm import selectinload

from backend.config import settings
from backend.models import (
    NotificationDelivery,
    NotificationEvent,
    WebPushDelivery,
    WebPushSubscription,
    Task,
    TaskReminder,
    TelegramBot,
    User,
)

from backend.services.chat_tools import local_time
from backend.services.task_events import purge_expired_trash
from backend.services.telegram_client import (
    MAX_MESSAGE_UNITS, TelegramClient, TelegramError, clip_text, resolve_token, send_telegram_message,
)
from backend.services.telegram_digest import process_daily_digests, quiet_hours_until, user_zone
from backend.services.web_push_service import WebPushSendError, send_web_push, web_push_configured

logger = logging.getLogger(__name__)
NOTIFICATION_WORKER_LOCK_ID = 734284011
MAX_DELIVERY_ATTEMPTS = 3


def format_task_reminder_message(task: Task, reminder: TaskReminder, user: User) -> str:
    zone = user_zone(user.timezone)
    lines = [f"Reminder: {clip_text(task.content, 3400)}"]
    if task.project and task.project.name:
        lines.append(f"Project: {task.project.name}")
    if task.due_date:
        lines.append(f"Due: {local_time(task.due_date, zone):%Y-%m-%d %H:%M}")
    lines.append(
        f"Reminder time: {local_time(reminder.reminder, zone):%Y-%m-%d %H:%M}"
    )
    if task.description:
        preview = task.description.strip()
        if len(preview) > 240:
            preview = f"{preview[:237]}..."
        lines.append("")
        lines.append(preview)
    return clip_text("\n".join(lines), MAX_MESSAGE_UNITS)


async def process_due_notifications(session_factory: async_sessionmaker) -> None:
    push = web_push_configured()
    now = datetime.utcnow()
    batch_size = max(1, min(settings.NOTIFICATION_DELIVERY_BATCH_SIZE, 200))
    async with session_factory() as session:
        token, _ = resolve_token(await session.get(TelegramBot, 1))
        if not token and not push:
            return
        acquired = await session.scalar(
            text("SELECT pg_try_advisory_xact_lock(:key)"),
            {"key": NOTIFICATION_WORKER_LOCK_ID},
        )
        if not acquired:
            return
        await _enqueue_events(session, now, batch_size)
        if token:
            await _route_telegram(session, now, batch_size)
            await _dispatch_telegram(session, now, batch_size, token)
        if push:
            await _route_web_push(session, now, batch_size)
            await _dispatch_web_push(session, now, batch_size)
        await session.commit()


async def notification_worker(session_factory: async_sessionmaker) -> None:
    interval = max(settings.NOTIFICATION_SCAN_INTERVAL_SECONDS, 15)
    last_purge = None
    loop = asyncio.get_running_loop()
    while True:
        now = loop.time()
        if last_purge is None or now - last_purge >= 3600:
            last_purge = now
            try:
                await purge_expired_trash(session_factory)
            except Exception:
                logger.exception("Trash purge failed")
        try:
            await process_due_notifications(session_factory)
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.exception("Notification worker iteration failed")
        try:
            await process_daily_digests(session_factory)
        except Exception:
            logger.exception("Telegram digest scan failed")
        await asyncio.sleep(interval)


async def _enqueue_events(session, now, batch_size):
    rows = (await session.execute(
        select(
            TaskReminder.id.label("reminder_id"), TaskReminder.reminder,
            Task.id.label("task_id"), Task.owner_id.label("user_id"), Task.content,
        )
        .join(Task, Task.id == TaskReminder.task_id)
        .outerjoin(NotificationEvent, and_(
            NotificationEvent.kind == "task_reminder_due",
            NotificationEvent.reminder_id == TaskReminder.id,
            NotificationEvent.user_id == Task.owner_id,
        ))
        .where(
            TaskReminder.reminder <= now, Task.status != "completed",
            Task.deleted_at.is_(None),
            Task.owner_id.is_not(None), NotificationEvent.id.is_(None),
        )
        .order_by(TaskReminder.reminder.desc(), TaskReminder.id.desc())
        .limit(batch_size)
    )).all()
    for row in rows:
        session.add(NotificationEvent(
            kind="task_reminder_due", task_id=row.task_id,
            reminder_id=row.reminder_id, user_id=row.user_id,
            payload={"task_content": row.content, "reminder_at": row.reminder.isoformat()},
        ))
    await session.flush()


async def _route_telegram(session, now, batch_size):
    events = (await session.scalars(
        select(NotificationEvent)
        .join(TaskReminder, TaskReminder.id == NotificationEvent.reminder_id)
        .join(Task, Task.id == NotificationEvent.task_id)
        .join(User, User.id == NotificationEvent.user_id)
        .outerjoin(NotificationDelivery, and_(
            NotificationDelivery.event_id == NotificationEvent.id,
            NotificationDelivery.channel == "telegram",
        ))
        .where(NotificationEvent.kind == "task_reminder_due",
               NotificationDelivery.id.is_(None), TaskReminder.reminder <= now,
               Task.status != "completed", Task.deleted_at.is_(None), Task.owner_id == User.id,
               User.status == 0, User.telegram_chat_id.is_not(None),
               User.telegram_notifications_enabled.is_(True),
               User.telegram_reminder_notifications.is_(True))
        .order_by(TaskReminder.reminder.desc(), NotificationEvent.id.desc())
        .limit(batch_size)
    )).all()
    for event in events:
        session.add(NotificationDelivery(event_id=event.id, user_id=event.user_id,
                                         channel="telegram"))
    await session.flush()


async def _route_web_push(session, now, batch_size):
    rows = (await session.execute(
        select(NotificationEvent.id, NotificationEvent.user_id, WebPushSubscription.id)
        .join(TaskReminder, TaskReminder.id == NotificationEvent.reminder_id)
        .join(Task, Task.id == NotificationEvent.task_id)
        .join(User, User.id == NotificationEvent.user_id)
        .join(WebPushSubscription, WebPushSubscription.user_id == User.id)
        .outerjoin(WebPushDelivery, and_(
            WebPushDelivery.event_id == NotificationEvent.id,
            WebPushDelivery.subscription_id == WebPushSubscription.id))
        .where(NotificationEvent.kind == "task_reminder_due", WebPushDelivery.id.is_(None),
               TaskReminder.reminder <= now, Task.status != "completed",
               Task.deleted_at.is_(None), Task.owner_id == User.id, User.status == 0,
               TaskReminder.reminder >= WebPushSubscription.created_at)
        .order_by(TaskReminder.reminder.desc(), NotificationEvent.id.desc())
        .limit(batch_size)
    )).all()
    for event_id, user_id, subscription_id in rows:
        session.add(WebPushDelivery(event_id=event_id, user_id=user_id,
                                   subscription_id=subscription_id))
    await session.flush()


async def _delivery_context(session, delivery):
    event = await session.get(NotificationEvent, delivery.event_id)
    if not event or event.user_id != delivery.user_id:
        return None
    reminder = await session.scalar(
        select(TaskReminder).options(
            selectinload(TaskReminder.task).selectinload(Task.project)
        ).where(TaskReminder.id == event.reminder_id))
    user = await session.get(User, delivery.user_id)
    task = reminder.task if reminder else None
    if (not user or user.status != 0 or not task or task.status == "completed" or task.deleted_at is not None
            or task.owner_id != user.id or task.id != event.task_id):
        return None
    return event, reminder, task, user


def _record_failure(delivery, now, message, retry_after=None):
    delivery.status = "failed"
    delivery.last_error = message
    delivery.failed_at = now
    if delivery.attempts < MAX_DELIVERY_ATTEMPTS:
        delay = max(60 * (2 ** (delivery.attempts - 1)), retry_after or 0)
        delivery.next_attempt_at = now + timedelta(seconds=min(delay, 3600))
    else:
        delivery.next_attempt_at = None


def _record_sent(delivery, now):
    delivery.status = "sent"
    delivery.sent_at = now
    delivery.failed_at = None
    delivery.next_attempt_at = None
    delivery.last_error = None


async def _dispatch_telegram(session, now, batch_size, token):
    deliveries = (await session.scalars(
        select(NotificationDelivery).where(
            NotificationDelivery.channel == "telegram",
            NotificationDelivery.status.in_(["pending", "failed"]),
            NotificationDelivery.attempts < MAX_DELIVERY_ATTEMPTS,
            or_(NotificationDelivery.next_attempt_at.is_(None),
                NotificationDelivery.next_attempt_at <= now),
        ).order_by(NotificationDelivery.id).limit(batch_size)
    )).all()
    for delivery in deliveries:
        context = await _delivery_context(session, delivery)
        if context is None:
            delivery.status = "cancelled"
            delivery.last_error = "Task or account is no longer eligible"
            continue
        _, reminder, task, user = context
        if not (user.telegram_chat_id and user.telegram_notifications_enabled
                and user.telegram_reminder_notifications):
            delivery.status = "skipped"
            delivery.last_error = "Telegram is unlinked or disabled for this account"
            continue
        until = quiet_hours_until(user, now)
        if until and until > now:
            delivery.next_attempt_at = until
            continue
        delivery.attempts += 1
        keyboard = TelegramClient(token).keyboard(user.telegram_chat_id, [
            ("Done", f"r:d:{delivery.id}"), ("Snooze 1 hour", f"r:s:{delivery.id}"), ("Tomorrow", f"r:t:{delivery.id}"),
        ])
        try:
            await send_telegram_message(user.telegram_chat_id, format_task_reminder_message(task, reminder, user),
                                        keyboard, token=token)
            _record_sent(delivery, now)
        except TelegramError as error:
            _record_failure(delivery, now, "Telegram delivery request failed", error.retry_after)
            logger.warning("Telegram delivery %s failed (HTTP %s)", delivery.id, error.status_code)
        except Exception:
            _record_failure(delivery, now, "Telegram delivery request failed")
            logger.warning("Telegram delivery %s failed", delivery.id)


async def _dispatch_web_push(session, now, batch_size):
    deliveries = (await session.scalars(
        select(WebPushDelivery).where(
            WebPushDelivery.status.in_(["pending", "failed"]),
            WebPushDelivery.attempts < MAX_DELIVERY_ATTEMPTS,
            or_(WebPushDelivery.next_attempt_at.is_(None),
                WebPushDelivery.next_attempt_at <= now),
        ).order_by(WebPushDelivery.id).limit(batch_size)
    )).all()
    for delivery in deliveries:
        subscription = await session.get(WebPushSubscription, delivery.subscription_id) if delivery.subscription_id else None
        if subscription is None:
            delivery.status = "expired"
            delivery.last_error = "Browser subscription no longer exists"
            continue
        context = await _delivery_context(session, delivery)
        if context is None or subscription.user_id != delivery.user_id:
            delivery.status = "cancelled"
            delivery.last_error = "Task, account, or browser is no longer eligible"
            continue
        event, reminder, task, _ = context
        if reminder.reminder < subscription.created_at:
            delivery.status = "skipped"
            delivery.last_error = "Reminder predates browser enrollment"
            continue
        delivery.attempts += 1
        payload = {"title": "Jotty reminder", "body": task.content[:220],
                   "url": f"/tasks/{task.id}", "tag": f"jotty-reminder-{event.id}"}
        try:
            await send_web_push(subscription, payload)
            _record_sent(delivery, now)
        except WebPushSendError as exc:
            if exc.status_code in {404, 410}:
                delivery.status = "expired"
                delivery.last_error = "Browser push subscription expired"
                delivery.failed_at = now
                delivery.next_attempt_at = None
                delivery.subscription_id = None
                await session.delete(subscription)
                await session.flush()
            elif exc.status_code in {400, 401, 403}:
                delivery.status = "rejected"
                delivery.failed_at = now
                delivery.last_error = "Push service rejected configuration or payload"
                delivery.next_attempt_at = None
            else:
                _record_failure(delivery, now, "Browser push delivery request failed", exc.retry_after)
            logger.warning("Web Push delivery %s failed (HTTP %s)", delivery.id, exc.status_code)
        except Exception:
            _record_failure(delivery, now, "Browser push delivery request failed")
            logger.warning("Web Push delivery %s failed", delivery.id)
