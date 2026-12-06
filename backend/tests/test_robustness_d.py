"""Release D HTTP regressions against disposable PostgreSQL schemas."""
import asyncio
from datetime import datetime, timedelta
import os
import unittest
import uuid

from fastapi import Depends, Header
import httpx
from sqlalchemy import insert, select, text
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from backend.db import get_db
from backend.main import app
from backend.models import Base, NotificationEvent, Project, ProjectUserShare, Task, TaskLabel, User
from backend.services.auth_service import get_current_user


class RobustnessDTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        url = os.environ.get("DATABASE_URL", "").replace("postgresql://", "postgresql+asyncpg://", 1)
        if not url or make_url(url).database != "robd_test":
            self.skipTest("A dedicated robd_test PostgreSQL database is required")

        schema = "robd_" + uuid.uuid4().hex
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
            self.owner, self.reader, self.writer, self.admin, self.stranger = [
                User(username=name, email=f"{name}@example.test", password_hash="unused")
                for name in ("owner", "reader", "writer", "admin", "stranger")
            ]
            db.add_all([self.owner, self.reader, self.writer, self.admin, self.stranger])
            await db.flush()
            self.project = Project(name="Shared project", owner_id=self.owner.id)
            self.private = Project(name="Private project", owner_id=self.stranger.id)
            db.add_all([self.project, self.private])
            await db.flush()
            db.add_all([
                ProjectUserShare(project_id=self.project.id, user_id=user.id, permission=permission)
                for user, permission in ((self.reader, "read"), (self.writer, "write"), (self.admin, "admin"))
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

    async def request(self, method, path, *, user=None, status=200, **kwargs):
        response = await self.client.request(
            method, "/v1" + path, headers={"X-Test-User": str((user or self.owner).id)}, **kwargs,
        )
        self.assertEqual(response.status_code, status, response.text)
        return response.json()

    async def create_task(self, content, *, project=None, user=None, **fields):
        return await self.request("POST", "/tasks", user=user, json={
            "content": content, "project_id": (project or self.project).id, **fields,
        })

    async def test_search_scopes_each_type_and_escapes_wildcards(self):
        await self.request("PATCH", f"/projects/{self.project.id}", json={"name": "Plan 50%_ready"})
        await self.request("PATCH", f"/projects/{self.private.id}", user=self.stranger, json={"name": "Secret 50%_ready"})
        archived = await self.request("POST", "/projects", json={"name": "Old 50%_ready"})
        await self.request("PATCH", f"/projects/{archived['id']}", json={"archived": True})
        pending = await self.create_task("Read notes", description="It is 50%_READY")
        recent = await self.create_task("Still 50%_ready")
        done = await self.create_task("Another 50%_ready", status="completed")
        deleted = await self.create_task("Deleted 50%_ready")
        await self.request("DELETE", f"/tasks/{deleted['id']}")
        await self.create_task("Private 50%_ready", project=self.private, user=self.stranger)
        await self.create_task("Not literal 50XYready")
        await self.create_task("No underscore 50%Xready")
        label = await self.request("POST", "/labels", json={"title": "50%_ready"})
        await self.request("POST", "/labels", user=self.reader, json={"title": "50%_ready"})

        result = await self.request("GET", "/search", params={"q": "  50%_ready  "})
        self.assertEqual([task["id"] for task in result["tasks"]], [recent["id"], pending["id"], done["id"]])
        self.assertEqual([project["id"] for project in result["projects"]], [self.project.id])
        self.assertEqual(result["labels"], [label])
        shared = await self.request("GET", "/search", user=self.reader, params={"q": "%_", "limit": 1})
        self.assertEqual([task["id"] for task in shared["tasks"]], [recent["id"]])
        self.assertEqual([item["owner_id"] for item in shared["labels"]], [self.reader.id])
        for params in ({}, {"q": " "}, {"q": "a" * 201}, {"q": "a", "limit": 0}, {"q": "a", "limit": 51}):
            await self.request("GET", "/search", params=params, status=422)

    async def test_notifications_count_all_visible_unread_and_mark_seen(self):
        first = await self.create_task("First task")
        latest = await self.create_task("Current task title")
        deleted = await self.create_task("Deleted task")
        await self.request("DELETE", f"/tasks/{deleted['id']}")
        now = datetime.utcnow()
        async with self.sessions.begin() as db:
            db.add_all([
                NotificationEvent(
                    kind=kind, task_id=task["id"] if task else None, user_id=user.id,
                    created_at=now - timedelta(seconds=seconds), payload={"task_content": "Old title"},
                )
                for kind, task, user, seconds in (
                    ("task_reminder_due", first, self.owner, 60),
                    ("custom_event", latest, self.owner, 30),
                    ("task_reminder_due", deleted, self.owner, 20),
                    ("task_reminder_due", latest, self.reader, 10),
                    ("taskless_event", None, self.owner, 5),
                )
            ])

        feed = await self.request("GET", "/notifications")
        self.assertEqual(feed["unread_count"], 2)
        self.assertEqual([item["task_id"] for item in feed["items"]], [latest["id"], first["id"]])
        self.assertEqual(feed["items"][0]["kind"], "custom_event")
        self.assertEqual(feed["items"][0]["task_title"], "Current task title")
        self.assertTrue(all(item["unread"] for item in feed["items"]))
        limited = await self.request("GET", "/notifications", params={"limit": 1})
        self.assertEqual(limited, {"items": feed["items"][:1], "unread_count": 2})
        self.assertEqual(await self.request("POST", "/notifications/seen"), {"ok": True})
        feed = await self.request("GET", "/notifications")
        self.assertEqual(feed["unread_count"], 0)
        self.assertFalse(any(item["unread"] for item in feed["items"]))

        async with self.sessions.begin() as db:
            user = await db.get(User, self.owner.id)
            db.add_all([
                NotificationEvent(kind="boundary", task_id=latest["id"], user_id=user.id, created_at=user.notifications_seen_at),
                NotificationEvent(kind="new", task_id=latest["id"], user_id=user.id, created_at=datetime.utcnow()),
            ])
        feed = await self.request("GET", "/notifications")
        self.assertEqual(feed["unread_count"], 1)
        self.assertEqual([(item["kind"], item["unread"]) for item in feed["items"][:2]], [("new", True), ("boundary", False)])
        self.assertEqual((await self.request("GET", "/notifications", user=self.reader))["unread_count"], 1)
        for limit in (0, 101):
            await self.request("GET", "/notifications", params={"limit": limit}, status=422)

    async def test_project_color_archive_and_inbox_permissions(self):
        path = f"/projects/{self.project.id}"
        for color in ("red", "#12345", "ABC123", "#AAbbCC\n"):
            await self.request("PATCH", path, json={"color": color}, status=422)
        self.assertEqual((await self.request("PATCH", path, user=self.writer, json={"color": "#AAbbCC"}))["color"], "#AAbbCC")
        self.assertIsNone((await self.request("PATCH", path, json={"color": None}))["color"])
        for user in (self.reader, self.writer):
            await self.request("PATCH", path, user=user, json={"archived": True}, status=403)
        archived = await self.request("PATCH", path, user=self.admin, json={"archived": True})
        self.assertTrue(archived["archived_at"])
        self.assertEqual(await self.request("GET", "/projects"), [])
        self.assertEqual(await self.request("GET", "/projects?include_archived=true"), [archived])
        self.assertIsNone((await self.request("PATCH", path, json={"archived": False}))["archived_at"])
        inbox = await self.request("POST", "/tasks", json={"content": "Inbox task"})
        path = f"/projects/{inbox['project_id']}"
        await self.request("PATCH", path, json={"archived": True, "is_persistent": False}, status=409)
        await self.request("DELETE", path, status=409)

    async def test_duplicate_copies_board_and_tasks_owned_by_caller(self):
        project_path = f"/projects/{self.project.id}"
        await self.request("PATCH", project_path, json={"description": "Notes", "prompt": "Prompt", "color": "#123ABC"})
        _, doing, _ = await self.request("GET", f"{project_path}/buckets")
        await self.request("PATCH", f"/buckets/{doing['id']}", json={
            "title": "Ready", "position": 900, "limit": 5, "is_default": True,
        })
        source_buckets = await self.request("GET", f"{project_path}/buckets")
        task = await self.create_task(
            "Copy me", description="Task notes", tags=["plan"], priority=4, due_date="2027-02-03T07:00:00Z",
            start_date="2027-02-01T07:00:00Z", end_date="2027-02-05T07:00:00Z", repeat_rule="every 2 days",
            reminders=[{"reminder": "2027-02-03T07:00:00Z"}],
        )
        task_path = f"/tasks/{task['id']}"
        await self.request("PATCH", task_path, json={"is_favorite": True})
        task = await self.request("POST", f"{task_path}/move", json={"bucket_id": doing["id"], "position": 699})
        await self.request("POST", f"{task_path}/assignees", json={"user_id": self.reader.id})
        await self.request("POST", f"{task_path}/subscription", user=self.reader)
        own_label = await self.request("POST", "/labels", user=self.reader, json={"title": "Mine"})
        foreign = await self.request("POST", "/labels", json={"title": "Foreign"})
        async with self.sessions.begin() as db:
            db.add_all(TaskLabel(task_id=task["id"], label_id=label["id"]) for label in (own_label, foreign))
        discarded = await self.create_task("Do not copy")
        await self.request("DELETE", f"/tasks/{discarded['id']}")
        await self.request("POST", f"{project_path}/duplicate", user=self.stranger, status=404)

        copies = await asyncio.gather(*[
            self.request("POST", f"{project_path}/duplicate", user=self.reader, json={}) for _ in range(2)
        ])
        first, second = sorted(copies, key=lambda project: project["id"])
        self.assertEqual([first["name"], second["name"]], ["Shared project (copy)", "Shared project (copy) 2"])
        custom = await self.request("POST", f"{project_path}/duplicate", user=self.reader, json={"title": "Shared project"})
        self.assertEqual(custom["name"], self.project.name)
        self.assertEqual([first[field] for field in ("description", "prompt", "color")], ["Notes", "Prompt", "#123ABC"])
        path = f"/projects/{first['id']}"
        await self.request("GET", path, status=404)
        buckets = await self.request("GET", f"{path}/buckets", user=self.reader)
        for before, after in zip(source_buckets, buckets, strict=True):
            self.assertNotEqual(before["id"], after["id"])
            for field in ("title", "position", "limit", "is_default", "is_done"):
                self.assertEqual(before[field], after[field])

        [copied] = await self.request("GET", "/tasks", user=self.reader, params={"project_id": first["id"]})
        self.assertNotEqual(copied["id"], task["id"])
        self.assertEqual(copied["bucket_id"], next(bucket["id"] for bucket in buckets if bucket["title"] == "Ready"))
        for field in (
            "content", "description", "status", "priority", "start_date", "end_date", "due_date",
            "repeat_after", "repeat_mode", "tags", "kanban_position",
        ):
            self.assertEqual(copied[field], task[field], field)
        self.assertEqual(copied["labels"], [own_label])
        self.assertEqual(copied["reminders"], [])
        self.assertEqual(copied["assignees"], [])
        self.assertFalse(copied["is_favorite"] or copied["is_subscribed"])
        events = await self.request("GET", f"/tasks/{copied['id']}/events", user=self.reader)
        self.assertEqual([(event["kind"], event["actor"]["id"]) for event in events], [("created", self.reader.id)])

    async def test_duplicate_rejects_more_than_1000_live_tasks(self):
        async with self.sessions.begin() as db:
            await db.execute(insert(Task), [
                {"content": f"Task {i}", "project_id": self.project.id, "owner_id": self.owner.id}
                for i in range(1001)
            ])
        await self.request("POST", f"/projects/{self.project.id}/duplicate", status=409)
        self.assertEqual([project["id"] for project in await self.request("GET", "/projects")], [self.project.id])

    async def test_project_delete_rehomes_new_and_existing_trash_to_owner_inbox(self):
        path = f"/projects/{self.project.id}"
        await self.request("GET", f"{path}/buckets")
        live = await self.create_task("Still active")
        old = await self.create_task("Already trashed")
        await self.request("DELETE", f"/tasks/{old['id']}")
        self.assertEqual(await self.request("DELETE", path, status=409), {"detail": "Archive the project before deleting it"})
        await self.request("PATCH", path, user=self.admin, json={"archived": True})
        for user in (self.writer, self.reader, self.stranger):
            await self.request("DELETE", path, user=user, status=403)
        self.assertEqual(await self.request("DELETE", path, user=self.admin), {"ok": True, "trashed_tasks": 1})
        await self.request("GET", path, status=404)
        [inbox] = await self.request("GET", "/projects")
        self.assertEqual(inbox["name"], "Inbox")
        trash = await self.request("GET", "/trash")
        self.assertEqual({task["id"] for task in trash}, {live["id"], old["id"]})
        for task in trash:
            self.assertEqual(task["project_id"], inbox["id"])
            self.assertIsNone(task["bucket_id"])
            self.assertIsNone(task["kanban_position"])
            events = await self.request("GET", f"/tasks/{task['id']}/events")
            self.assertEqual([event["kind"] for event in events], ["deleted", "created"])
        restored = await self.request("POST", f"/tasks/{live['id']}/restore")
        self.assertEqual(restored["project_id"], inbox["id"])
        self.assertIsNone(restored["deleted_at"])

    async def test_project_admin_delete_routes_tasks_to_each_owners_inbox(self):
        owner_inbox_task = await self.request("POST", "/tasks", json={"content": "Already in Inbox"})
        owner_task = await self.create_task("Owned by project owner")
        admin_task = await self.create_task("Owned by project admin", user=self.admin)
        async with self.sessions.begin() as db:
            ownerless_task = Task(content="Ownerless task", project_id=self.project.id)
            db.add(ownerless_task)

        path = f"/projects/{self.project.id}"
        await self.request("PATCH", path, user=self.admin, json={"archived": True})
        self.assertEqual(await self.request("DELETE", path, user=self.admin), {"ok": True, "trashed_tasks": 3})
        [owner_inbox] = await self.request("GET", "/projects")
        [admin_inbox] = await self.request("GET", "/projects", user=self.admin)
        self.assertEqual(owner_inbox["name"], "Inbox")
        self.assertEqual(admin_inbox["name"], "Inbox")
        self.assertEqual(owner_inbox["id"], owner_inbox_task["project_id"])
        self.assertNotEqual(owner_inbox["id"], admin_inbox["id"])

        [trashed] = await self.request("GET", "/trash")
        self.assertEqual((trashed["id"], trashed["project_id"]), (owner_task["id"], owner_inbox["id"]))
        admin_trash = await self.request("GET", "/trash", user=self.admin)
        self.assertEqual(
            {task["id"]: task["project_id"] for task in admin_trash},
            {admin_task["id"]: admin_inbox["id"], ownerless_task.id: admin_inbox["id"]},
        )
        restore_path = f"/tasks/{owner_task['id']}/restore"
        await self.request("POST", restore_path, user=self.admin, status=404)
        restored = await self.request("POST", restore_path)
        self.assertEqual((restored["id"], restored["project_id"]), (owner_task["id"], owner_inbox["id"]))
        self.assertIsNone(restored["deleted_at"])

    async def test_unarchived_project_with_only_trash_can_be_deleted(self):
        task = await self.create_task("Only trash")
        await self.request("DELETE", f"/tasks/{task['id']}")
        self.assertEqual(await self.request("DELETE", f"/projects/{self.project.id}"), {"ok": True, "trashed_tasks": 0})
        [trashed] = await self.request("GET", "/trash")
        self.assertEqual(trashed["id"], task["id"])
        self.assertNotEqual(trashed["project_id"], self.project.id)

    async def test_saved_filter_crud_title_conflicts_and_owner_isolation(self):
        body = {"title": "Upcoming", "filters": {"due_from": "2027-01-01", "show_done": False}}
        saved = await self.request("POST", "/filters", json=body)
        self.assertEqual({key: saved[key] for key in body}, body)
        self.assertTrue(saved["created_at"] and saved["updated_at"])
        path = f"/filters/{saved['id']}"
        self.assertEqual(await self.request("GET", "/filters"), [saved])
        self.assertEqual(await self.request("GET", path), saved)
        self.assertEqual(await self.request("GET", "/filters", user=self.reader), [])
        await self.request("POST", "/filters", user=self.reader, json=body)
        for method, suffix, payload in (("GET", "", None), ("GET", "/tasks", None), ("PATCH", "", {}), ("DELETE", "", None)):
            await self.request(method, path + suffix, user=self.reader, json=payload, status=404)
        await self.request("POST", "/filters", status=409, json=body)
        await self.request("POST", "/filters", json={"title": "Existing", "filters": {}})
        await self.request("PATCH", path, json={"title": "Existing"}, status=409)

        renamed = await self.request("PATCH", path, json={"title": "Current"})
        self.assertEqual(renamed["filters"], body["filters"])
        updated = await self.request("PATCH", path, json={"filters": {"priority": 2}})
        self.assertEqual(updated["title"], "Current")
        self.assertEqual(updated["filters"], {"priority": 2})
        self.assertEqual(updated["created_at"], saved["created_at"])
        self.assertGreater(updated["updated_at"], saved["updated_at"])
        self.assertEqual(await self.request("DELETE", path), {"ok": True})
        await self.request("GET", path, status=404)

    async def test_saved_filter_criteria_validate_on_create_and_patch(self):
        saved = await self.request("POST", "/filters", json={"title": "Base", "filters": {}})
        for criteria in (
            {"unknown": True}, {"search": "x" * 201}, {"show_done": None}, {"priority": 0}, {"priority": 6},
            {"priority": True}, {"label_ids": list(range(51))}, {"project_ids": list(range(51))}, {"due_to": "invalid date"},
        ):
            with self.subTest(criteria=criteria):
                await self.request("POST", "/filters", json={"title": "Invalid", "filters": criteria}, status=422)
                await self.request("PATCH", f"/filters/{saved['id']}", json={"filters": criteria}, status=422)

    async def test_saved_filter_evaluation_for_each_key_and_utc_due_bounds(self):
        archived = await self.request("POST", "/projects", json={"name": "Old work"})
        archived_task = await self.request("POST", "/tasks", json={"content": "Checklist", "project_id": archived["id"]})
        await self.request("PATCH", f"/projects/{archived['id']}", json={"archived": True})
        early = await self.create_task("Plan 10%", priority=2, due_date="2027-01-03T01:00:00+05:30")
        late = await self.create_task("Plan 100", priority=3, due_date="2027-01-02T23:59:59Z")
        done = await self.create_task("Done", status="completed", due_date="2027-01-03T00:00:00Z")
        null_due = await self.create_task("No due date")
        null_due_new = await self.create_task("No due date either")
        deleted = await self.create_task("Deleted")
        await self.request("DELETE", f"/tasks/{deleted['id']}")
        await self.create_task("Private", project=self.private, user=self.stranger)
        own_label = await self.request("POST", "/labels", json={"title": "Own label"})
        foreign = await self.request("POST", "/labels", user=self.writer, json={"title": "Foreign label"})
        await self.request("POST", f"/tasks/{early['id']}/labels", params={"label_id": own_label["id"]})
        await self.request("POST", f"/tasks/{late['id']}/labels", user=self.writer, params={"label_id": foreign["id"]})

        saved = await self.request("POST", "/filters", json={"title": "Tasks", "filters": {}})
        path = f"/filters/{saved['id']}"
        for criteria, expected in (
            ({}, [early, late, done, null_due_new, null_due]),
            ({"search": " PLAN 10% "}, [early]),
            ({"show_done": False}, [early, late, null_due_new, null_due]),
            ({"priority": 3}, [late]),
            ({"label_ids": [foreign["id"], own_label["id"]]}, [early]),
            ({"label_ids": [foreign["id"]]}, []),
            ({"project_ids": [archived["id"], self.private.id, 2**70]}, [archived_task]),
            ({"project_ids": [self.private.id]}, []),
            ({"due_from": "2027-01-02", "due_to": "2027-01-02"}, [early, late]),
            ({"due_from": "2027-01-03"}, [done]),
            ({"due_to": "2027-01-02"}, [early, late]),
        ):
            with self.subTest(criteria=criteria):
                await self.request("PATCH", path, json={"filters": criteria})
                tasks = await self.request("GET", path + "/tasks")
                self.assertEqual([task["id"] for task in tasks], [task["id"] for task in expected])

    async def test_saved_filter_caps_results_at_500(self):
        async with self.sessions.begin() as db:
            await db.execute(insert(Task), [
                {"content": f"Task {i}", "project_id": self.project.id, "owner_id": self.owner.id}
                for i in range(501)
            ])
            newest = await db.scalar(select(Task.id).order_by(Task.id.desc()).limit(1))
        saved = await self.request("POST", "/filters", json={"title": "All", "filters": {}})
        results = await self.request("GET", f"/filters/{saved['id']}/tasks")
        self.assertEqual(len(results), 500)
        self.assertEqual(results[0]["id"], newest)
