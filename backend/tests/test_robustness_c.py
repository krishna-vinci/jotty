"""Release C HTTP and worker regressions using disposable PostgreSQL schemas."""
import asyncio
from datetime import datetime, timedelta, timezone
from email.utils import format_datetime
import os
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock, patch
import uuid

from fastapi import Depends, Header, HTTPException
import httpx
from sqlalchemy import select, text, update
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from backend.api import apply_task_patch
from backend.db import get_db
from backend.main import app
from backend.models import Base, KanbanBucket, NotificationEvent, Project, ProjectUserShare, Task, TaskEvent, User
from backend.services.auth_service import get_current_user
from backend.services.notification_service import _delivery_context, _enqueue_events, notification_worker
from backend.services.task_events import purge_expired_trash


class RobustnessCTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        url = os.environ.get("DATABASE_URL", "").replace("postgresql://", "postgresql+asyncpg://", 1)
        if not url or make_url(url).database != "robc_test":
            self.skipTest("A dedicated robc_test PostgreSQL database is required")

        schema = "robc_" + uuid.uuid4().hex
        admin_engine = create_async_engine(url)
        self.addAsyncCleanup(admin_engine.dispose)
        async with admin_engine.begin() as conn:
            await conn.execute(text(f'CREATE SCHEMA "{schema}"'))

        async def drop_schema():
            async with admin_engine.begin() as conn:
                await conn.execute(text(f'DROP SCHEMA "{schema}" CASCADE'))

        self.addAsyncCleanup(drop_schema)
        engine = create_async_engine(url, connect_args={"server_settings": {"search_path": schema}})
        self.addAsyncCleanup(engine.dispose)
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
        self.sessions = async_sessionmaker(engine, expire_on_commit=False)
        async with self.sessions.begin() as db:
            self.owner, self.reader, self.writer, self.stranger = [
                User(username=name, email=f"{name}@example.test", password_hash="unused")
                for name in ("owner", "reader", "writer", "stranger")
            ]
            db.add_all([self.owner, self.reader, self.writer, self.stranger])
            await db.flush()
            self.project = Project(name="Shared by owner", owner_id=self.owner.id)
            self.destination = Project(name="Owner destination", owner_id=self.owner.id)
            self.readonly = Project(name="Shared by reader", owner_id=self.reader.id)
            db.add_all([self.project, self.destination, self.readonly])
            await db.flush()
            db.add_all([
                ProjectUserShare(project_id=self.project.id, user_id=self.reader.id, permission="read"),
                ProjectUserShare(project_id=self.project.id, user_id=self.writer.id, permission="write"),
                ProjectUserShare(project_id=self.readonly.id, user_id=self.owner.id, permission="read"),
            ])

        async def test_db():
            async with self.sessions() as db:
                yield db

        async def test_user(x_test_user: int = Header(), db=Depends(get_db)):
            return await db.get(User, x_test_user)

        old_overrides = app.dependency_overrides.copy()
        self.addCleanup(app.dependency_overrides.update, old_overrides)
        self.addCleanup(app.dependency_overrides.clear)
        app.dependency_overrides.update({get_db: test_db, get_current_user: test_user})
        self.client = httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test")
        self.addAsyncCleanup(self.client.aclose)

    async def request(self, method, path, *, user=None, headers=None, **kwargs):
        return await self.client.request(
            method, "/v1" + path,
            headers={"X-Test-User": str((user or self.owner).id), **(headers or {})},
            **kwargs,
        )

    async def ok(self, method, path, **kwargs):
        response = await self.request(method, path, **kwargs)
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    async def create_task(self, content="Task", *, project=None, user=None):
        return await self.ok("POST", "/tasks", user=user, json={
            "content": content, "project_id": (project or self.project).id,
        })

    async def test_soft_delete_hides_task_and_limits_trash_and_event_access(self):
        first = await self.create_task("First")
        second = await self.create_task("Second")
        self.assertEqual(await self.ok("DELETE", f"/tasks/{first['id']}", user=self.writer), {"ok": True})
        first_trash = (await self.ok("GET", "/trash"))[0]
        self.assertIsNotNone(first_trash["deleted_at"])
        self.assertEqual(await self.ok("GET", "/tasks"), [second])
        for method in ("GET", "DELETE"):
            response = await self.request(method, f"/tasks/{first['id']}")
            self.assertEqual(response.status_code, 404)
        await self.ok("DELETE", f"/tasks/{second['id']}")
        for user in (self.owner, self.writer):
            trash = await self.ok("GET", "/trash", user=user)
            self.assertEqual([task["id"] for task in trash], [second["id"], first["id"]])
            events = await self.ok("GET", f"/tasks/{first['id']}/events", user=user)
            self.assertEqual(events[0]["kind"], "deleted")
            self.assertEqual(events[0]["actor"], {"id": self.writer.id, "username": "writer"})
        for user in (self.reader, self.stranger):
            self.assertEqual(await self.ok("GET", "/trash", user=user), [])
            for method, path in (
                ("GET", f"/tasks/{first['id']}/events"),
                ("POST", f"/tasks/{first['id']}/restore"),
                ("DELETE", f"/trash/{first['id']}"),
            ):
                response = await self.request(method, path, user=user)
                self.assertEqual(response.status_code, 404)

    async def test_restore_uses_default_when_bucket_was_removed(self):
        default, doing, _ = await self.ok("GET", f"/projects/{self.project.id}/buckets")
        task = await self.create_task()
        path = f"/tasks/{task['id']}"
        await self.ok("POST", f"{path}/move", json={"bucket_id": doing["id"], "position": 12})
        await self.ok("DELETE", path)
        await self.ok("DELETE", f"/buckets/{doing['id']}")

        restored = await self.ok("POST", f"{path}/restore", user=self.writer)
        self.assertIsNone(restored["deleted_at"])
        self.assertEqual(restored["bucket_id"], default["id"])
        self.assertEqual(await self.ok("GET", path), restored)
        self.assertEqual(await self.ok("GET", "/trash"), [])
        events = await self.ok("GET", f"{path}/events")
        self.assertEqual(events[0]["kind"], "restored")
        self.assertEqual(events[0]["changes"]["bucket_id"], [None, default["id"]])
        self.assertEqual((await self.request("POST", f"{path}/restore")).status_code, 404)

    async def test_hard_delete_and_empty_trash_cascade_events(self):
        hard = await self.create_task("Hard delete")
        empty = await self.create_task("To empty")
        shared = await self.create_task("Writer-owned", user=self.writer)
        active = await self.create_task("Active")
        self.assertEqual((await self.request("DELETE", f"/trash/{active['id']}")).status_code, 404)
        for task in (hard, empty, shared):
            await self.ok("DELETE", f"/tasks/{task['id']}")
        self.assertEqual(await self.ok("DELETE", f"/trash/{hard['id']}", user=self.writer), {"ok": True})
        self.assertEqual(await self.ok("DELETE", "/trash"), {"deleted": 1})
        self.assertEqual(await self.ok("DELETE", "/trash"), {"deleted": 0})
        self.assertEqual([task["id"] for task in await self.ok("GET", "/trash")], [shared["id"]])
        self.assertEqual(await self.ok("GET", "/tasks"), [active])
        async with self.sessions() as db:
            for task in (hard, empty):
                self.assertIsNone(await db.get(Task, task["id"]))
                event = await db.scalar(select(TaskEvent.id).where(TaskEvent.task_id == task["id"]))
                self.assertIsNone(event)

    async def test_purge_only_removes_tasks_strictly_older_than_thirty_days(self):
        now = datetime(2026, 12, 6, tzinfo=timezone.utc)
        cutoff = now.replace(tzinfo=None) - timedelta(days=30)
        expired, boundary, recent, active = [await self.create_task() for _ in range(4)]
        async with self.sessions.begin() as db:
            for task, deleted_at in (
                (expired, cutoff - timedelta(microseconds=1)),
                (boundary, cutoff),
                (recent, cutoff + timedelta(days=1)),
            ):
                await db.execute(update(Task).where(Task.id == task["id"]).values(deleted_at=deleted_at))

        self.assertEqual(await purge_expired_trash(self.sessions, now), 1)
        self.assertEqual(await purge_expired_trash(self.sessions, now), 0)
        async with self.sessions() as db:
            ids = set(await db.scalars(select(Task.id)))
            self.assertEqual(ids, {task["id"] for task in (boundary, recent, active)})
            self.assertIsNone(await db.scalar(select(TaskEvent.id).where(TaskEvent.task_id == expired["id"])))

    async def test_notification_worker_purges_at_most_once_per_hour(self):
        times = iter([0, 3599, 3600, 7199, 7200])
        sleep = AsyncMock(side_effect=[None, None, None, None, asyncio.CancelledError()])
        worker_asyncio = SimpleNamespace(
            get_running_loop=lambda: SimpleNamespace(time=lambda: next(times)),
            sleep=sleep, CancelledError=asyncio.CancelledError,
        )
        with (
            patch("backend.services.notification_service.asyncio", worker_asyncio),
            patch("backend.services.notification_service.process_due_notifications", new_callable=AsyncMock) as notify,
            patch("backend.services.notification_service.purge_expired_trash", new_callable=AsyncMock) as purge,
        ):
            with self.assertRaises(asyncio.CancelledError):
                await notification_worker(self.sessions)
        self.assertEqual(notify.await_count, 5)
        self.assertEqual(purge.await_count, 3)

    async def test_events_include_field_diffs_actor_and_newest_first(self):
        default, doing, done = await self.ok("GET", f"/projects/{self.project.id}/buckets")
        task = await self.create_task("Before")
        path = f"/tasks/{task['id']}"
        patch_body = {"content": "After", "status": "completed", "due_date": "2027-01-02T12:30:00Z"}
        await self.ok("PATCH", path, json=patch_body)
        await self.ok("PATCH", path, json=patch_body)
        await self.ok("PATCH", path, json={})
        label = await self.ok("POST", "/labels", json={"title": "Today"})
        await self.ok("POST", f"{path}/labels", params={"label_id": label["id"]})
        await self.ok("POST", f"{path}/labels", params={"label_id": label["id"]})
        await self.ok("POST", f"{path}/move", json={"bucket_id": doing["id"], "position": 512})
        await self.ok("DELETE", f"{path}/labels/{label['id']}")

        events = await self.ok("GET", f"{path}/events")
        self.assertEqual([event["kind"] for event in events], ["updated", "moved", "updated", "updated", "created"])
        self.assertEqual(events[0]["changes"], {"labels": [["Today"], []]})
        self.assertEqual(events[1]["changes"], {
            "bucket_id": [done["id"], doing["id"]], "kanban_position": [1024, 512],
            "status": ["completed", "pending"],
        })
        self.assertEqual(events[2]["changes"], {"labels": [[], ["Today"]]})
        self.assertEqual(events[3]["changes"], {
            "bucket_id": [default["id"], done["id"]], "content": ["Before", "After"],
            "status": ["pending", "completed"], "due_date": [None, "2027-01-02T12:30:00"],
        })
        self.assertEqual(events[4]["changes"], {})
        self.assertTrue(all(event["task_id"] == task["id"] and event["created_at"] for event in events))
        self.assertEqual(events[4]["actor"], {"id": self.owner.id, "username": "owner"})
        read_events = await self.ok("GET", f"{path}/events?limit=2", user=self.reader)
        self.assertEqual(read_events, [{**events[0], "changes": {}}, events[1]])
        self.assertEqual((await self.request("GET", f"{path}/events", user=self.stranger)).status_code, 404)
        for limit in (0, 201):
            self.assertEqual((await self.request("GET", f"{path}/events?limit={limit}")).status_code, 422)

    async def test_history_supports_legacy_tasks_and_deleted_actors(self):
        async with self.sessions.begin() as db:
            task = Task(content="Legacy", project_id=self.project.id, owner_id=self.owner.id)
            db.add(task)
        path = f"/tasks/{task.id}"
        self.assertEqual(await self.ok("GET", f"{path}/events", user=self.reader), [])
        await self.ok("PATCH", path, user=self.writer, json={"content": "Edited"})
        async with self.sessions.begin() as db:
            writer = await db.get(User, self.writer.id)
            await db.delete(writer)
        events = await self.ok("GET", f"{path}/events")
        self.assertEqual(len(events), 1)
        self.assertIsNone(events[0]["actor"])
        self.assertEqual(events[0]["changes"], {"content": ["Legacy", "Edited"]})

    async def test_bulk_mixed_access_and_status_sync(self):
        default, _, done = await self.ok("GET", f"/projects/{self.project.id}/buckets")
        own = await self.create_task()
        shared = await self.create_task(project=self.readonly, user=self.reader)
        missing = 12345
        result = await self.ok("POST", "/tasks/bulk", json={
            "task_ids": [shared["id"], own["id"], missing], "action": "complete",
        })
        self.assertEqual(result["failed"], [
            {"id": shared["id"], "detail": "Project write permission required"},
            {"id": missing, "detail": "Task not found"},
        ])
        self.assertEqual(len(result["updated"]), 1)
        updated = result["updated"][0]
        self.assertEqual((updated["id"], updated["status"], updated["bucket_id"]), (own["id"], "completed", done["id"]))
        result = await self.ok("POST", "/tasks/bulk", json={"task_ids": [own["id"]], "action": "reopen"})
        reopened = result["updated"][0]
        self.assertEqual((reopened["status"], reopened["bucket_id"]), ("pending", default["id"]))
        events = await self.ok("GET", f"/tasks/{own['id']}/events")
        self.assertEqual([event["kind"] for event in events], ["updated", "updated", "created"])

    async def test_bulk_moves_labels_dates_priority_and_delete(self):
        task = await self.create_task()
        default, _, _ = await self.ok("GET", f"/projects/{self.destination.id}/buckets")
        own_label = await self.ok("POST", "/labels", json={"title": "Mine"})
        foreign_label = await self.ok("POST", "/labels", user=self.reader, json={"title": "Foreign"})

        async def bulk(action, value=None):
            return await self.ok("POST", "/tasks/bulk", json={"task_ids": [task["id"]], "action": action, "value": value})

        for action, value, detail in (
            ("move_project", self.readonly.id, "Project write permission required"),
            ("add_label", foreign_label["id"], "Label not found"),
        ):
            self.assertEqual(await bulk(action, value), {
                "updated": [], "failed": [{"id": task["id"], "detail": detail}],
            })
        moved = (await bulk("move_project", self.destination.id))["updated"][0]
        self.assertEqual((moved["project_id"], moved["bucket_id"]), (self.destination.id, default["id"]))
        self.assertEqual((await bulk("add_label", own_label["id"]))["updated"][0]["labels"], [own_label])
        self.assertEqual((await bulk("remove_label", own_label["id"]))["updated"][0]["labels"], [])
        self.assertEqual((await bulk("set_priority", 5))["updated"][0]["priority"], 5)
        self.assertIsNone((await bulk("set_priority"))["updated"][0]["priority"])
        self.assertEqual((await bulk("set_due", "2027-01-02T12:30:00+05:30"))["updated"][0]["due_date"], "2027-01-02T07:00:00")
        self.assertIsNone((await bulk("set_due"))["updated"][0]["due_date"])
        deleted = (await bulk("delete"))["updated"][0]
        self.assertIsNotNone(deleted["deleted_at"])
        self.assertEqual(await self.ok("GET", "/trash"), [deleted])

    async def test_bulk_rejects_bad_shape_before_any_mutation(self):
        task = await self.create_task()
        for body in (
            {"task_ids": [], "action": "delete"},
            {"task_ids": list(range(1, 202)), "action": "complete"},
            {"task_ids": [task["id"]] * 2, "action": "delete"},
            {"task_ids": [True], "action": "delete"},
            {"action": "unknown"},
            {"action": "delete", "value": 1},
            {"action": "move_project"},
            {"action": "add_label", "value": "1"},
            {"action": "set_priority", "value": 0},
            {"action": "set_priority", "value": True},
            {"action": "set_due", "value": "2027-01-02"},
            {"action": "set_due", "value": " "},
            {"action": "set_due", "value": 123},
        ):
            with self.subTest(body=body):
                response = await self.request("POST", "/tasks/bulk", json={"task_ids": [task["id"]], **body})
                self.assertEqual(response.status_code, 422, response.text)
        self.assertEqual(await self.ok("GET", f"/tasks/{task['id']}"), task)

    async def test_bulk_savepoint_rolls_back_a_failed_mutation(self):
        first, failed, last = [await self.create_task() for _ in range(3)]

        async def fail_after_writing(db, task, *args):
            await apply_task_patch(db, task, *args)
            if task.id == failed["id"]:
                await db.flush()
                raise HTTPException(status_code=422, detail="Fixture validation failure")

        with patch("backend.routers.trash.apply_task_patch", fail_after_writing):
            result = await self.ok("POST", "/tasks/bulk", json={
                "task_ids": [task["id"] for task in (first, failed, last)],
                "action": "set_priority", "value": 5,
            })
        self.assertEqual([task["id"] for task in result["updated"]], [first["id"], last["id"]])
        self.assertEqual(result["failed"], [{"id": failed["id"], "detail": "Fixture validation failure"}])
        self.assertEqual(await self.ok("GET", f"/tasks/{failed['id']}"), failed)
        events = await self.ok("GET", f"/tasks/{failed['id']}/events")
        self.assertEqual([event["kind"] for event in events], ["created"])

    async def test_concurrent_bulk_requests_can_process_tasks_in_opposite_orders(self):
        first, second = [await self.create_task() for _ in range(2)]
        first_updates = asyncio.Barrier(2)

        async def synchronize_first_updates(db, task, user_id, update_data, projects):
            await apply_task_patch(db, task, user_id, update_data, projects)
            first_id = first["id"] if update_data["priority"] == 1 else second["id"]
            if task.id == first_id:
                await first_updates.wait()

        with patch("backend.routers.trash.apply_task_patch", synchronize_first_updates):
            results = await asyncio.wait_for(asyncio.gather(*(
                self.ok("POST", "/tasks/bulk", json={
                    "task_ids": ids, "action": "set_priority", "value": priority,
                })
                for ids, priority in (([first["id"], second["id"]], 1), ([second["id"], first["id"]], 2))
            )), timeout=10)
        self.assertEqual([result["failed"] for result in results], [[], []])
        for task in (first, second):
            events = await self.ok("GET", f"/tasks/{task['id']}/events")
            self.assertEqual([event["kind"] for event in events], ["updated", "updated", "created"])

    async def test_conditional_patch_uses_iso_and_http_dates_at_second_precision(self):
        task = await self.create_task()
        path = f"/tasks/{task['id']}"
        current = datetime.fromisoformat(task["updated_at"]).replace(tzinfo=timezone.utc)
        old = (current - timedelta(seconds=1)).isoformat()
        conflict = await self.request("PATCH", path, headers={"If-Unmodified-Since": old}, json={"content": "Stale"})
        self.assertEqual(conflict.status_code, 412)
        self.assertEqual(conflict.json(), {"detail": "Task was modified", "task": task})
        equal = format_datetime(current, usegmt=True)
        self.assertEqual(await self.ok("PATCH", path, headers={"If-Unmodified-Since": equal}, json={}), task)
        newer = (current + timedelta(days=1)).astimezone(timezone(timedelta(hours=5, minutes=30)))
        updated = await self.ok("PATCH", path, headers={"If-Unmodified-Since": newer.isoformat()}, json={"content": "New"})
        self.assertEqual(updated["content"], "New")

    async def test_two_conditional_patches_cannot_both_use_the_same_old_version(self):
        task = await self.create_task()
        old = datetime(2026, 1, 1)
        async with self.sessions.begin() as db:
            await db.execute(update(Task).where(Task.id == task["id"]).values(updated_at=old))
        responses = await asyncio.gather(*(
            self.request("PATCH", f"/tasks/{task['id']}", headers={"If-Unmodified-Since": old.isoformat()}, json={"content": content})
            for content in ("First update", "Second update")
        ))
        self.assertEqual(sorted(response.status_code for response in responses), [200, 412])
        success = next(response.json() for response in responses if response.status_code == 200)
        conflict = next(response.json() for response in responses if response.status_code == 412)
        self.assertEqual(conflict["task"], success)

    async def test_deleted_task_does_not_notify_or_count_in_kanban(self):
        _, doing, _ = await self.ok("GET", f"/projects/{self.project.id}/buckets")
        deleted = await self.create_task("Trashed task")
        active = await self.create_task("Active task")
        path = f"/tasks/{deleted['id']}"
        await self.ok("POST", f"{path}/move", json={"bucket_id": doing["id"], "position": 50})
        await self.ok("PATCH", f"/buckets/{doing['id']}", json={"limit": 1})
        now = datetime.utcnow()
        reminder_body = {"reminder": (now - timedelta(minutes=1)).isoformat()}
        reminder = await self.ok("POST", f"{path}/reminders", json=reminder_body)
        await self.ok("POST", f"/tasks/{active['id']}/reminders", json=reminder_body)
        label = await self.ok("POST", "/labels", json={"title": "Label"})
        await self.ok("DELETE", path)

        for method, url, body in (
            ("POST", f"{path}/labels?label_id={label['id']}", None),
            ("DELETE", f"{path}/labels/{label['id']}", None),
            ("GET", f"{path}/reminders", None),
            ("POST", f"{path}/reminders", reminder_body),
            ("PUT", f"/reminders/{reminder['id']}", reminder_body),
            ("DELETE", f"/reminders/{reminder['id']}", None),
            ("POST", f"{path}/assignees", {"user_id": self.reader.id}),
            ("POST", f"{path}/subscription", None),
            ("POST", f"{path}/move", {"bucket_id": doing["id"], "position": 1}),
        ):
            with self.subTest(method=method, url=url):
                self.assertEqual((await self.request(method, url, json=body)).status_code, 404)
        export = await self.ok("GET", "/export/json")
        self.assertEqual([task["id"] for task in export["tasks"]], [active["id"]])

        async with self.sessions.begin() as db:
            await _enqueue_events(db, now, 100)
            notified = list(await db.scalars(select(NotificationEvent.task_id)))
            self.assertEqual(notified, [active["id"]])
            prior = NotificationEvent(
                kind="task_reminder_due", task_id=deleted["id"], reminder_id=reminder["id"], user_id=self.owner.id,
            )
            db.add(prior)
            await db.flush()
            self.assertIsNone(await _delivery_context(db, SimpleNamespace(event_id=prior.id, user_id=self.owner.id)))

        moved = await self.ok("POST", f"/tasks/{active['id']}/move", json={"bucket_id": doing["id"], "position": 100})
        self.assertEqual(moved["bucket_id"], doing["id"])
        new_task = await self.create_task()
        self.assertEqual(new_task["kanban_position"], 1024)
        async with self.sessions() as db:
            bucket = await db.get(KanbanBucket, doing["id"])
            self.assertEqual(bucket.limit, 1)
