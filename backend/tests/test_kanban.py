"""HTTP-level Kanban regressions using disposable PostgreSQL schemas.

Run only with DATABASE_URL pointing to an isolated database named kanban_test.
"""
import asyncio
import os
import unittest
import uuid

import httpx
from fastapi import Depends, FastAPI, Header
from sqlalchemy import text
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from backend.api import router
from backend.db import get_db
from backend.models import Base, Project, ProjectUserShare, Task, User
from backend.routers.kanban import router as kanban_router
from backend.services.auth_service import get_current_user


@unittest.skipUnless(os.environ.get("DATABASE_URL"), "isolated DATABASE_URL required")
class KanbanTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        url = os.environ["DATABASE_URL"].replace("postgresql://", "postgresql+asyncpg://", 1)
        if make_url(url).database != "kanban_test":
            raise RuntimeError("Refusing Kanban tests outside the dedicated kanban_test database")
        self.schema = "kanban_" + uuid.uuid4().hex
        self.admin_engine = create_async_engine(url)
        async with self.admin_engine.begin() as conn:
            await conn.execute(text(f'CREATE SCHEMA "{self.schema}"'))
        self.engine = create_async_engine(url, connect_args={"server_settings": {"search_path": self.schema}})
        async with self.engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
        self.sessions = async_sessionmaker(self.engine, expire_on_commit=False)
        async with self.sessions() as db:
            self.owner, self.reader, self.stranger = [
                User(username=f"user{i}", email=f"u{i}@example.com", password_hash="unused")
                for i in range(3)
            ]
            db.add_all([self.owner, self.reader, self.stranger])
            await db.flush()
            self.project = Project(name="private", owner_id=self.owner.id)
            self.destination = Project(name="destination", owner_id=self.owner.id)
            self.blank_project = Project(name="blank", owner_id=self.owner.id)
            db.add_all([self.project, self.destination, self.blank_project])
            await db.flush()
            self.task = Task(content="pending task", owner_id=self.owner.id, project_id=self.project.id)
            self.completed = Task(
                content="completed task", owner_id=self.owner.id,
                project_id=self.project.id, status="completed",
            )
            db.add_all([
                self.task, self.completed,
                ProjectUserShare(project_id=self.project.id, user_id=self.reader.id, permission="read"),
            ])
            await db.commit()

        async def test_db():
            async with self.sessions() as db:
                yield db

        async def test_user(x_test_user: int = Header(), db=Depends(get_db)):
            return await db.get(User, x_test_user)

        app = FastAPI()
        app.include_router(router, prefix="/v1")
        app.include_router(kanban_router, prefix="/v1")
        app.dependency_overrides[get_db] = test_db
        app.dependency_overrides[get_current_user] = test_user
        self.client = httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test")

    async def asyncTearDown(self):
        if hasattr(self, "client"):
            await self.client.aclose()
        if hasattr(self, "engine"):
            await self.engine.dispose()
        if hasattr(self, "admin_engine"):
            async with self.admin_engine.begin() as conn:
                await conn.execute(text(f'DROP SCHEMA "{self.schema}" CASCADE'))
            await self.admin_engine.dispose()

    async def request(self, user, method, path, **kwargs):
        return await self.client.request(method, "/v1" + path, headers={"X-Test-User": str(user.id)}, **kwargs)

    async def owner_json(self, method, path, **kwargs):
        response = await self.request(self.owner, method, path, **kwargs)
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    async def get_buckets(self, project=None):
        project = project or self.project
        return await self.owner_json("GET", f"/projects/{project.id}/buckets")

    async def move(self, task_id, bucket_id, position=1024):
        return await self.request(
            self.owner, "POST", f"/tasks/{task_id}/move",
            json={"bucket_id": bucket_id, "position": position},
        )

    async def test_lazy_initialization_and_existing_task_placement(self):
        buckets = await self.get_buckets()
        self.assertEqual([bucket["title"] for bucket in buckets], ["To Do", "Doing", "Done"])
        self.assertEqual([bucket["position"] for bucket in buckets], [1024, 2048, 3072])
        self.assertEqual([bucket["limit"] for bucket in buckets], [0, 0, 0])
        self.assertEqual([bucket["project_id"] for bucket in buckets], [self.project.id] * 3)
        self.assertEqual([bucket["is_default"] for bucket in buckets], [True, False, False])
        self.assertEqual([bucket["is_done"] for bucket in buckets], [False, False, True])
        for task, bucket in ((self.task, buckets[0]), (self.completed, buckets[2])):
            response = await self.owner_json("GET", f"/tasks/{task.id}")
            self.assertEqual(response["bucket_id"], bucket["id"])
            self.assertEqual(response["kanban_position"], 1024)
        self.assertEqual(await self.get_buckets(), buckets)

    async def test_concurrent_initialization_creates_one_set_of_buckets(self):
        first, second = await asyncio.gather(self.get_buckets(), self.get_buckets())
        self.assertEqual(len(first), 3)
        self.assertEqual(second, first)
        self.assertEqual(await self.get_buckets(), first)

    async def test_get_repairs_unassigned_tasks_and_cross_project_buckets_in_id_order(self):
        default, _, done = await self.get_buckets()
        foreign, _, _ = await self.get_buckets(self.destination)
        async with self.sessions() as db:
            tasks = [
                Task(content="foreign", project_id=self.project.id, bucket_id=foreign["id"], kanban_position=1024),
                Task(content="unassigned", project_id=self.project.id),
                Task(content="completed elsewhere", project_id=self.project.id, status="completed"),
            ]
            db.add_all(tasks)
            await db.commit()

        await self.get_buckets()
        for task, bucket, position in zip(tasks, (default, default, done), (2048, 3072, 2048)):
            response = await self.owner_json("GET", f"/tasks/{task.id}")
            self.assertEqual((response["bucket_id"], response["kanban_position"]), (bucket["id"], position))

    async def test_create_task_appends_to_default_bucket_only_on_initialized_board(self):
        default, _, _ = await self.get_buckets()
        response = await self.owner_json("POST", "/tasks", json={
            "content": "new task", "project_id": self.project.id, "status": "completed",
        })
        self.assertEqual(response["bucket_id"], default["id"])
        self.assertEqual(response["kanban_position"], 2048)

        response = await self.owner_json("POST", "/tasks", json={
            "content": "no board", "project_id": self.blank_project.id,
        })
        self.assertIsNone(response["bucket_id"])
        self.assertIsNone(response["kanban_position"])

    async def test_move_into_and_out_of_done_bucket_syncs_status(self):
        _, doing, done = await self.get_buckets()
        for bucket, position, status in ((done, 512, "completed"), (doing, 256, "pending")):
            response = await self.move(self.task.id, bucket["id"], position)
            self.assertEqual(response.status_code, 200, response.text)
            self.assertEqual(response.json()["status"], status)
            self.assertEqual(response.json()["bucket_id"], bucket["id"])
            self.assertEqual(response.json()["kanban_position"], position)

    async def test_patch_status_places_task_in_done_and_default_buckets(self):
        default, _, done = await self.get_buckets()
        for status, bucket in (("completed", done), ("pending", default)):
            response = await self.owner_json("PATCH", f"/tasks/{self.task.id}", json={"status": status})
            self.assertEqual(response["bucket_id"], bucket["id"])
            self.assertEqual(response["status"], status)

    async def test_bucket_limit_rejects_entry_and_allows_reordering(self):
        default, _, _ = await self.get_buckets()
        await self.owner_json("PATCH", f"/buckets/{default['id']}", json={"limit": 1})
        response = await self.move(self.completed.id, default["id"])
        self.assertEqual(response.status_code, 409, response.text)
        self.assertEqual(response.json(), {"detail": "Bucket limit reached"})
        response = await self.move(self.task.id, default["id"], 128)
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["kanban_position"], 128)

    async def test_concurrent_moves_respect_bucket_limit(self):
        _, doing, _ = await self.get_buckets()
        await self.owner_json("PATCH", f"/buckets/{doing['id']}", json={"limit": 1})
        responses = await asyncio.gather(
            self.move(self.task.id, doing["id"]), self.move(self.completed.id, doing["id"]),
        )
        self.assertEqual(sorted(response.status_code for response in responses), [200, 409])

    async def test_move_rejects_bucket_from_another_project(self):
        foreign, _, _ = await self.get_buckets(self.destination)
        response = await self.move(self.task.id, foreign["id"])
        self.assertEqual(response.status_code, 400, response.text)
        self.assertEqual(response.json(), {"detail": "Bucket belongs to another project"})

    async def test_delete_reassigns_tasks_updates_bucket_roles_and_protects_last_bucket(self):
        default, doing, done = await self.get_buckets()
        self.assertEqual(await self.owner_json("DELETE", f"/buckets/{default['id']}"), {"ok": True})
        remaining = await self.get_buckets()
        self.assertEqual([bucket["id"] for bucket in remaining if bucket["is_default"]], [doing["id"]])
        response = await self.owner_json("GET", f"/tasks/{self.task.id}")
        self.assertEqual(response["bucket_id"], doing["id"])

        await self.owner_json("DELETE", f"/buckets/{done['id']}")
        async with self.sessions() as db:
            project = await db.get(Project, self.project.id)
            self.assertIsNone(project.kanban_done_bucket_id)
        response = await self.owner_json("GET", f"/tasks/{self.completed.id}")
        self.assertEqual(response["bucket_id"], doing["id"])
        self.assertEqual(response["kanban_position"], 2048)
        self.assertEqual(response["status"], "completed")

        response = await self.request(self.owner, "DELETE", f"/buckets/{doing['id']}")
        self.assertEqual(response.status_code, 409, response.text)

    async def test_permissions_for_project_reader_and_stranger(self):
        project_path = f"/projects/{self.project.id}/buckets"
        response = await self.request(self.reader, "GET", project_path)
        self.assertEqual(response.status_code, 200, response.text)
        bucket_id = response.json()[0]["id"]
        response = await self.request(self.stranger, "GET", project_path)
        self.assertEqual(response.status_code, 404, response.text)

        for user, status in ((self.reader, 403), (self.stranger, 404)):
            for method, path, body in (
                ("POST", project_path, {"title": "New"}),
                ("PATCH", f"/buckets/{bucket_id}", {"title": "Renamed"}),
                ("DELETE", f"/buckets/{bucket_id}", None),
                ("POST", f"/tasks/{self.task.id}/move", {"bucket_id": bucket_id, "position": 1}),
            ):
                with self.subTest(user=user.id, method=method, path=path):
                    response = await self.request(user, method, path, json=body)
                    self.assertEqual(response.status_code, status, response.text)
                    if status == 404 and path.startswith("/buckets/"):
                        self.assertEqual(response.json(), {"detail": "Bucket not found"})

    async def test_patch_project_resets_bucket_and_position(self):
        _, doing, _ = await self.get_buckets()
        default, _, _ = await self.get_buckets(self.destination)
        response = await self.move(self.task.id, doing["id"], 512)
        self.assertEqual(response.status_code, 200, response.text)

        for project, bucket_id, position in (
            (self.project, doing["id"], 512),
            (self.destination, default["id"], 1024),
            (self.blank_project, None, None),
        ):
            response = await self.owner_json("PATCH", f"/tasks/{self.task.id}", json={"project_id": project.id})
            self.assertEqual(response["project_id"], project.id)
            self.assertEqual((response["bucket_id"], response["kanban_position"]), (bucket_id, position))

    async def test_task_list_serializes_bucket_and_position(self):
        default, _, done = await self.get_buckets()
        response = await self.owner_json("GET", f"/tasks?project_id={self.project.id}")
        self.assertEqual(
            {task["id"]: (task["bucket_id"], task["kanban_position"]) for task in response},
            {self.task.id: (default["id"], 1024), self.completed.id: (done["id"], 1024)},
        )

    async def test_create_bucket_initializes_board_then_patch_updates_bucket(self):
        custom = await self.owner_json(
            "POST", f"/projects/{self.project.id}/buckets", json={"title": "Review", "limit": 4},
        )
        self.assertEqual((custom["position"], custom["limit"]), (4096, 4))
        bucket_path = f"/buckets/{custom['id']}"
        patched = await self.owner_json("PATCH", bucket_path, json={
            "title": "Verified", "position": 512, "limit": 0, "is_default": True, "is_done": True,
        })
        self.assertEqual(patched, {
            "id": custom["id"], "project_id": self.project.id, "title": "Verified",
            "position": 512, "limit": 0, "is_default": True, "is_done": True,
        })
        buckets = await self.get_buckets()
        self.assertEqual([bucket["title"] for bucket in buckets], ["Verified", "To Do", "Doing", "Done"])
        self.assertEqual([bucket["is_default"] for bucket in buckets], [True, False, False, False])
        self.assertEqual([bucket["is_done"] for bucket in buckets], [True, False, False, False])

        old_done = await self.owner_json("PATCH", f"/buckets/{buckets[-1]['id']}", json={"is_done": False})
        self.assertFalse(old_done["is_done"])
        self.assertTrue((await self.get_buckets())[0]["is_done"])
        self.assertFalse((await self.owner_json("PATCH", bucket_path, json={"is_done": False}))["is_done"])

    async def test_bucket_validates_title_limit_and_default_flag(self):
        project_path = f"/projects/{self.project.id}/buckets"
        for body in ({"title": ""}, {"title": "x" * 251}, {"title": "Valid", "limit": -1}):
            response = await self.request(self.owner, "POST", project_path, json=body)
            self.assertEqual(response.status_code, 422, response.text)

        default, _, _ = await self.get_buckets()
        for body in ({"title": None}, {"position": None}, {"limit": -1}, {"is_default": False}):
            response = await self.request(self.owner, "PATCH", f"/buckets/{default['id']}", json=body)
            self.assertEqual(response.status_code, 422, response.text)
