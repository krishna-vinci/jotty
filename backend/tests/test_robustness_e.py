"""Task relation regressions against disposable PostgreSQL schemas."""
import asyncio
import os
import unittest
import uuid

from fastapi import Depends, Header
import httpx
from sqlalchemy import event, func, select, text
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from backend.db import get_db
from backend.main import app
from backend.models import Base, Label, Project, ProjectUserShare, Task, TaskLabel, TaskRelation, User
from backend.services.auth_service import get_current_user


class RobustnessETests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        url = os.environ.get("DATABASE_URL", "").replace("postgresql://", "postgresql+asyncpg://", 1)
        if not url or make_url(url).database != "robe_test":
            self.skipTest("A dedicated robe_test PostgreSQL database is required")

        schema = "robe_" + uuid.uuid4().hex
        admin_engine = create_async_engine(url)
        self.addAsyncCleanup(admin_engine.dispose)
        async with admin_engine.begin() as conn:
            await conn.execute(text(f'CREATE SCHEMA "{schema}"'))

        async def drop_schema():
            async with admin_engine.begin() as conn:
                await conn.execute(text(f'DROP SCHEMA "{schema}" CASCADE'))

        self.addAsyncCleanup(drop_schema)
        self.engine = create_async_engine(url, connect_args={"server_settings": {"search_path": schema}})
        self.addAsyncCleanup(self.engine.dispose)
        async with self.engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)

        self.sessions = async_sessionmaker(self.engine, expire_on_commit=False)
        async with self.sessions.begin() as db:
            self.owner, self.reader, self.stranger = [
                User(username=name, email=f"{name}@example.test", password_hash="unused")
                for name in ("owner", "reader", "stranger")
            ]
            db.add_all([self.owner, self.reader, self.stranger])
            await db.flush()
            self.project = Project(name="Shared project", owner_id=self.owner.id)
            self.private = Project(name="Owner private", owner_id=self.owner.id)
            self.foreign = Project(name="Stranger private", owner_id=self.stranger.id)
            db.add_all([self.project, self.private, self.foreign])
            await db.flush()
            db.add(ProjectUserShare(project_id=self.project.id, user_id=self.reader.id, permission="read"))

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
        return (await self.request("POST", "/tasks", user=user, json={
            "content": content, "project_id": (project or self.project).id, **fields,
        }))["id"]

    async def relate(self, task_id, other_id, kind, **kwargs):
        return await self.request("POST", f"/tasks/{task_id}/relations", json={
            "other_task_id": other_id, "kind": kind,
        }, **kwargs)

    async def relations(self, task_id, **kwargs):
        return await self.request("GET", f"/tasks/{task_id}/relations", **kwargs)

    async def relation_rows(self):
        async with self.sessions() as db:
            return (await db.scalars(select(TaskRelation).order_by(TaskRelation.id))).all()

    async def test_subtask_directions_order_and_task_responses(self):
        parent = await self.create_task("Parent")
        older = await self.create_task("Older task", status="completed", due_date="2027-01-04T12:00:00Z")
        newer = await self.create_task("Newer task")
        payload = await self.relate(parent, newer, "subtask")
        first = payload["subtasks"][0]
        self.assertEqual(payload, {
            "parent": None, "subtasks": [first], "blocks": [], "blocked_by": [], "related": [],
        })
        inverse = await self.relate(older, parent, "parent")
        self.assertEqual(inverse["parent"]["id"], parent)
        second_id = inverse["parent"]["relation_id"]
        self.assertEqual((await self.relations(newer))["parent"]["relation_id"], first["relation_id"])
        self.assertEqual((await self.relations(parent))["subtasks"], [first, {
            "relation_id": second_id, "id": older, "content": "Older task", "status": "completed",
            "project_id": self.project.id, "due_date": "2027-01-04T12:00:00",
        }])
        self.assertEqual(await self.relate(newer, parent, "parent", status=409), {"detail": "Relation already exists"})
        self.assertEqual(await self.relate(parent, older, "subtask", status=409), {"detail": "Relation already exists"})
        self.assertEqual(
            [(r.id, r.task_id, r.other_task_id, r.kind, r.created_by) for r in await self.relation_rows()],
            [(first["relation_id"], parent, newer, "subtask", self.owner.id),
             (second_id, parent, older, "subtask", self.owner.id)],
        )

        by_id = {task["id"]: task for task in await self.request("GET", "/tasks")}
        for task_id, expected in ((parent, (None, 2, 1, 0)), (older, (parent, 0, 0, 0)),
                                  (newer, (parent, 0, 0, 0))):
            detail = await self.request("GET", f"/tasks/{task_id}")
            self.assertEqual(by_id[task_id], detail)
            self.assertEqual(
                tuple(detail[key] for key in ("parent_id", "subtask_count", "subtask_done_count", "blocked_by_count")),
                expected,
            )

    async def test_graph_conflicts_and_symmetric_duplicates(self):
        a, b, c = [await self.create_task(content) for content in ("A", "B", "C")]
        await self.relate(a, b, "subtask")
        await self.relate(b, c, "subtask")
        self.assertEqual(await self.relate(a, c, "subtask", status=409), {"detail": "Task already has a parent"})
        self.assertEqual(await self.relate(a, c, "parent", status=409), {"detail": "Relation would create a cycle"})
        await self.relate(a, b, "blocks")
        await self.relate(c, b, "blocked_by")
        self.assertEqual(await self.relate(c, a, "blocks", status=409), {"detail": "Relation would create a cycle"})
        await self.relate(a, a, "related", status=400)
        await self.relate(c, a, "related")
        self.assertEqual(await self.relate(a, c, "related", status=409), {"detail": "Relation already exists"})
        [row] = [row for row in await self.relation_rows() if row.kind == "related"]
        self.assertEqual((row.task_id, row.other_task_id), (a, c))
        self.assertEqual((await self.relations(a))["related"][0]["relation_id"], row.id)
        self.assertEqual((await self.relations(c))["related"][0]["relation_id"], row.id)

    async def test_permission_checks_and_visibility_in_task_queries(self):
        shared = await self.create_task("Visibility shared")
        visible = await self.create_task("Visibility other shared")
        private_parent = await self.create_task("Visibility private parent", project=self.private)
        private_child = await self.create_task("Visibility private child", project=self.private, status="completed")
        foreign = await self.create_task("Foreign", project=self.foreign, user=self.stranger)
        await self.relate(shared, visible, "related", user=self.reader, status=403)
        await self.relate(shared, foreign, "related", status=404)
        await self.relate(shared, 2**40, "related", status=404)
        await self.relations(private_parent, user=self.reader, status=404)

        await self.relate(shared, private_parent, "parent")
        await self.relate(shared, private_child, "subtask")
        await self.relate(shared, private_parent, "blocked_by")
        payload = await self.relate(shared, visible, "related")
        shown = await self.relations(shared, user=self.reader)
        self.assertEqual(shown, {
            "parent": None, "subtasks": [], "blocks": [], "blocked_by": [], "related": payload["related"],
        })
        await self.request(
            "DELETE", f"/tasks/{shared}/relations/{payload['related'][0]['relation_id']}",
            user=self.reader, status=403,
        )
        reader_task = (await self.request("POST", "/tasks", user=self.reader, json={"content": "Reader Inbox"}))["id"]
        self.assertEqual((await self.relate(reader_task, visible, "related", user=self.reader))["related"][0]["id"], visible)

        for user, expected in ((self.owner, (private_parent, 1, 1, 1)), (self.reader, (None, 0, 0, 0))):
            saved = await self.request("POST", "/filters", user=user, json={
                "title": "Visibility", "filters": {"search": "Visibility"},
            })
            detail = await self.request("GET", f"/tasks/{shared}", user=user)
            search = await self.request("GET", "/search", user=user, params={"q": "Visibility"})
            filtered = await self.request("GET", f"/filters/{saved['id']}/tasks", user=user)
            for tasks in ([detail], search["tasks"], filtered):
                [task] = [task for task in tasks if task["id"] == shared]
                self.assertEqual(
                    tuple(task[key] for key in ("parent_id", "subtask_count", "subtask_done_count", "blocked_by_count")),
                    expected,
                )

    async def test_soft_delete_and_restore_keep_relations(self):
        parent = await self.create_task("Parent")
        child = await self.create_task("Child", status="completed")
        relation_id = (await self.relate(parent, child, "subtask"))["subtasks"][0]["relation_id"]
        await self.request("DELETE", f"/tasks/{child}")
        await self.relations(child, status=404)
        self.assertEqual((await self.relations(parent))["subtasks"], [])
        parent_task = await self.request("GET", f"/tasks/{parent}")
        self.assertEqual((parent_task["subtask_count"], parent_task["subtask_done_count"]), (0, 0))
        self.assertEqual([row.id for row in await self.relation_rows()], [relation_id])
        restored = await self.request("POST", f"/tasks/{child}/restore")
        self.assertEqual(restored["parent_id"], parent)
        self.assertEqual((await self.relations(parent))["subtasks"][0]["relation_id"], relation_id)
        parent_task = await self.request("GET", f"/tasks/{parent}")
        self.assertEqual((parent_task["subtask_count"], parent_task["subtask_done_count"]), (1, 1))

    async def test_removal_from_inverse_endpoint_records_events_on_both_tasks(self):
        parent, child, unrelated = [await self.create_task(content) for content in ("Parent", "Child", "Other")]
        result = await self.relate(child, parent, "parent")
        relation_id = result["parent"]["relation_id"]
        await self.request("DELETE", f"/tasks/{unrelated}/relations/{relation_id}", status=404)
        result = await self.request("DELETE", f"/tasks/{child}/relations/{relation_id}")
        self.assertIsNone(result["parent"])
        self.assertEqual((await self.relations(parent))["subtasks"], [])
        self.assertEqual(await self.relation_rows(), [])
        await self.request("DELETE", f"/tasks/{parent}/relations/{relation_id}", status=404)
        for task_id, other_id, kind in ((parent, child, "subtask"), (child, parent, "parent")):
            events = await self.request("GET", f"/tasks/{task_id}/events")
            self.assertEqual([e["kind"] for e in events], ["relation_removed", "relation_added", "created"])
            for e in events[:2]:
                self.assertEqual(e["changes"], {"kind": kind, "other_task_id": other_id})
                self.assertEqual(e["actor"]["id"], self.owner.id)

    async def test_create_with_parent_is_atomic_and_requires_parent_write(self):
        parent = await self.create_task("Parent")
        child = await self.request("POST", "/tasks", json={
            "content": "Child with parent", "parent_id": parent,
        })
        self.assertEqual(child["parent_id"], parent)
        self.assertEqual((await self.relations(parent))["subtasks"][0]["id"], child["id"])
        self.assertEqual(
            [e["kind"] for e in await self.request("GET", f"/tasks/{child['id']}/events")],
            ["relation_added", "created"],
        )
        for user, parent_id, status in ((self.reader, parent, 403), (self.stranger, parent, 404),
                                        (self.owner, 2**40, 404)):
            await self.request("POST", "/tasks", user=user, status=status, json={
                "content": "Rejected child", "parent_id": parent_id,
            })
        async with self.sessions() as db:
            self.assertEqual(await db.scalar(select(func.count()).select_from(Task)), 2)
        self.assertEqual(len(await self.relation_rows()), 1)

    async def test_blocked_by_count_ignores_completed_blockers(self):
        task, active, done = [
            await self.create_task(content, status=status)
            for content, status in (("Blocked", "pending"), ("Active", "pending"), ("Done", "completed"))
        ]
        await self.relate(active, task, "blocks")
        result = await self.relate(task, done, "blocked_by")
        self.assertEqual([item["id"] for item in result["blocked_by"]], [active, done])
        self.assertEqual((await self.relations(done))["blocks"][0]["id"], task)
        self.assertEqual((await self.request("GET", f"/tasks/{task}"))["blocked_by_count"], 1)
        await self.request("PATCH", f"/tasks/{active}", json={"status": "completed"})
        self.assertEqual((await self.request("GET", f"/tasks/{task}"))["blocked_by_count"], 0)

    async def test_project_delete_preserves_relations_until_permanent_task_delete(self):
        parent = await self.create_task("Parent")
        child = await self.create_task("Child")
        relation_id = (await self.relate(parent, child, "subtask"))["subtasks"][0]["relation_id"]
        project_path = f"/projects/{self.project.id}"
        await self.request("PATCH", project_path, json={"archived": True})
        self.assertEqual(await self.request("DELETE", project_path), {"ok": True, "trashed_tasks": 2})
        self.assertEqual([row.id for row in await self.relation_rows()], [relation_id])
        await self.relations(parent, status=404)
        await self.relations(child, status=404)
        await self.request("POST", f"/tasks/{parent}/restore")
        self.assertEqual((await self.relations(parent))["subtasks"], [])
        await self.request("POST", f"/tasks/{child}/restore")
        self.assertEqual((await self.relations(parent))["subtasks"][0]["relation_id"], relation_id)
        self.assertEqual((await self.relations(child))["parent"]["relation_id"], relation_id)

        await self.request("DELETE", f"/tasks/{child}")
        await self.request("DELETE", f"/trash/{child}")
        self.assertEqual(await self.relation_rows(), [])
        self.assertEqual((await self.relations(parent))["subtasks"], [])

    async def test_concurrent_edges_on_disjoint_tasks_cannot_close_a_cycle(self):
        a, b, c, d = [await self.create_task(content) for content in ("A", "B", "C", "D")]
        await self.relate(a, b, "blocks")
        await self.relate(c, d, "blocks")
        results = await asyncio.gather(*(
            self.client.post(f"/v1/tasks/{task_id}/relations", headers={"X-Test-User": str(self.owner.id)},
                             json={"other_task_id": other, "kind": "blocks"})
            for task_id, other in ((b, c), (d, a))
        ))
        self.assertEqual(sorted(response.status_code for response in results), [200, 409])
        conflict = next(response for response in results if response.status_code == 409)
        self.assertEqual(conflict.json(), {"detail": "Relation would create a cycle"})

    async def test_task_list_batches_relation_counts_for_50_tasks(self):
        async with self.sessions.begin() as db:
            tasks = [
                Task(content=f"Task {i}", owner_id=self.owner.id, project_id=self.project.id)
                for i in range(50)
            ]
            label = Label(title="List check", owner_id=self.owner.id)
            db.add_all([*tasks, label])
            await db.flush()
            task_ids = [task.id for task in tasks]
            db.add(TaskLabel(task_id=task_ids[0], label_id=label.id))
            db.add_all(
                TaskRelation(task_id=parent, other_task_id=child, kind="subtask", created_by=self.owner.id)
                for parent, child in zip(task_ids[:-1], task_ids[1:], strict=True)
            )

        statements = []

        def count_statement(conn, cursor, statement, parameters, context, executemany):
            statements.append(statement)

        event.listen(self.engine.sync_engine, "before_cursor_execute", count_statement)
        try:
            response = await self.request("GET", "/tasks")
        finally:
            event.remove(self.engine.sync_engine, "before_cursor_execute", count_statement)

        self.assertEqual(len(response), 50)
        tasks_by_id = {task["id"]: task for task in response}
        self.assertEqual(sum(task["subtask_count"] for task in response), 49)
        self.assertEqual(tasks_by_id[task_ids[-1]]["parent_id"], task_ids[-2])
        self.assertLessEqual(len(statements), 10)
        [relation_query] = [statement for statement in statements if "task_relations" in statement]
        self.assertIn("GROUP BY", relation_query)
