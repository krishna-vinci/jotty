"""HTTP-level authorization regressions using disposable PostgreSQL schemas.

Run only with DATABASE_URL pointing to an isolated database named permissions_test.
"""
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
from backend.models import (
    Base, Label, Project, ProjectTeamShare, ProjectUserShare, Task, TaskAssignee,
    TaskLabel, TaskReminder, Team, TeamMember, User,
)
from backend.services.auth_service import get_current_user


@unittest.skipUnless(os.environ.get("DATABASE_URL"), "isolated DATABASE_URL required")
class CollaborationPermissionsTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        url = os.environ["DATABASE_URL"].replace("postgresql://", "postgresql+asyncpg://", 1)
        if make_url(url).database != "permissions_test":
            raise RuntimeError("Refusing authorization tests outside the dedicated permissions_test database")
        self.schema = "permissions_" + uuid.uuid4().hex
        self.admin_engine = create_async_engine(url)
        async with self.admin_engine.begin() as conn:
            await conn.execute(text(f'CREATE SCHEMA "{self.schema}"'))
        self.engine = create_async_engine(url, connect_args={"server_settings": {"search_path": self.schema}})
        async with self.engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
        self.sessions = async_sessionmaker(self.engine, expire_on_commit=False)
        async with self.sessions() as db:
            self.users = [User(username=f"user{i}", email=f"u{i}@example.com", password_hash="unused") for i in range(5)]
            db.add_all(self.users)
            await db.flush()
            self.owner, self.reader, self.writer, self.admin, self.stranger = self.users
            self.project = Project(name="private", owner_id=self.owner.id)
            self.destination = Project(name="destination", owner_id=self.writer.id)
            self.team = Team(name="team", owner_id=self.owner.id)
            self.hidden_team = Team(name="hidden", owner_id=self.stranger.id)
            db.add_all([self.project, self.destination, self.team, self.hidden_team])
            await db.flush()
            self.member = TeamMember(team_id=self.team.id, user_id=self.reader.id)
            self.admin_member = TeamMember(team_id=self.team.id, user_id=self.admin.id, is_team_admin=True)
            self.task = Task(content="owner task", owner_id=self.owner.id, project_id=self.project.id)
            self.private_label = Label(title="private label", owner_id=self.owner.id)
            db.add_all([self.member, self.admin_member, self.task, self.private_label])
            await db.flush()
            db.add_all([
                ProjectUserShare(project_id=self.project.id, user_id=self.reader.id, permission="read"),
                ProjectUserShare(project_id=self.project.id, user_id=self.writer.id, permission="write"),
                ProjectUserShare(project_id=self.project.id, user_id=self.admin.id, permission="admin"),
                TaskAssignee(task_id=self.task.id, user_id=self.owner.id),
                TaskLabel(task_id=self.task.id, label_id=self.private_label.id),
            ])
            await db.commit()

        async def test_db():
            async with self.sessions() as db:
                yield db

        async def test_user(x_test_user: int = Header(), db=Depends(get_db)):
            return await db.get(User, x_test_user)

        app = FastAPI()
        app.include_router(router, prefix="/v1")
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

    async def test_outsider_cannot_self_enroll_or_alter_team(self):
        response = await self.request(self.stranger, "POST", f"/teams/{self.team.id}/members", json={"user_id": self.stranger.id, "is_team_admin": True})
        self.assertEqual(response.status_code, 404, response.text)
        for method, body in [("PATCH", {"is_team_admin": True}), ("DELETE", None)]:
            response = await self.request(self.stranger, method, f"/teams/{self.team.id}/members/{self.member.id}", **({"json": body} if body else {}))
            self.assertEqual(response.status_code, 404, response.text)

    async def test_team_visibility_and_member_administration(self):
        teams = await self.request(self.reader, "GET", "/teams")
        self.assertEqual([t["id"] for t in teams.json()], [self.team.id])
        response = await self.request(self.reader, "GET", f"/teams/{self.team.id}/members")
        self.assertEqual(response.status_code, 200, response.text)
        self.assertIn(self.member.id, [m["id"] for m in response.json()])
        response = await self.request(self.reader, "PATCH", f"/teams/{self.team.id}/members/{self.member.id}", json={"is_team_admin": True})
        self.assertEqual(response.status_code, 403, response.text)
        response = await self.request(self.admin, "PATCH", f"/teams/{self.team.id}/members/{self.member.id}", json={"is_team_admin": True})
        self.assertEqual(response.status_code, 200, response.text)
        response = await self.request(self.owner, "DELETE", f"/teams/{self.team.id}/members/{self.member.id}")
        self.assertEqual(response.status_code, 200, response.text)

    async def test_outsider_cannot_share_or_inspect_private_project(self):
        for method, suffix, body in [
            ("GET", "", None),
            ("POST", "/users", {"user_id": self.stranger.id, "permission": "admin"}),
            ("POST", "/teams", {"team_id": self.hidden_team.id, "permission": "admin"}),
        ]:
            response = await self.request(self.stranger, method, f"/projects/{self.project.id}/shares{suffix}", **({"json": body} if body else {}))
            self.assertEqual(response.status_code, 404, response.text)

    async def test_only_project_admin_controls_shares(self):
        for user in [self.reader, self.writer]:
            response = await self.request(user, "POST", f"/projects/{self.project.id}/shares/users", json={"user_id": self.stranger.id, "permission": "admin"})
            self.assertEqual(response.status_code, 403, response.text)
        response = await self.request(self.admin, "POST", f"/projects/{self.project.id}/shares/users", json={"user_id": self.stranger.id, "permission": "read"})
        self.assertEqual(response.status_code, 200, response.text)
        response = await self.request(self.owner, "POST", f"/projects/{self.project.id}/shares/teams", json={"team_id": self.hidden_team.id, "permission": "read"})
        self.assertEqual(response.status_code, 404, response.text)

    async def test_assignee_mutations_require_task_write_access(self):
        for user, status in [(self.stranger, 404), (self.reader, 403)]:
            response = await self.request(user, "POST", f"/tasks/{self.task.id}/assignees", json={"user_id": self.writer.id})
            self.assertEqual(response.status_code, status, response.text)
            response = await self.request(user, "DELETE", f"/tasks/{self.task.id}/assignees/{self.owner.id}")
            self.assertEqual(response.status_code, status, response.text)
        response = await self.request(self.writer, "POST", f"/tasks/{self.task.id}/assignees", json={"user_id": self.writer.id})
        self.assertEqual(response.status_code, 200, response.text)

    async def test_shared_project_read_write_and_private_labels(self):
        projects = await self.request(self.reader, "GET", "/projects")
        self.assertIn(self.project.id, [p["id"] for p in projects.json()])
        response = await self.request(self.reader, "GET", f"/projects/{self.project.id}")
        self.assertEqual(response.status_code, 200, response.text)
        tasks = await self.request(self.reader, "GET", f"/tasks?project_id={self.project.id}")
        self.assertEqual([t["id"] for t in tasks.json()], [self.task.id])
        self.assertEqual(tasks.json()[0]["labels"], [])
        response = await self.request(self.reader, "GET", f"/tasks/{self.task.id}")
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["labels"], [])
        response = await self.request(self.reader, "PATCH", f"/tasks/{self.task.id}", json={"content": "forbidden"})
        self.assertEqual(response.status_code, 403, response.text)
        response = await self.request(self.writer, "PATCH", f"/tasks/{self.task.id}", json={"content": "changed"})
        self.assertEqual(response.status_code, 200, response.text)
        response = await self.request(self.writer, "POST", "/tasks", json={"content": "shared child", "project_id": self.project.id})
        self.assertEqual(response.status_code, 200, response.text)
        response = await self.request(self.stranger, "GET", f"/tasks/{self.task.id}")
        self.assertEqual(response.status_code, 404, response.text)

    async def test_writer_cannot_extract_another_users_task(self):
        for project_id in [self.destination.id, None]:
            response = await self.request(self.writer, "PATCH", f"/tasks/{self.task.id}", json={"project_id": project_id})
            self.assertEqual(response.status_code, 403, response.text)
        response = await self.request(self.admin, "PATCH", f"/tasks/{self.task.id}", json={"project_id": None})
        self.assertEqual(response.status_code, 200, response.text)

    async def test_team_share_applies_to_owner_and_members_with_max_permission(self):
        async with self.sessions() as db:
            db.add(ProjectTeamShare(project_id=self.project.id, team_id=self.hidden_team.id, permission="write"))
            db.add(TeamMember(team_id=self.hidden_team.id, user_id=self.reader.id))
            await db.commit()
        for user in [self.stranger, self.reader]:
            response = await self.request(user, "GET", f"/projects/{self.project.id}")
            self.assertEqual(response.status_code, 200, response.text)
            response = await self.request(user, "PATCH", f"/tasks/{self.task.id}", json={"status": "completed"})
            self.assertEqual(response.status_code, 200, response.text)

    async def test_reminders_subscriptions_and_label_privacy_follow_shared_access(self):
        response = await self.request(self.writer, "POST", f"/tasks/{self.task.id}/reminders", json={"reminder": "2027-01-01T10:00:00"})
        self.assertEqual(response.status_code, 200, response.text)
        reminder_id = response.json()["id"]
        response = await self.request(self.reader, "GET", f"/tasks/{self.task.id}/reminders")
        self.assertEqual(response.status_code, 200, response.text)
        response = await self.request(self.reader, "DELETE", f"/reminders/{reminder_id}")
        self.assertEqual(response.status_code, 403, response.text)
        response = await self.request(self.writer, "PUT", f"/reminders/{reminder_id}", json={"reminder": "2027-01-02T10:00:00"})
        self.assertEqual(response.status_code, 200, response.text)
        response = await self.request(self.reader, "POST", f"/tasks/{self.task.id}/subscription")
        self.assertEqual(response.status_code, 200, response.text)
        response = await self.request(self.writer, "DELETE", f"/tasks/{self.task.id}/labels/{self.private_label.id}")
        self.assertEqual(response.status_code, 404, response.text)
        response = await self.request(self.owner, "GET", f"/tasks/{self.task.id}")
        self.assertEqual(len(response.json()["labels"]), 1)
        response = await self.request(self.writer, "DELETE", f"/reminders/{reminder_id}")
        self.assertEqual(response.status_code, 200, response.text)

    async def test_write_delete_and_readonly_project_metadata(self):
        response = await self.request(self.reader, "PATCH", f"/projects/{self.project.id}", json={"description": "no"})
        self.assertEqual(response.status_code, 403, response.text)
        response = await self.request(self.writer, "PATCH", f"/projects/{self.project.id}", json={"description": "yes"})
        self.assertEqual(response.status_code, 200, response.text)
        response = await self.request(self.reader, "DELETE", f"/tasks/{self.task.id}")
        self.assertEqual(response.status_code, 403, response.text)
        response = await self.request(self.writer, "DELETE", f"/tasks/{self.task.id}")
        self.assertEqual(response.status_code, 200, response.text)

    async def test_revoking_team_membership_removes_shared_access(self):
        async with self.sessions() as db:
            db.add(ProjectTeamShare(project_id=self.project.id, team_id=self.hidden_team.id, permission="write"))
            membership = TeamMember(team_id=self.hidden_team.id, user_id=self.reader.id)
            db.add(membership)
            await db.commit()
            membership_id = membership.id
        response = await self.request(self.reader, "PATCH", f"/tasks/{self.task.id}", json={"content": "team edit"})
        self.assertEqual(response.status_code, 200, response.text)
        response = await self.request(self.stranger, "DELETE", f"/teams/{self.hidden_team.id}/members/{membership_id}")
        self.assertEqual(response.status_code, 200, response.text)
        # The independent direct read share remains, but the revoked write does not.
        response = await self.request(self.reader, "GET", f"/tasks/{self.task.id}")
        self.assertEqual(response.status_code, 200, response.text)
        response = await self.request(self.reader, "PATCH", f"/tasks/{self.task.id}", json={"content": "no longer allowed"})
        self.assertEqual(response.status_code, 403, response.text)

    async def test_assignment_does_not_grant_task_access(self):
        response = await self.request(self.owner, "POST", f"/tasks/{self.task.id}/assignees", json={"user_id": self.stranger.id})
        self.assertEqual(response.status_code, 200, response.text)
        response = await self.request(self.stranger, "GET", f"/tasks/{self.task.id}")
        self.assertEqual(response.status_code, 404, response.text)
        response = await self.request(self.stranger, "GET", "/tasks")
        self.assertEqual(response.json(), [])

    async def test_personal_labels_stay_private_in_shared_tasks(self):
        response = await self.request(self.writer, "POST", "/labels", json={"title": "writer secret"})
        self.assertEqual(response.status_code, 200, response.text)
        label_id = response.json()["id"]
        response = await self.request(self.writer, "POST", f"/tasks/{self.task.id}/labels?label_id={label_id}")
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual([label["id"] for label in response.json()["labels"]], [label_id])
        response = await self.request(self.owner, "GET", f"/tasks/{self.task.id}")
        self.assertEqual([label["id"] for label in response.json()["labels"]], [self.private_label.id])
        response = await self.request(self.owner, "DELETE", f"/tasks/{self.task.id}/labels/{label_id}")
        self.assertEqual(response.status_code, 404, response.text)
        response = await self.request(self.writer, "DELETE", f"/tasks/{self.task.id}/labels/{label_id}")
        self.assertEqual(response.status_code, 200, response.text)

    async def test_task_owner_can_move_own_task_and_same_project_update_is_safe(self):
        response = await self.request(self.writer, "PATCH", f"/tasks/{self.task.id}", json={"project_id": self.project.id, "content": "same project"})
        self.assertEqual(response.status_code, 200, response.text)
        response = await self.request(self.writer, "POST", "/tasks", json={"content": "owned by writer", "project_id": self.project.id})
        self.assertEqual(response.status_code, 200, response.text)
        task_id = response.json()["id"]
        # A task's own author retains control even if its project share is downgraded.
        response = await self.request(self.owner, "POST", f"/projects/{self.project.id}/shares/users", json={"user_id": self.writer.id, "permission": "read"})
        self.assertEqual(response.status_code, 200, response.text)
        response = await self.request(self.writer, "PATCH", f"/tasks/{task_id}", json={"project_id": self.destination.id})
        self.assertEqual(response.status_code, 200, response.text)
        response = await self.request(self.owner, "GET", f"/tasks/{task_id}")
        self.assertEqual(response.status_code, 404, response.text)
