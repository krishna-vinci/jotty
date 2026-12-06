"""Reminder delivery regressions against disposable PostgreSQL schemas.

Only the notification_delivery_test database is allowed. Every network sender
is mocked; these tests never notify a real user or use production data.
"""
import asyncio
from datetime import datetime, timedelta
import os
import unittest
from unittest.mock import AsyncMock, patch
import uuid

from sqlalchemy import select, text
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from backend.models import (
    Base, NotificationDelivery, NotificationEvent, Project, Task, TaskReminder,
    User, WebPushDelivery, WebPushSubscription,
)
from backend.services import notification_service as service
from backend.services.web_push_service import WebPushSendError


@unittest.skipUnless(os.environ.get("DATABASE_URL"), "isolated DATABASE_URL required")
class NotificationDeliveryTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        url = os.environ["DATABASE_URL"].replace("postgresql://", "postgresql+asyncpg://", 1)
        if make_url(url).database != "notification_delivery_test":
            raise RuntimeError("Refusing tests outside notification_delivery_test")
        self.schema = "delivery_" + uuid.uuid4().hex
        self.admin_engine = create_async_engine(url)
        async with self.admin_engine.begin() as conn:
            await conn.execute(text(f'CREATE SCHEMA "{self.schema}"'))
        self.engine = create_async_engine(url, connect_args={"server_settings": {"search_path": self.schema}})
        async with self.engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
        self.sessions = async_sessionmaker(self.engine, expire_on_commit=False)
        self.now = datetime.utcnow()
        async with self.sessions() as db:
            self.owner = User(username="owner", email="owner@example.com", password_hash="unused", telegram_chat_id="owner-chat", telegram_notifications_enabled=True, telegram_reminder_notifications=True)
            self.other = User(username="other", email="other@example.com", password_hash="unused", telegram_chat_id="other-chat")
            db.add_all([self.owner, self.other])
            await db.flush()
            self.project = Project(name="Reminder tests", owner_id=self.owner.id)
            db.add(self.project)
            await db.flush()
            self.task = Task(content="Remember the acceptance task", description="Owner-only description", project_id=self.project.id, owner_id=self.owner.id, status="pending")
            db.add(self.task)
            await db.flush()
            self.reminder = TaskReminder(task_id=self.task.id, reminder=self.now - timedelta(minutes=3))
            self.first = self.subscription(self.owner.id, "first")
            self.second = self.subscription(self.owner.id, "second")
            self.foreign = self.subscription(self.other.id, "foreign")
            db.add_all([self.reminder, self.first, self.second, self.foreign])
            await db.commit()
        self.push, self.telegram = AsyncMock(), AsyncMock()
        self.patches = [
            patch.object(service, "web_push_configured", return_value=True),
            patch.object(service, "send_web_push", self.push),
            patch.object(service, "send_telegram_message", self.telegram),
            patch.object(service.settings, "TELEGRAM_BOT_TOKEN", ""),
            patch.object(service.settings, "NOTIFICATION_DELIVERY_BATCH_SIZE", 50),
        ]
        for current in self.patches:
            current.start()

    async def asyncTearDown(self):
        for current in reversed(getattr(self, "patches", [])):
            current.stop()
        if hasattr(self, "engine"):
            await self.engine.dispose()
        if hasattr(self, "admin_engine"):
            async with self.admin_engine.begin() as conn:
                await conn.execute(text(f'DROP SCHEMA "{self.schema}" CASCADE'))
            await self.admin_engine.dispose()

    def subscription(self, user_id, suffix):
        return WebPushSubscription(user_id=user_id, endpoint=f"https://fcm.googleapis.com/fcm/send/test-{suffix}", p256dh_key="fixture-key", auth_key="fixture-auth", user_agent="acceptance-browser", created_at=self.now - timedelta(hours=2), updated_at=self.now - timedelta(hours=2))

    async def scan(self):
        await service.process_due_notifications(self.sessions)

    async def rows(self, model):
        async with self.sessions() as db:
            return (await db.execute(select(model).order_by(model.id))).scalars().all()

    async def update(self, model, row_id, **values):
        async with self.sessions() as db:
            row = await db.get(model, row_id)
            for key, value in values.items():
                setattr(row, key, value)
            await db.commit()

    async def retry_due(self, model=WebPushDelivery):
        async with self.sessions() as db:
            for row in (await db.execute(select(model))).scalars():
                row.next_attempt_at = datetime.utcnow() - timedelta(seconds=1)
            await db.commit()

    async def test_web_push_works_without_telegram_and_scopes_devices(self):
        await self.scan()
        self.assertEqual(self.push.await_count, 2)
        self.telegram.assert_not_awaited()
        self.assertEqual({c.args[0].id for c in self.push.await_args_list}, {self.first.id, self.second.id})
        tags = set()
        for call in self.push.await_args_list:
            self.assertEqual(call.args[0].user_id, self.owner.id)
            self.assertTrue(call.args[1]["url"].endswith(f"/tasks/{self.task.id}"))
            self.assertIn(self.task.content, call.args[1]["body"])
            tags.add(call.args[1]["tag"])
        self.assertEqual(len(tags), 1)
        deliveries = await self.rows(WebPushDelivery)
        self.assertEqual(len(deliveries), 2)
        self.assertTrue(all(d.status == "sent" and d.attempts == 1 and d.sent_at for d in deliveries))
        self.assertEqual(len(await self.rows(NotificationEvent)), 1)
        self.assertEqual(await self.rows(NotificationDelivery), [])

    async def test_successful_devices_are_not_replayed(self):
        await self.scan()
        await self.scan()
        self.assertEqual(self.push.await_count, 2)
        self.assertEqual(len(await self.rows(NotificationEvent)), 1)
        self.assertEqual(len(await self.rows(WebPushDelivery)), 2)

    async def test_telegram_and_push_are_independent(self):
        with patch.object(service.settings, "TELEGRAM_BOT_TOKEN", "fixture-token"):
            await self.scan()
            await self.scan()
        self.assertEqual(self.push.await_count, 2)
        self.telegram.assert_awaited_once()
        self.assertEqual(self.telegram.await_args.args[0], self.owner.telegram_chat_id)
        rows = await self.rows(NotificationDelivery)
        self.assertEqual([(d.channel, d.status) for d in rows], [("telegram", "sent")])

    async def test_telegram_works_without_web_push_configuration(self):
        with patch.object(service, "web_push_configured", return_value=False), patch.object(service.settings, "TELEGRAM_BOT_TOKEN", "fixture-token"):
            await self.scan()
        self.push.assert_not_awaited()
        self.telegram.assert_awaited_once()
        self.assertEqual(await self.rows(WebPushDelivery), [])

    async def test_no_configured_channels_send_nothing(self):
        with patch.object(service, "web_push_configured", return_value=False):
            await self.scan()
        self.push.assert_not_awaited()
        self.telegram.assert_not_awaited()

    async def test_disabled_telegram_does_not_disable_web_push(self):
        await self.update(User, self.owner.id, telegram_notifications_enabled=False)
        with patch.object(service.settings, "TELEGRAM_BOT_TOKEN", "fixture-token"):
            await self.scan()
        self.assertEqual(self.push.await_count, 2)
        self.telegram.assert_not_awaited()

    async def test_disabled_user_receives_nothing(self):
        await self.update(User, self.owner.id, status=1)
        with patch.object(service.settings, "TELEGRAM_BOT_TOKEN", "fixture-token"):
            await self.scan()
        self.push.assert_not_awaited()
        self.telegram.assert_not_awaited()

    async def test_new_device_does_not_receive_historic_reminders(self):
        await self.update(WebPushSubscription, self.second.id, created_at=self.now)
        await self.scan()
        self.push.assert_awaited_once()
        self.assertEqual(self.push.await_args.args[0].id, self.first.id)
        self.assertEqual([d.subscription_id for d in await self.rows(WebPushDelivery)], [self.first.id])

    async def test_future_and_completed_tasks_do_not_dispatch(self):
        await self.update(TaskReminder, self.reminder.id, reminder=self.now + timedelta(hours=1))
        await self.scan()
        self.push.assert_not_awaited()
        await self.update(TaskReminder, self.reminder.id, reminder=self.now - timedelta(minutes=1))
        await self.update(Task, self.task.id, status="completed")
        await self.scan()
        self.push.assert_not_awaited()
        self.assertEqual(await self.rows(NotificationEvent), [])

    async def test_failure_backoff_retries_only_failed_device(self):
        async def send(subscription, payload):
            if subscription.id == self.first.id:
                raise WebPushSendError("Temporary service failure", status_code=503)
        self.push.side_effect = send
        before = datetime.utcnow()
        await self.scan()
        failed = next(d for d in await self.rows(WebPushDelivery) if d.subscription_id == self.first.id)
        self.assertEqual(failed.attempts, 1)
        self.assertGreater(failed.next_attempt_at, before + timedelta(seconds=55))
        await self.scan()
        self.assertEqual(self.push.await_count, 2)
        self.push.side_effect = None
        await self.retry_due()
        await self.scan()
        self.assertEqual(self.push.await_count, 3)
        self.assertEqual(self.push.await_args.args[0].id, self.first.id)
        rows = await self.rows(WebPushDelivery)
        self.assertTrue(all(d.status == "sent" for d in rows))
        self.assertEqual({d.subscription_id: d.attempts for d in rows}, {self.first.id: 2, self.second.id: 1})

    async def test_retry_after_honored_and_bounded(self):
        self.push.side_effect = WebPushSendError("Rate limited", status_code=429, retry_after=1800)
        before = datetime.utcnow()
        await self.scan()
        for d in await self.rows(WebPushDelivery):
            self.assertGreaterEqual(d.next_attempt_at, before + timedelta(seconds=1795))
            self.assertLess(d.next_attempt_at, before + timedelta(seconds=3605))
        self.push.side_effect = WebPushSendError("Rate limited", status_code=429, retry_after=86400)
        await self.retry_due()
        before = datetime.utcnow()
        await self.scan()
        for d in await self.rows(WebPushDelivery):
            self.assertLess(d.next_attempt_at, before + timedelta(seconds=3605))

    async def test_failures_stop_after_three_attempts(self):
        self.push.side_effect = WebPushSendError("Temporary failure", status_code=500)
        for _ in range(4):
            await self.retry_due()
            await self.scan()
        self.assertEqual(self.push.await_count, 6)
        rows = await self.rows(WebPushDelivery)
        self.assertTrue(all(d.attempts == 3 and d.status != "sent" for d in rows))

    async def test_expired_subscription_removed_without_sibling_replay(self):
        async def send(subscription, payload):
            if subscription.id == self.first.id:
                raise WebPushSendError("Subscription expired", status_code=410)
        self.push.side_effect = send
        await self.scan()
        self.assertEqual({s.id for s in await self.rows(WebPushSubscription)}, {self.second.id, self.foreign.id})
        expired = next(d for d in await self.rows(WebPushDelivery) if d.status == "expired")
        self.assertIsNone(expired.subscription_id)
        self.assertEqual(expired.attempts, 1)
        self.assertEqual(len(await self.rows(NotificationEvent)), 1)
        await self.scan()
        self.assertEqual(self.push.await_count, 2)

    async def test_not_found_subscription_removed(self):
        self.push.side_effect = WebPushSendError("Subscription missing", status_code=404)
        await self.scan()
        self.assertEqual({s.id for s in await self.rows(WebPushSubscription)}, {self.foreign.id})
        rows = await self.rows(WebPushDelivery)
        self.assertEqual(len(rows), 2)
        self.assertTrue(all(d.status == "expired" and d.subscription_id is None for d in rows))

    async def test_config_failure_preserves_subscription_without_retry_loop(self):
        self.push.side_effect = WebPushSendError("VAPID rejected", status_code=403)
        await self.scan()
        await self.scan()
        self.assertEqual(self.push.await_count, 2)
        self.assertEqual(len(await self.rows(WebPushSubscription)), 3)
        self.assertTrue(all(d.status != "sent" for d in await self.rows(WebPushDelivery)))

    async def test_generic_error_does_not_store_endpoint_secret(self):
        secret = "private-endpoint-token-must-not-be-saved"
        self.push.side_effect = RuntimeError("https://fcm.googleapis.com/" + secret)
        await self.scan()
        rows = await self.rows(WebPushDelivery)
        self.assertEqual(len(rows), 2)
        for d in rows:
            self.assertNotIn(secret, d.last_error or "")
            self.assertIsNotNone(d.last_error)

    async def test_telegram_retry_does_not_replay_successful_push(self):
        self.telegram.side_effect = RuntimeError("Telegram temporarily unavailable")
        with patch.object(service.settings, "TELEGRAM_BOT_TOKEN", "fixture-token"):
            await self.scan()
            self.assertEqual(self.push.await_count, 2)
            self.telegram.assert_awaited_once()
            await self.scan()
            self.telegram.assert_awaited_once()
            self.telegram.side_effect = None
            await self.retry_due(NotificationDelivery)
            await self.scan()
        self.assertEqual(self.telegram.await_count, 2)
        self.assertEqual(self.push.await_count, 2)
        self.assertEqual((await self.rows(NotificationDelivery))[0].status, "sent")

    async def test_completing_task_prevents_queued_retry(self):
        self.push.side_effect = WebPushSendError("Temporary failure", status_code=503)
        await self.scan()
        self.assertEqual(self.push.await_count, 2)
        await self.update(Task, self.task.id, status="completed")
        await self.retry_due()
        self.push.side_effect = None
        await self.scan()
        self.assertEqual(self.push.await_count, 2)

    async def test_unsubscribed_device_is_not_retried(self):
        self.push.side_effect = WebPushSendError("Temporary failure", status_code=503)
        await self.scan()
        async with self.sessions() as db:
            await db.delete(await db.get(WebPushSubscription, self.first.id))
            await db.commit()
        self.push.side_effect = None
        await self.retry_due()
        await self.scan()
        self.assertEqual(self.push.await_count, 3)
        self.assertEqual(self.push.await_args.args[0].id, self.second.id)

    async def test_exhausted_rows_do_not_starve_new_reminders(self):
        async with self.sessions() as db:
            for number in range(3):
                reminder = TaskReminder(task_id=self.task.id, reminder=self.now - timedelta(minutes=30 + number))
                db.add(reminder)
                await db.flush()
                event = NotificationEvent(kind="task_reminder_due", task_id=self.task.id, reminder_id=reminder.id, user_id=self.owner.id, payload={})
                db.add(event)
                await db.flush()
                db.add(NotificationDelivery(event_id=event.id, user_id=self.owner.id, channel="telegram", status="failed", attempts=3, failed_at=self.now))
                for sub in [self.first, self.second]:
                    db.add(WebPushDelivery(event_id=event.id, user_id=self.owner.id, subscription_id=sub.id, status="failed", attempts=3, failed_at=self.now))
            await db.commit()
        with patch.object(service.settings, "NOTIFICATION_DELIVERY_BATCH_SIZE", 1):
            for _ in range(4):
                await self.scan()
        self.assertEqual(self.push.await_count, 2)
        self.assertEqual(len({c.args[1]["tag"] for c in self.push.await_args_list}), 1)
        self.assertEqual(len(await self.rows(NotificationEvent)), 4)

    async def test_worker_lock_prevents_concurrent_dispatch(self):
        async with self.sessions() as holder:
            await holder.execute(text("SELECT pg_advisory_xact_lock(:key)"), {"key": service.NOTIFICATION_WORKER_LOCK_ID})
            await asyncio.wait_for(self.scan(), timeout=2)
            self.push.assert_not_awaited()
            self.telegram.assert_not_awaited()
            await holder.commit()
        await self.scan()
        self.assertEqual(self.push.await_count, 2)


if __name__ == "__main__":
    unittest.main()
