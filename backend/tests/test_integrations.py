"""Integration API contract tests against a dedicated disposable PostgreSQL DB.

Run in the backend image with DATABASE_URL ending in /integrations_test.
No application lifespan, external AI, or notification worker is started.
"""

from datetime import datetime, timedelta
import hashlib
import importlib
import os
import unittest
from unittest.mock import AsyncMock, patch

import httpx
from alembic.migration import MigrationContext
from alembic.operations import Operations
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.engine import make_url

from backend.db import get_db
from backend.external_api import external_app
from backend.main import app
from backend.models import Base, IntegrationToken, Project, Task, TaskReminder, User, UserBackupSnapshot
from backend.schemas import DraftResponse
from backend.services.auth_service import create_jwt


class IntegrationAPITest(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        database_url = os.environ.get("DATABASE_URL", "")
        if make_url(database_url).database != "integrations_test":
            self.skipTest("A dedicated /integrations_test PostgreSQL database is required")
        self.engine = create_async_engine(database_url)
        self.sessions = async_sessionmaker(self.engine, expire_on_commit=False)
        async with self.engine.begin() as connection:
            await connection.run_sync(Base.metadata.drop_all)
            await connection.run_sync(Base.metadata.create_all)
        async with self.sessions() as db:
            self.owner = User(username="owner", email="owner@example.test", password_hash="unused")
            self.other = User(username="other", email="other@example.test", password_hash="unused")
            db.add_all([self.owner, self.other])
            await db.flush()
            self.project = Project(name="Owner project", owner_id=self.owner.id)
            self.foreign_project = Project(name="Other project", owner_id=self.other.id)
            db.add_all([self.project, self.foreign_project])
            await db.flush()
            self.task = Task(content="Owner task", project_id=self.project.id, owner_id=self.owner.id)
            self.foreign_task = Task(content="Other task", project_id=self.foreign_project.id, owner_id=self.other.id)
            db.add_all([self.task, self.foreign_task])
            await db.commit()

        async def database():
            async with self.sessions() as db:
                yield db

        app.dependency_overrides[get_db] = database
        external_app.dependency_overrides[get_db] = database
        self.client = httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test")
        self.jwt = create_jwt(self.owner.id, self.owner.username)
        self.other_jwt = create_jwt(self.other.id, self.other.username)

    async def asyncTearDown(self):
        if hasattr(self, "client"):
            await self.client.aclose()
            app.dependency_overrides.pop(get_db, None)
            external_app.dependency_overrides.pop(get_db, None)
            await self.engine.dispose()

    def bearer(self, token):
        return {"Authorization": f"Bearer {token}"}

    async def create_token(self, jwt=None, **payload):
        response = await self.client.post(
            "/v1/integrations/tokens", headers=self.bearer(jwt or self.jwt),
            json={"name": "My assistant", **payload},
        )
        self.assertEqual(response.status_code, 201, response.text)
        return response.json()

    async def settings(self, **values):
        response = await self.client.patch(
            "/v1/integrations/settings", headers=self.bearer(self.jwt), json=values,
        )
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    async def test_token_lifecycle_hash_storage_and_revocation(self):
        created = await self.create_token(name="  Assistant  ")
        self.assertEqual(created["name"], "Assistant")
        self.assertTrue(created["token"].startswith("jty_"))
        self.assertEqual(len(created["token"]), 47)
        self.assertEqual(created["prefix"], created["token"][:12])
        self.assertTrue(created["created_at"].endswith("Z"))
        async with self.sessions() as db:
            stored = await db.get(IntegrationToken, created["id"])
            self.assertEqual(stored.token_hash, hashlib.sha256(created["token"].encode()).hexdigest())
            self.assertNotIn(created["token"], str(stored.__dict__))
        listing = await self.client.get("/v1/integrations/tokens", headers=self.bearer(self.jwt))
        self.assertNotIn("token", listing.json()[0])
        self.assertNotIn("token_hash", listing.text)
        self.assertNotIn(created["token"], listing.text)
        self.assertEqual(listing.json()[0]["last_used_at"], None)
        await self.settings(is_enabled=True)
        status = await self.client.get("/api/external/status", headers=self.bearer(created["token"]))
        self.assertEqual(status.json(), {"status": "ok", "username": "owner", "write_enabled": False})
        listing = await self.client.get("/v1/integrations/tokens", headers=self.bearer(self.jwt))
        self.assertIsNotNone(listing.json()[0]["last_used_at"])
        for _ in range(2):
            revoked = await self.client.delete(f"/v1/integrations/tokens/{created['id']}", headers=self.bearer(self.jwt))
            self.assertEqual(revoked.status_code, 204)
        status = await self.client.get("/api/external/status", headers=self.bearer(created["token"]))
        self.assertEqual(status.status_code, 401)

    async def test_default_disabled_and_write_gate_every_mutation(self):
        response = await self.client.get("/v1/integrations/settings", headers=self.bearer(self.jwt))
        self.assertEqual(response.json(), {"is_enabled": False, "write_enabled": False})
        token = (await self.create_token())["token"]
        response = await self.client.get("/api/external/tasks", headers=self.bearer(token))
        self.assertEqual(response.status_code, 403)
        self.assertEqual(response.json()["detail"], "External API is disabled")
        await self.settings(is_enabled=True)
        for method, path, payload in [
            ("POST", "/tasks", {"content": "Forbidden"}),
            ("PATCH", f"/tasks/{self.task.id}", {"content": "Forbidden"}),
            ("DELETE", f"/tasks/{self.task.id}", None),
            ("POST", "/ingest/text", {"text": "Pay tomorrow"}),
            ("POST", "/export/backups", None),
        ]:
            response = await self.client.request(method, "/api/external" + path, headers=self.bearer(token), json=payload)
            self.assertEqual(response.status_code, 403, response.text)
            self.assertEqual(response.json()["detail"], "External API writes are disabled")
        async with self.sessions() as db:
            self.assertEqual((await db.get(Task, self.task.id)).content, "Owner task")
        await self.settings(is_enabled=False)
        response = await self.client.get("/api/external/status", headers=self.bearer(token))
        self.assertEqual(response.status_code, 403)

    async def test_authentication_boundaries_and_setup_route_exclusions(self):
        token = (await self.create_token())["token"]
        await self.settings(is_enabled=True, write_enabled=True)
        for path in ["/v1/tasks", "/v1/auth/me", "/v1/integrations/settings", "/v1/integrations/tokens"]:
            response = await self.client.get(path, headers=self.bearer(token))
            self.assertEqual(response.status_code, 401, path)
        response = await self.client.get("/api/external/status", headers=self.bearer(self.jwt))
        self.assertEqual(response.status_code, 401)
        for token_value in [None, "jty_invalid", "jty_" + "a" * 43]:
            response = await self.client.get("/api/external/tasks", headers=self.bearer(token_value) if token_value else {})
            self.assertEqual(response.status_code, 401)
        for path in ["/auth/login", "/auth/me", "/integrations/settings", "/integrations/tokens", "/notifications/telegram/link-token", "/notifications/telegram/webhook/register"]:
            response = await self.client.post("/api/external" + path, headers=self.bearer(token), json={})
            self.assertEqual(response.status_code, 404, path)
        partial = create_jwt(self.owner.id, self.owner.username, extra_claims={"totp_pending": True})
        response = await self.client.post("/v1/integrations/tokens", headers=self.bearer(partial), json={"name": "Forbidden"})
        self.assertEqual(response.status_code, 401)

    async def test_token_owner_isolation_and_foreign_revocation(self):
        owner_token = await self.create_token()
        other_token = await self.create_token(jwt=self.other_jwt)
        listing = await self.client.get("/v1/integrations/tokens", headers=self.bearer(self.jwt))
        self.assertEqual([entry["id"] for entry in listing.json()], [owner_token["id"]])
        response = await self.client.delete(f"/v1/integrations/tokens/{other_token['id']}", headers=self.bearer(self.jwt))
        self.assertEqual(response.status_code, 404)
        async with self.sessions() as db:
            self.assertIsNone((await db.get(IntegrationToken, other_token["id"])).revoked_at)

    async def test_expiry_and_account_status_checked_on_each_call(self):
        created = await self.create_token(expires_at=(datetime.utcnow() + timedelta(days=1)).isoformat() + "Z")
        await self.settings(is_enabled=True)
        headers = self.bearer(created["token"])
        self.assertEqual((await self.client.get("/api/external/status", headers=headers)).status_code, 200)
        async with self.sessions() as db:
            user = await db.get(User, self.owner.id)
            user.status = 1
            await db.commit()
        response = await self.client.get("/api/external/status", headers=headers)
        self.assertEqual(response.status_code, 403)
        self.assertEqual(response.json()["detail"], "Account is disabled")
        async with self.sessions() as db:
            user = await db.get(User, self.owner.id)
            user.status = 0
            token = await db.get(IntegrationToken, created["id"])
            token.expires_at = datetime.utcnow() - timedelta(seconds=1)
            await db.commit()
        self.assertEqual((await self.client.get("/api/external/status", headers=headers)).status_code, 401)

    async def test_scoped_reads_writes_and_query_label_format(self):
        token = (await self.create_token())["token"]
        await self.settings(is_enabled=True, write_enabled=True)
        headers = self.bearer(token)
        response = await self.client.get("/api/external/tasks", headers=headers)
        self.assertEqual([task["id"] for task in response.json()], [self.task.id])
        response = await self.client.get(f"/api/external/tasks/{self.foreign_task.id}", headers=headers)
        self.assertEqual(response.status_code, 404)
        response = await self.client.patch(f"/api/external/tasks/{self.foreign_task.id}", headers=headers, json={"content": "Forbidden"})
        self.assertEqual(response.status_code, 404)
        created = await self.client.post("/api/external/tasks", headers=headers, json={"content": "Via API", "project_id": self.project.id})
        self.assertEqual(created.status_code, 200, created.text)
        task_id = created.json()["id"]
        label = await self.client.post("/api/external/labels", headers=headers, json={"title": "API label"})
        response = await self.client.post(f"/api/external/tasks/{task_id}/labels", headers=headers, params={"label_id": label.json()["id"]})
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["labels"][0]["title"], "API label")
        response = await self.client.patch(f"/api/external/tasks/{task_id}", headers=headers, json={"status": "completed", "is_favorite": False, "priority": 0})
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["status"], "completed")
        self.assertEqual(response.json()["priority"], 0)
        response = await self.client.get("/api/external/export/json", headers=headers)
        self.assertEqual({task["id"] for task in response.json()["tasks"]}, {self.task.id, task_id})
        response = await self.client.delete(f"/api/external/tasks/{task_id}", headers=headers)
        self.assertEqual(response.status_code, 200, response.text)

    async def test_notification_secret_omitted_and_ingestion_no_live_ai(self):
        token = (await self.create_token())["token"]
        await self.settings(is_enabled=True, write_enabled=True)
        headers = self.bearer(token)
        with patch("backend.routers.notifications.build_telegram_webhook_url", return_value="https://example.test/webhooks/telegram/secret-value"):
            response = await self.client.get("/api/external/notifications/telegram", headers=headers)
            self.assertEqual(response.status_code, 200)
            self.assertNotIn("webhook_url", response.json())
            self.assertNotIn("secret-value", response.text)
            response = await self.client.patch("/api/external/notifications/telegram", headers=headers, json={"notifications_enabled": False, "reminder_notifications": True, "subscription_notifications": True, "daily_digest_enabled": False})
            self.assertEqual(response.status_code, 200, response.text)
            self.assertFalse(response.json()["notifications_enabled"])
            self.assertNotIn("webhook_url", response.json())
        with patch("backend.api.parse_brain_dump", new=AsyncMock(return_value={"tasks": []})) as parser:
            response = await self.client.post("/api/external/ingest/text", headers=headers, json={"text": "Draft only"})
            self.assertEqual(response.status_code, 200, response.text)
            parser.assert_awaited_once()

    async def test_token_input_validation_and_no_browser_setting_cross_account(self):
        for payload in [{"name": " "}, {"name": "x" * 101}, {"name": "Test", "expires_at": "2000-01-01T00:00:00Z"}, {"name": "Test", "token": "chosen-secret"}]:
            response = await self.client.post("/v1/integrations/tokens", headers=self.bearer(self.jwt), json=payload)
            self.assertEqual(response.status_code, 422)
        await self.settings(is_enabled=True, write_enabled=True)
        response = await self.client.get("/v1/integrations/settings", headers=self.bearer(self.other_jwt))
        self.assertEqual(response.json(), {"is_enabled": False, "write_enabled": False})

    async def test_external_upstream_errors_do_not_echo_secrets(self):
        token = (await self.create_token())["token"]
        await self.settings(is_enabled=True, write_enabled=True)
        with patch("backend.api.parse_brain_dump", new=AsyncMock(side_effect=RuntimeError("Bearer private-upstream-secret"))):
            response = await self.client.post("/api/external/ingest/text", headers=self.bearer(token), json={"text": "Draft"})
        self.assertEqual(response.status_code, 500)
        self.assertEqual(response.json()["detail"], "Jotty could not complete this request")
        self.assertNotIn("private-upstream-secret", response.text)

    async def test_timezone_aware_reminder_create_and_update(self):
        token = (await self.create_token())["token"]
        await self.settings(is_enabled=True, write_enabled=True)
        headers = self.bearer(token)
        response = await self.client.post(
            f"/api/external/tasks/{self.task.id}/reminders", headers=headers,
            json={"reminder": "2026-12-01T15:30:00+05:30"},
        )
        self.assertEqual(response.status_code, 200, response.text)
        reminder_id = response.json()["id"]
        self.assertEqual(response.json()["reminder"], "2026-12-01T10:00:00")
        response = await self.client.put(
            f"/api/external/reminders/{reminder_id}", headers=headers,
            json={"reminder": "2026-12-02T11:00:00Z"},
        )
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["reminder"], "2026-12-02T11:00:00")
        async with self.sessions() as db:
            reminder = await db.get(TaskReminder, reminder_id)
            self.assertEqual(reminder.reminder, datetime(2026, 12, 2, 11))
            self.assertIsNone(reminder.reminder.tzinfo)

    async def test_nonnullable_task_fields_reject_explicit_null(self):
        token = (await self.create_token())["token"]
        await self.settings(is_enabled=True, write_enabled=True)
        headers = self.bearer(token)
        for field in ["content", "status", "tags", "is_favorite", "repeat_mode"]:
            response = await self.client.patch(
                f"/api/external/tasks/{self.task.id}", headers=headers, json={field: None},
            )
            self.assertEqual(response.status_code, 422, response.text)
        async with self.sessions() as db:
            self.assertEqual((await db.get(Task, self.task.id)).content, "Owner task")

    async def test_project_required_fields_reject_null_and_nullable_resets_work(self):
        token = (await self.create_token())["token"]
        await self.settings(is_enabled=True, write_enabled=True)
        headers = self.bearer(token)
        for field in ["name", "is_favorite", "is_persistent"]:
            with self.subTest(field=field):
                response = await self.client.patch(
                    f"/api/external/projects/{self.project.id}", headers=headers, json={field: None},
                )
                self.assertEqual(response.status_code, 422, response.text)
        response = await self.client.patch(
            f"/api/external/projects/{self.project.id}", headers=headers,
            json={"description": "Description", "prompt": "Prompt", "is_favorite": True, "is_persistent": True},
        )
        self.assertEqual(response.status_code, 200, response.text)
        response = await self.client.patch(
            f"/api/external/projects/{self.project.id}", headers=headers,
            json={"description": None, "prompt": None, "is_favorite": False, "is_persistent": False},
        )
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["name"], "Owner project")
        self.assertIsNone(response.json()["description"])
        self.assertIsNone(response.json()["prompt"])
        self.assertFalse(response.json()["is_favorite"])
        self.assertFalse(response.json()["is_persistent"])
        response = await self.client.patch(f"/api/external/projects/{self.project.id}", headers=headers, json={})
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["name"], "Owner project")

    async def test_label_title_rejects_null_and_nullable_resets_work(self):
        token = (await self.create_token())["token"]
        await self.settings(is_enabled=True, write_enabled=True)
        headers = self.bearer(token)
        label = await self.client.post("/api/external/labels", headers=headers, json={"title": "Keep title", "description": "Description", "hex_color": "#123456"})
        self.assertEqual(label.status_code, 200, label.text)
        label_id = label.json()["id"]
        response = await self.client.patch(f"/api/external/labels/{label_id}", headers=headers, json={"title": None})
        self.assertEqual(response.status_code, 422, response.text)
        response = await self.client.patch(f"/api/external/labels/{label_id}", headers=headers, json={"description": None, "hex_color": None})
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["title"], "Keep title")
        self.assertIsNone(response.json()["description"])
        self.assertIsNone(response.json()["hex_color"])
        response = await self.client.patch(f"/api/external/labels/{label_id}", headers=headers, json={})
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["title"], "Keep title")

    async def test_team_member_admin_null_already_rejected_and_false_preserved(self):
        token = (await self.create_token())["token"]
        await self.settings(is_enabled=True, write_enabled=True)
        headers = self.bearer(token)
        team = await self.client.post("/api/external/teams", headers=headers, json={"name": "Null regression team"})
        self.assertEqual(team.status_code, 200, team.text)
        team_id = team.json()["id"]
        member = await self.client.post(f"/api/external/teams/{team_id}/members", headers=headers, json={"user_id": self.other.id})
        self.assertEqual(member.status_code, 200, member.text)
        path = f"/api/external/teams/{team_id}/members/{member.json()['id']}"
        for payload in [{"is_team_admin": None}, {}]:
            response = await self.client.patch(path, headers=headers, json=payload)
            self.assertEqual(response.status_code, 422, response.text)
        for value in [True, False]:
            response = await self.client.patch(path, headers=headers, json={"is_team_admin": value})
            self.assertEqual(response.status_code, 200, response.text)
            self.assertIs(response.json()["is_team_admin"], value)

    async def test_voice_reminder_uses_account_timezone_and_saves_with_task(self):
        async with self.sessions() as db:
            user = await db.get(User, self.owner.id)
            user.timezone = "Asia/Kolkata"
            await db.commit()

        token = (await self.create_token())["token"]
        await self.settings(is_enabled=True, write_enabled=True)
        headers = self.bearer(token)
        model_reply = (
            '{"tasks":[{"content":"Call dentist","reminder_times":'
            '["2026-12-02T15:00:00","2026-12-02T15:00:00+05:30","invalid","2026-12-02"]}]}'
        )
        with patch("backend.api.transcribe_audio", new=AsyncMock(return_value="Remind me at 3 pm")):
            with patch("backend.services.ai_service.draft_with_pi", new=AsyncMock(return_value=model_reply)) as pi:
                response = await self.client.post(
                    "/api/external/ingest/voice", headers=headers,
                    files={"file": ("note.webm", b"fake-audio", "audio/webm")},
                )
                self.assertIn("Asia/Kolkata", pi.await_args.args[0])

        self.assertEqual(response.status_code, 200, response.text)
        draft = response.json()["tasks"][0]
        self.assertIsNone(draft["due_at"])
        self.assertEqual(draft["reminder_times"], ["2026-12-02T09:30:00Z"])

        saved = await self.client.post(
            "/v1/tasks", headers=self.bearer(self.jwt),
            json={"content": draft["content"], "reminders": [
                {"reminder": value} for value in draft["reminder_times"]
            ]},
        )
        self.assertEqual(saved.status_code, 200, saved.text)
        task = saved.json()
        self.assertEqual([r["reminder"] for r in task["reminders"]], ["2026-12-02T09:30:00"])

        invalid = await self.client.post(
            "/v1/tasks", headers=self.bearer(self.jwt),
            json={"content": "Invalid reminder task", "reminders": [{"reminder": "invalid"}]},
        )
        self.assertEqual(invalid.status_code, 422, invalid.text)
        async with self.sessions() as db:
            self.assertIsNone(await db.scalar(select(Task.id).where(Task.content == "Invalid reminder task")))

    async def test_text_and_multipart_voice_return_drafts_without_saving(self):
        token = (await self.create_token())["token"]
        await self.settings(is_enabled=True, write_enabled=True)
        headers = self.bearer(token)
        drafts = [
            DraftResponse(tasks=[{"content": "Text draft", "project_name": "Inbox"}], summary="Parsed text"),
            DraftResponse(tasks=[{"content": "Voice draft"}], summary="Parsed voice"),
        ]
        with patch("backend.api.parse_brain_dump", new=AsyncMock(side_effect=drafts)) as parser:
            with patch("backend.api.transcribe_audio", new=AsyncMock(return_value="Buy milk")) as transcriber:
                response = await self.client.post("/api/external/ingest/text", headers=headers, json={"text": "Plan next week"})
                self.assertEqual(response.status_code, 200, response.text)
                self.assertEqual(response.json()["tasks"][0]["content"], "Text draft")
                response = await self.client.post(
                    "/api/external/ingest/voice", headers=headers,
                    files={"file": ("note.wav", b"fake-audio-for-mock", "audio/wav")},
                )
                self.assertEqual(response.status_code, 200, response.text)
                self.assertEqual(response.json()["tasks"][0]["content"], "Voice draft")
                self.assertIn("Buy milk", response.json()["summary"])
                transcriber.assert_awaited_once_with(b"fake-audio-for-mock", "note.wav")
                self.assertEqual([call.args for call in parser.await_args_list], [("Plan next week",), ("Buy milk",)])
                self.assertTrue(all(call.kwargs == {"timezone_name": "UTC"} for call in parser.await_args_list))
        async with self.sessions() as db:
            tasks = (await db.execute(select(Task))).scalars().all()
            self.assertEqual({task.content for task in tasks}, {"Owner task", "Other task"})

    async def test_exports_snapshots_prune_to_seven_and_are_owner_scoped(self):
        token = (await self.create_token())["token"]
        await self.settings(is_enabled=True, write_enabled=True)
        headers = self.bearer(token)
        foreign_snapshot = await self.client.post("/v1/export/backups", headers=self.bearer(self.other_jwt))
        self.assertEqual(foreign_snapshot.status_code, 201, foreign_snapshot.text)
        created = []
        for _ in range(9):
            response = await self.client.post("/api/external/export/backups", headers=headers)
            self.assertEqual(response.status_code, 201, response.text)
            created.append(response.json()["id"])
        response = await self.client.get("/api/external/export/backups", headers=headers)
        self.assertEqual(response.status_code, 200)
        self.assertEqual([snapshot["id"] for snapshot in response.json()], list(reversed(created[-7:])))
        async with self.sessions() as db:
            snapshots = (await db.execute(select(UserBackupSnapshot))).scalars().all()
            self.assertEqual(sum(snapshot.user_id == self.owner.id for snapshot in snapshots), 7)
            self.assertEqual(sum(snapshot.user_id == self.other.id for snapshot in snapshots), 1)
        for snapshot_id in [created[0], foreign_snapshot.json()["id"]]:
            response = await self.client.get(f"/api/external/export/backups/{snapshot_id}", headers=headers)
            self.assertEqual(response.status_code, 404)
        for path in ["/export/json", f"/export/backups/{created[-1]}"]:
            response = await self.client.get("/api/external" + path, headers=headers)
            self.assertEqual(response.status_code, 200, response.text)
            self.assertEqual([task["id"] for task in response.json()["tasks"]], [self.task.id])
            self.assertEqual([project["id"] for project in response.json()["projects"]], [self.project.id])
            self.assertIn("attachment;", response.headers["content-disposition"])

    async def test_disabled_and_partial_browser_sessions_cannot_manage_integrations(self):
        token = await self.create_token()
        partial = create_jwt(self.owner.id, self.owner.username, extra_claims={"totp_pending": True})
        for path in ["/v1/integrations/settings", "/v1/integrations/tokens", "/api/external/status"]:
            response = await self.client.get(path, headers=self.bearer(partial))
            self.assertEqual(response.status_code, 401)
        async with self.sessions() as db:
            user = await db.get(User, self.owner.id)
            user.status = 1
            await db.commit()
        for method, path, payload in [
            ("GET", "/v1/integrations/settings", None),
            ("PATCH", "/v1/integrations/settings", {"is_enabled": True}),
            ("GET", "/v1/integrations/tokens", None),
            ("POST", "/v1/integrations/tokens", {"name": "Forbidden"}),
            ("DELETE", f"/v1/integrations/tokens/{token['id']}", None),
        ]:
            response = await self.client.request(method, path, headers=self.bearer(self.jwt), json=payload)
            self.assertEqual(response.status_code, 403, response.text)

    async def test_migration_round_trip_preserves_existing_accounts_disabled(self):
        migration = importlib.import_module("backend.alembic.versions.7a8192b3c4d5_add_integration_api")

        def migrate(connection):
            with Operations.context(MigrationContext.configure(connection)):
                migration.downgrade()
                migration.upgrade()

        async with self.engine.begin() as connection:
            await connection.run_sync(migrate)
        async with self.sessions() as db:
            user = await db.get(User, self.owner.id)
            self.assertFalse(user.integration_api_enabled)
            self.assertFalse(user.integration_write_enabled)
        created = await self.create_token()
        self.assertTrue(created["token"].startswith("jty_"))


if __name__ == "__main__":
    unittest.main()
