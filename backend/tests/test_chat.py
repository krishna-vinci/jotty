"""Assistant chat against disposable PostgreSQL schemas and a scripted Pi transport."""
import asyncio
from collections import deque
from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock, patch
from uuid import uuid4
from zoneinfo import ZoneInfo

from fastapi import Depends, Header
import httpx
from sqlalchemy import delete, func, select, text, update
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from backend.config import settings
from backend.db import get_db
from backend.main import app
from backend.models import Base, ChatMessage, ChatProposal, Label, Project, ProjectUserShare, Task, User
from backend.services import chat_service, chat_tools, pi_draft
from backend.services.auth_service import get_current_user


FIXTURE = json.loads(Path(__file__).with_name("fixtures").joinpath("chat_pi_round.json").read_text())
CONVERSATIONS = "/chat/conversations"


def tool(name, args, call_id="call_1"):
    return {"type": "toolCall", "id": call_id, "name": name, "arguments": args}


def answer(*calls, message="", provider="fake"):
    content = [{"type": "text", "text": message}] if message else []
    assistant = {
        **FIXTURE, "content": content + list(calls), "provider": provider,
        "stopReason": "toolUse" if calls else "stop",
    }
    lines = [{"type": "text", "delta": message}] if message else []
    return lines + [{"type": "done", "provider": provider, "message": assistant}]


def proposal_call(*actions, project=None):
    return tool("propose_changes", {
        "summary": "Review the proposed changes",
        **({"new_project": {"name": project}} if project else {}),
        "actions": list(actions),
    })


def create(title, **fields):
    return {"kind": "create_task", "title": title, **fields}


def change(task_id, **fields):
    return {"kind": "update_task", "task_id": task_id, **fields}


def tool_output(payload, index=-1):
    return json.loads(payload["messages"][index]["content"][0]["text"])


class SlowPiStream(httpx.AsyncByteStream):
    def __init__(self):
        self.closed = asyncio.Event()
        self.waiting = asyncio.Event()

    async def __aiter__(self):
        yield b'{"type":"text","delta":"Partial answer. "}\n'
        self.waiting.set()
        await asyncio.Future()

    async def aclose(self):
        self.closed.set()


class ChatTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        url = os.environ.get("DATABASE_URL", "").replace("postgresql://", "postgresql+asyncpg://", 1)
        if not url or make_url(url).database != "chat_test":
            self.skipTest("A dedicated chat_test PostgreSQL database is required")
        schema = "chat_" + uuid4().hex
        admin = create_async_engine(url)
        self.addAsyncCleanup(admin.dispose)
        async with admin.begin() as conn:
            await conn.execute(text(f'CREATE SCHEMA "{schema}"'))

        async def drop_schema():
            async with admin.begin() as conn:
                await conn.execute(text(f'DROP SCHEMA "{schema}" CASCADE'))

        self.addAsyncCleanup(drop_schema)
        self.engine = create_async_engine(url, connect_args={"server_settings": {"search_path": schema}})
        self.addAsyncCleanup(self.engine.dispose)
        async with self.engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
        self.sessions = async_sessionmaker(self.engine, expire_on_commit=False)
        async with self.sessions.begin() as db:
            self.owner, self.reader, self.stranger = [
                User(username=name, email=f"{name}@example.test", password_hash="unused", timezone="Asia/Kolkata",
                     is_admin=name == "owner")
                for name in ("owner", "reader", "stranger")
            ]
            db.add_all([self.owner, self.reader, self.stranger])
            await db.flush()
            self.project = Project(name="Work", owner_id=self.owner.id)
            self.empty = Project(name="Empty project", owner_id=self.owner.id)
            self.private = Project(name="Private", owner_id=self.stranger.id)
            db.add_all([self.project, self.empty, self.private])
            await db.flush()
            self.share = ProjectUserShare(project_id=self.project.id, user_id=self.reader.id, permission="read")
            db.add(self.share)

        async def test_db():
            async with self.sessions() as db:
                yield db

        async def test_user(x_test_user: int = Header(), db=Depends(get_db)):
            return await db.get(User, x_test_user)

        self.enterContext(patch.dict(app.dependency_overrides, {get_db: test_db, get_current_user: test_user}))
        self.enterContext(patch.object(chat_service, "async_session", self.sessions))
        self.enterContext(patch.object(settings, "PI_DRAFT_URL", "http://pi.test"))
        self.calls = []
        self.responses = deque()
        self.models = {"model": "fake/fixture-model", "models": ["fake/fixture-model"], "context_window": 128_000}
        self.pi_unavailable = False
        fake_transport = httpx.MockTransport(self.fake_pi)
        self.enterContext(patch.object(pi_draft, "httpx", SimpleNamespace(
            AsyncClient=lambda **kwargs: httpx.AsyncClient(transport=fake_transport, **kwargs),
            Timeout=httpx.Timeout, HTTPError=httpx.HTTPError,
        )))
        self.client = httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test")
        self.addAsyncCleanup(self.client.aclose)
        self.conversation = (await self.request("POST", CONVERSATIONS))["id"]

    async def fake_pi(self, request):
        self.assertEqual(self.engine.pool.checkedout(), 0, "A database connection is held during the Pi request")
        if request.url.path == "/models":
            if self.pi_unavailable:
                raise httpx.ConnectError("Unavailable", request=request)
            return httpx.Response(200, json=self.models)
        self.assertEqual((request.method, request.url.path), ("POST", "/chat"))
        payload = json.loads(request.content)
        self.calls.append(payload)
        self.assertEqual(f'{payload["provider"]}/{payload["model"]}', self.models["model"])
        reply = self.responses.popleft()
        if callable(reply):
            reply = reply(payload)
        if isinstance(reply, httpx.AsyncByteStream):
            return httpx.Response(200, stream=reply)
        return httpx.Response(200, content="".join(json.dumps(line) + "\n" for line in reply))

    async def request(self, method, path, *, user=None, status=200, **kwargs):
        response = await self.client.request(method, "/v1" + path, headers={
            "X-Test-User": str((user or self.owner).id),
        }, **kwargs)
        self.assertEqual(response.status_code, status, response.text)
        return response.json()

    async def turn(self, *, user=None, conversation=None, message="Help with my tasks", turn_id=None,
                   project_id=None):
        response = await self.client.post(
            f"/v1{CONVERSATIONS}/{conversation or self.conversation}/messages",
            headers={"X-Test-User": str((user or self.owner).id)},
            json={"turn_id": str(turn_id or uuid4()), "text": message, "project_id": project_id},
        )
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.headers["cache-control"], "no-cache, no-transform")
        events = [json.loads(line[6:]) for line in response.text.splitlines() if line.startswith("data: ")]
        self.assertEqual(events[-1]["type"], "message")
        self.assertEqual(sum(event["type"] == "message" for event in events), 1)
        return events

    async def propose(self, *actions, project=None, **turn_args):
        self.responses.append(answer(proposal_call(*actions, project=project), message="Review these changes."))
        message = (await self.turn(**turn_args))[-1]["message"]
        self.assertEqual(message["status"], "done", message)
        self.assertIsNotNone(message["proposal"], message)
        return message["proposal"]

    async def apply(self, proposal, *keys, **kwargs):
        return await self.request("POST", f'/chat/proposals/{proposal["id"]}/apply',
                                  json={"selected": list(keys)}, **kwargs)

    async def task(self, title="Write report", **fields):
        return await self.request("POST", "/tasks", json={
            "project_id": self.project.id, "content": title, **fields,
        })

    async def set_share(self, permission):
        async with self.sessions.begin() as db:
            if permission is None:
                await db.execute(delete(ProjectUserShare).where(ProjectUserShare.id == self.share.id))
            else:
                await db.execute(update(ProjectUserShare).where(ProjectUserShare.id == self.share.id)
                                 .values(permission=permission))

    async def test_tool_round_trip_preserves_complete_sdk_message_and_citations(self):
        one, two = await self.task(), await self.task("Call dentist")
        self.responses.append([{"type": "text", "delta": "Checking. "},
                               {"type": "done", "provider": "fake", "message": FIXTURE}])
        async with self.sessions.begin() as db:
            db.add(Task(content="Secret", owner_id=self.stranger.id, project_id=self.private.id))
            await db.flush()
            hidden = await db.scalar(select(Task.id).where(Task.content == "Secret"))

        def second(payload):
            self.assertEqual(payload["messages"][-2], FIXTURE)
            result = payload["messages"][-1]
            self.assertEqual((result["role"], result["toolCallId"], result["toolName"]),
                             ("toolResult", "call_1", "find_tasks"))
            self.assertFalse(result["isError"])
            self.assertEqual(tool_output(payload), {"total": 0, "tasks": []})
            return answer(message=f'[Dentist](/tasks/{two["id"]}), [Report](/tasks/{one["id"]}), '
                                  f'[again](/tasks/{two["id"]}), [secret](/tasks/{hidden}).')

        self.responses.append(second)
        events = await self.turn(project_id=self.project.id)
        self.assertEqual([event["type"] for event in events], ["start", "text", "tool", "text", "message"])
        self.assertEqual(events[0]["assistant_message"]["status"], "running")
        final = events[-1]["message"]
        self.assertEqual([task["id"] for task in final["tasks"]], [two["id"], one["id"]])
        self.assertTrue(final["text"].startswith("Checking. \n\n[Dentist]"))
        self.assertEqual("".join(event["delta"] for event in events if event["type"] == "text"), final["text"])
        self.assertIn("Asia/Kolkata", self.calls[0]["system"])
        self.assertIn("Empty project", self.calls[0]["system"])
        self.assertNotIn('"name":"Private"', self.calls[0]["system"])
        self.assertIn('Current project: {"id":', self.calls[0]["system"])

    async def test_invalid_proposal_repaired_and_first_valid_ends_turn(self):
        self.responses.append(answer(proposal_call(create("Missing project", project_id=999_999))))
        second = proposal_call(create("Ignore this"))
        second["id"] = "call_2"
        self.responses.append(answer(proposal_call(create("New task")), second, message="Review this."))
        events = await self.turn()
        self.assertTrue(self.calls[1]["messages"][-1]["isError"])
        self.assertEqual(events[-1]["message"]["proposal"]["rows"][0]["title"], "New task")
        self.assertEqual(len(self.calls), 2)
        self.assertEqual(sum(event["type"] == "tool" for event in events), 2)

    async def test_eight_call_limit(self):
        for index in range(8):
            self.responses.append(answer(tool("find_tasks", {}, f"call_{index}")))
        final = (await self.turn())[-1]["message"]
        self.assertEqual(len(self.calls), 8)
        self.assertEqual(final["status"], "error")
        self.assertIn("eight-call", final["error"])

    async def test_local_day_bounds_and_order(self):
        old = await self.task("Old", due_date="2026-12-06T18:29:59Z")
        start = await self.task("Today starts", due_date="2026-12-06T18:30:00Z")
        end = await self.task("Today ends", due_date="2026-12-07T18:29:59Z")
        await self.task("Tomorrow", due_date="2026-12-07T18:30:00Z")
        now = datetime(2026, 12, 7, 12, tzinfo=ZoneInfo("Asia/Kolkata"))
        async with self.sessions() as db:
            today = await chat_tools.find_tasks(db, self.owner.id, chat_tools.FindTasks(due="today"), now)
            overdue = await chat_tools.find_tasks(db, self.owner.id, chat_tools.FindTasks(due="overdue"), now)
            ranged = await chat_tools.find_tasks(db, self.owner.id, chat_tools.FindTasks.model_validate(
                {"due": "range", "from": "2026-12-07", "to": "2026-12-07"},
            ), now)
        self.assertEqual(today, ranged)
        self.assertEqual([row["id"] for row in today["tasks"]], [start["id"], end["id"]])
        self.assertEqual(today["tasks"][0]["due"], "2026-12-07T00:00:00+05:30")
        self.assertEqual([row["id"] for row in overdue["tasks"]], [old["id"]])

    async def test_date_only_move_keeps_local_time_and_warns_for_unchanged_reminder(self):
        task = await self.task(due_date="2026-12-09T07:45:54.012345Z",
                               reminders=[{"reminder": "2026-12-08T20:30:00Z"}])
        proposal = await self.propose(change(task["id"], due="2026-12-11"))
        row, = proposal["rows"]
        self.assertEqual(row["warning"], "Its reminder still fires on Dec 9.")
        self.assertEqual(row["changes"], [{"field": "due_date", "before": "2026-12-09T07:45:54.012345Z",
                                         "after": "2026-12-11T07:45:54.012345Z"}])
        await self.apply(proposal, "a1")
        stored = await self.request("GET", f'/tasks/{task["id"]}')
        self.assertEqual(stored["due_date"], "2026-12-11T07:45:54.012345")
        self.assertEqual(stored["reminders"], task["reminders"])

    async def test_twenty_rows_after_expansion_and_duplicate_existing_task(self):
        task = await self.task()
        self.responses.extend([
            answer(proposal_call(create("A", subtasks=["A"] * 15), create("B", subtasks=["B"] * 4))),
            answer(proposal_call(change(task["id"], title="Changed"), {"kind": "delete_task", "task_id": task["id"]})),
            answer(proposal_call(change(task["id"], title="Changed"),
                                 create("Child", parent_task_id=task["id"], project_id=self.project.id))),
            answer(proposal_call(create("A", subtasks=["A"] * 15), create("B", subtasks=["B"] * 3))),
        ])
        final = (await self.turn())[-1]["message"]
        self.assertIn("20 task rows", tool_output(self.calls[1])["error"])
        self.assertIn("only one action", tool_output(self.calls[2])["error"])
        self.assertIn("only one action", tool_output(self.calls[3])["error"])
        self.assertEqual(len(final["proposal"]["rows"]), 20)

    async def test_several_subtasks_for_one_existing_parent_inherit_its_project(self):
        parent = await self.task("Launch")
        proposal = await self.propose(create("Draft post", parent_task_id=parent["id"]),
                                      create("Send emails", parent_task_id=parent["id"]))
        self.assertEqual([row["project_name"] for row in proposal["rows"]], ["Work", "Work"])
        await self.apply(proposal, "a1", "a2")
        relations = await self.request("GET", f'/tasks/{parent["id"]}/relations')
        self.assertEqual([task["content"] for task in relations["subtasks"]], ["Draft post", "Send emails"])

    async def test_next_turn_sees_the_earlier_proposal_and_its_outcome(self):
        task = await self.task(due_date="2026-12-09T03:30:00Z")
        self.responses.append(answer(proposal_call(change(task["id"], due="2026-12-11"))))
        proposal = (await self.turn())[-1]["message"]["proposal"]
        self.responses.append(answer(message="It is waiting for you."))
        await self.turn(message="Is it done?")
        self.assertIn('"status":"pending"', self.calls[-1]["system"])
        self.assertTrue(self.calls[-1]["messages"][1]["content"][0]["text"])
        await self.apply(proposal, "a1")
        self.responses.append(answer(proposal_call(change(task["id"], due="2026-12-09"))))
        await self.turn(message="Move that back")
        system = self.calls[-1]["system"]
        self.assertIn('"status":"applied"', system)
        self.assertIn('"before":"2026-12-09T03:30:00Z"', system)
        self.assertGreaterEqual(self.calls[-1]["max_tokens"], 8192)

    async def test_apply_new_project_parent_and_subtasks_with_events(self):
        proposal = await self.propose(create("Repaint kitchen", in_new_project=True, priority=3,
                                             subtasks=["Buy paint", "Prep walls"]), project="Home")
        self.assertEqual([row["key"] for row in proposal["rows"]], ["a1", "a1.1", "a1.2"])
        self.assertEqual(proposal["rows"][1]["parent_key"], "a1")
        result = (await self.apply(proposal, "a1.2", "a1", "a1.1"))["result"]
        project_id = result["project_id"]
        parent, first, second = result["tasks"]
        relations = await self.request("GET", f'/tasks/{parent["id"]}/relations')
        self.assertEqual([item["id"] for item in relations["subtasks"]], [first["id"], second["id"]])
        project = await self.request("GET", f"/projects/{project_id}")
        self.assertEqual(project["name"], "Home")
        events = await self.request("GET", f'/tasks/{first["id"]}/events')
        self.assertIn("created", [event["kind"] for event in events])

    async def test_partial_selection_does_not_create_unneeded_project(self):
        proposal = await self.propose(create("Plan", in_new_project=True, subtasks=["A"]),
                                      create("Inbox note"), project="Home")
        applied = await self.apply(proposal, "a2")
        self.assertIsNone(applied["result"]["project_id"])
        self.assertEqual([row["content"] for row in applied["result"]["tasks"]], ["Inbox note"])
        self.assertNotIn("Home", [project["name"] for project in await self.request("GET", "/projects")])

    async def test_child_without_parent_duplicate_and_unknown_keys_are_invalid(self):
        proposal = await self.propose(create("Parent", subtasks=["Child"]))
        for keys in (("a1.1",), ("a1", "a1"), ("nope",), ()):
            with self.subTest(keys=keys):
                await self.apply(proposal, *keys, status=422)
        response = await self.apply(proposal, "a1")
        self.assertEqual(len(response["result"]["tasks"]), 1)

    async def test_atomic_rollback_after_later_row_fails(self):
        label = await self.request("POST", "/labels", json={"title": "Will disappear"})
        proposal = await self.propose(create("First", in_new_project=True),
                                      create("Second", in_new_project=True, label_ids=[label["id"]]), project="New")
        await self.request("DELETE", f'/labels/{label["id"]}')
        conflict = await self.apply(proposal, "a1", "a2", status=409)
        self.assertIn("Second", conflict["detail"])
        self.assertEqual(conflict["proposal"]["status"], "needs_review")
        async with self.sessions() as db:
            self.assertEqual(await db.scalar(select(func.count()).select_from(Task)), 0)
            self.assertIsNone(await db.scalar(select(Project.id).where(Project.name == "New")))

    async def test_stale_microsecond_conflict_persists_review(self):
        task = await self.task()
        proposal = await self.propose(change(task["id"], priority=5))
        async with self.sessions.begin() as db:
            record = await db.get(Task, task["id"])
            record.updated_at += timedelta(microseconds=1)
        conflict = await self.apply(proposal, "a1", status=409)
        self.assertIn(task["content"], conflict["detail"])
        view = await self.request("GET", f"{CONVERSATIONS}/{self.conversation}")
        self.assertEqual(view["messages"][-1]["proposal"], conflict["proposal"])
        self.assertIsNone((await self.request("GET", f'/tasks/{task["id"]}'))["priority"])

    async def test_changed_reminder_conflict_even_when_task_version_matches(self):
        task = await self.task(due_date="2026-12-09T04:00:00Z",
                               reminders=[{"reminder": "2026-12-09T05:00:00Z"}])
        proposal = await self.propose(change(task["id"], due="2026-12-11"))
        await self.request("PUT", f'/reminders/{task["reminders"][0]["id"]}', json={
            "reminder": "2026-12-09T06:00:00Z",
        })
        conflict = await self.apply(proposal, "a1", status=409)
        self.assertEqual(conflict["proposal"]["status"], "needs_review")
        self.assertEqual((await self.request("GET", f'/tasks/{task["id"]}'))["due_date"], task["due_date"])

    async def test_idempotent_retry_different_keys_conflict_and_concurrent_apply_creates_once(self):
        proposal = await self.propose(create("First"), create("Second"))
        first, second = await asyncio.gather(self.apply(proposal, "a1"), self.apply(proposal, "a1"))
        self.assertEqual(first, second)
        self.assertEqual(await self.apply(proposal, "a1"), first)
        conflict = await self.apply(proposal, "a2", status=409)
        self.assertEqual(conflict["proposal"], first)
        async with self.sessions() as db:
            self.assertEqual(await db.scalar(select(func.count()).select_from(Task)), 1)

    async def test_dismiss_and_supersede(self):
        first = await self.propose(create("First"))
        second = await self.propose(create("Second"))
        self.responses.append(answer(message="Review the proposal to apply it."))
        await self.turn(message="yes")
        view = await self.request("GET", f"{CONVERSATIONS}/{self.conversation}")
        self.assertEqual(view["messages"][1]["proposal"]["status"], "superseded")
        self.assertEqual(view["messages"][3]["proposal"]["status"], "pending")
        self.assertEqual(await self.request("GET", "/tasks"), [])
        await self.apply(first, "a1", status=409)
        dismiss_path = f'/chat/proposals/{second["id"]}/dismiss'
        dismissed = await self.request("POST", dismiss_path)
        self.assertEqual(dismissed["status"], "dismissed")
        self.assertEqual(await self.request("POST", dismiss_path), dismissed)
        await self.apply(second, "a1", status=409)

    async def test_other_user_gets_404_and_delete_cascades(self):
        proposal = await self.propose(create("Private"))
        self.assertEqual(await self.request("GET", CONVERSATIONS, user=self.stranger), [])
        path = f"{CONVERSATIONS}/{self.conversation}"
        await self.request("GET", path, user=self.stranger, status=404)
        await self.request("DELETE", path, user=self.stranger, status=404)
        await self.request("POST", f"{path}/messages", user=self.stranger, status=404,
                           json={"turn_id": str(uuid4()), "text": "Peek"})
        await self.request("POST", f'/chat/proposals/{proposal["id"]}/dismiss', user=self.stranger, status=404)
        await self.apply(proposal, "a1", user=self.stranger, status=404)
        await self.request("DELETE", path)
        async with self.sessions() as db:
            self.assertEqual(await db.scalar(select(func.count()).select_from(ChatMessage)), 0)
            self.assertEqual(await db.scalar(select(func.count()).select_from(ChatProposal)), 0)

    async def test_revoked_share_redacts_proposal_and_citation_slots_and_blocks_apply(self):
        await self.set_share("write")
        shared = await self.task("Secret shared title")
        own = await self.request("POST", "/tasks", user=self.reader, json={"content": "Own"})
        conversation = (await self.request("POST", CONVERSATIONS, user=self.reader))["id"]
        call = proposal_call(change(shared["id"], priority=1))
        call["arguments"]["summary"] = f'Change {shared["content"]}'
        self.responses.append(answer(call, message=f'[Shared](/tasks/{shared["id"]}) then [Own](/tasks/{own["id"]}).'))
        message = (await self.turn(user=self.reader, conversation=conversation))[-1]["message"]
        self.assertEqual([item["id"] for item in message["tasks"]], [shared["id"], own["id"]])
        await self.set_share(None)
        conflict = await self.apply(message["proposal"], "a1", user=self.reader, status=409)
        self.assertNotIn("Secret shared title", json.dumps(conflict))
        row, = conflict["proposal"]["rows"]
        self.assertEqual(row, {"key": "a1", "parent_key": None, "kind": "update",
                               "task_id": None, "title": "Unavailable task", "project_name": None,
                               "in_new_project": False, "available": False, "changes": [], "warning": None})
        detail = await self.request("GET", f"{CONVERSATIONS}/{conversation}", user=self.reader)
        self.assertEqual(detail["messages"][-1]["tasks"], [
            {"id": None, "content": "Unavailable task"}, {"id": own["id"], "content": "Own"},
        ])
        self.responses.append(answer(message="The second one is yours."))
        await self.turn(user=self.reader, conversation=conversation)
        replay = self.calls[-1]["system"]
        self.assertNotIn("Secret shared title", replay)
        self.assertIn(f'[{{"id":null,"content":"Unavailable task"}},{{"id":{own["id"]},"content":"Own"}}]', replay)

    async def test_deleted_receipt_is_reauthorized_and_does_not_delete_children(self):
        await self.set_share("write")
        task = await self.task("Parent")
        child = await self.task("Child", parent_id=task["id"])
        conversation = (await self.request("POST", CONVERSATIONS, user=self.reader))["id"]
        proposal = await self.propose({"kind": "delete_task", "task_id": task["id"]},
                                      user=self.reader, conversation=conversation)
        result = (await self.apply(proposal, "a1", user=self.reader))["result"]
        self.assertEqual(result["tasks"], [{"key": "a1", "id": task["id"], "content": "Parent", "deleted": True}])
        await self.request("GET", f'/tasks/{task["id"]}', status=404)
        await self.request("GET", f'/tasks/{child["id"]}')
        await self.set_share(None)
        detail = await self.request("GET", f"{CONVERSATIONS}/{conversation}", user=self.reader)
        self.assertEqual(detail["messages"][-1]["proposal"]["result"]["tasks"], [])

    async def test_provider_change_cuts_history_and_switching_back_keeps_it_cut(self):
        self.responses.append(answer(message="First provider answer"))
        await self.turn(message="First provider question")
        self.models.update(model="other/fixture-model", models=["other/fixture-model"])
        self.responses.extend([answer(message="Second provider answer", provider="other"),
                               answer(message="Same provider answer", provider="other")])
        await self.turn(message="Second provider question")
        await self.turn(message="Same provider question")
        self.assertEqual(len(self.calls[1]["messages"]), 1)
        self.assertEqual(len(self.calls[2]["messages"]), 3)
        self.assertNotIn("First provider", json.dumps(self.calls[2]))
        self.models.update(model="fake/fixture-model", models=["fake/fixture-model"])
        self.responses.append(answer(message="Back"))
        await self.turn(message="Back to first")
        self.assertEqual(len(self.calls[-1]["messages"]), 1)

    async def test_turn_replay_conflicting_payload_and_abandoned_recovery(self):
        turn_id = uuid4()
        self.responses.append(answer(message="Finished"))
        events = await self.turn(turn_id=turn_id, project_id=self.project.id)
        replay = await self.turn(turn_id=turn_id, project_id=self.project.id)
        self.assertEqual(replay, events[-1:])
        self.assertEqual(len(self.calls), 1)
        path = f"{CONVERSATIONS}/{self.conversation}/messages"
        for value, project in (("Different", self.project.id), ("Help with my tasks", self.empty.id)):
            conflict = await self.request("POST", path, status=409,
                                         json={"turn_id": str(turn_id), "text": value, "project_id": project})
            self.assertEqual(conflict["turn_id"], str(turn_id))
        async with self.sessions.begin() as db:
            await db.execute(update(ChatMessage).where(ChatMessage.role == "assistant").values(
                status="running", created_at=datetime.now(timezone.utc) - timedelta(seconds=151),
            ))
        await self.request("GET", CONVERSATIONS)
        async with self.sessions() as db:
            self.assertEqual(await db.scalar(select(ChatMessage.status).where(ChatMessage.role == "assistant")), "error")
        detail = await self.request("GET", f"{CONVERSATIONS}/{self.conversation}")
        self.assertFalse(detail["running"])
        self.assertEqual(detail["messages"][-1]["status"], "error")
        self.assertEqual((await self.turn(turn_id=turn_id, project_id=self.project.id))[-1]["message"]["status"], "error")

    async def start_asgi_turn(self, turn_id):
        incoming = asyncio.Queue()
        incoming.put_nowait({"type": "http.request", "body": json.dumps({
            "turn_id": str(turn_id), "text": "Slow turn",
        }).encode()})
        sent = asyncio.Queue()

        async def send(event):
            sent.put_nowait(event)

        path = f"/v1{CONVERSATIONS}/{self.conversation}/messages"
        task = asyncio.create_task(app({
            "type": "http", "asgi": {"version": "3.0", "spec_version": "2.4"},
            "http_version": "1.1", "method": "POST", "scheme": "http", "path": path,
            "raw_path": path.encode(), "root_path": "", "query_string": b"",
            "headers": [(b"content-type", b"application/json"), (b"x-test-user", str(self.owner.id).encode())],
        }, incoming.get, send))

        async def cleanup():
            incoming.put_nowait({"type": "http.disconnect"})
            await asyncio.wait_for(task, 5)

        self.addAsyncCleanup(cleanup)
        return incoming, sent, task

    async def test_disconnect_cancels_pi_keeps_partial_text_and_blocks_overlapping_turn(self):
        turn_id = uuid4()
        slow = SlowPiStream()
        self.responses.append(slow)
        incoming, sent, task = await self.start_asgi_turn(turn_id)
        await asyncio.wait_for(slow.waiting.wait(), 5)
        conflict = await self.request("POST", f"{CONVERSATIONS}/{self.conversation}/messages",
                                      json={"turn_id": str(uuid4()), "text": "Another"}, status=409)
        self.assertEqual(conflict["turn_id"], str(turn_id))
        incoming.put_nowait({"type": "http.disconnect"})
        await asyncio.wait_for(task, 5)
        self.assertTrue(slow.closed.is_set())
        self.assertFalse(any(b'"type":"message"' in item.get("body", b"") for item in list(sent._queue)))
        view = await self.request("GET", f"{CONVERSATIONS}/{self.conversation}")
        self.assertFalse(view["running"])
        self.assertEqual(view["messages"][-1]["status"], "stopped")
        self.assertEqual(view["messages"][-1]["text"], "Partial answer. ")

    async def test_disconnect_during_proposal_write_rolls_back_and_persists_stopped(self):
        self.responses.append(answer(proposal_call(create("Never stored")), message="Drafting."))
        writing = asyncio.Event()
        original = chat_service.message_response

        async def pause_after_flush(db, message, user_id, proposal=None):
            if proposal is not None:
                writing.set()
                await asyncio.Future()
            return await original(db, message, user_id, proposal)

        with patch.object(chat_service, "message_response", pause_after_flush):
            incoming, _, task = await self.start_asgi_turn(uuid4())
            await asyncio.wait_for(writing.wait(), 5)
            incoming.put_nowait({"type": "http.disconnect"})
            await asyncio.wait_for(task, 5)
        view = await self.request("GET", f"{CONVERSATIONS}/{self.conversation}")
        self.assertEqual(view["messages"][-1]["status"], "stopped")
        self.assertEqual(view["messages"][-1]["text"], "Drafting.")
        self.assertIsNone(view["messages"][-1]["proposal"])
        async with self.sessions() as db:
            self.assertEqual(await db.scalar(select(func.count()).select_from(ChatProposal)), 0)

    async def test_pi_status_and_stream_errors(self):
        self.assertEqual(await self.request("GET", "/chat/status"),
                         {"state": "ready", "model": "fake/fixture-model", "is_admin": True})
        with patch.object(settings, "PI_DRAFT_URL", ""):
            self.assertEqual((await self.request("GET", "/chat/status"))["state"], "disabled")
            self.assertEqual((await self.turn())[-1]["message"]["status"], "error")
        self.models["model"] = None
        self.assertEqual((await self.request("GET", "/chat/status"))["state"], "no_model")
        self.assertEqual((await self.turn())[-1]["message"]["status"], "error")
        self.pi_unavailable = True
        self.assertEqual((await self.request("GET", "/chat/status", user=self.reader))["state"], "unavailable")
        self.assertEqual((await self.turn())[-1]["message"]["status"], "error")
        self.pi_unavailable = False
        self.models["model"] = "fake/fixture-model"
        self.responses.extend([[{"type": "error", "detail": "The selected Pi provider has hit a usage limit."}],
                               [{"type": "text", "delta": "Interrupted"}]])
        self.assertIn("usage limit", (await self.turn())[-1]["message"]["error"])
        final = (await self.turn())[-1]["message"]
        self.assertEqual((final["status"], final["text"]), ("error", "Interrupted"))

    async def test_read_only_share_cannot_propose_or_apply_writes(self):
        task = await self.task()
        conversation = (await self.request("POST", CONVERSATIONS, user=self.reader))["id"]
        action = change(task["id"], priority=4)
        self.responses.extend([answer(proposal_call(action)), answer(message="I cannot edit that task.")])
        result = (await self.turn(user=self.reader, conversation=conversation))[-1]["message"]
        self.assertIsNone(result["proposal"])
        self.assertIn("write permission", tool_output(self.calls[-1])["error"])
        await self.set_share("write")
        proposal = await self.propose(action, user=self.reader, conversation=conversation)
        await self.set_share("read")
        conflict = await self.apply(proposal, "a1", user=self.reader, status=409)
        self.assertTrue(conflict["proposal"]["rows"][0]["available"])
        self.assertIsNone((await self.request("GET", f'/tasks/{task["id"]}'))["priority"])

    async def test_transcription_returns_text_and_reuses_empty_file_validation(self):
        with patch("backend.api.transcribe_audio", new_callable=AsyncMock, return_value="Voice text") as transcribe:
            response = await self.request("POST", "/chat/transcribe",
                                          files={"file": ("voice.webm", b"sample", "audio/webm")})
            self.assertEqual(response, {"text": "Voice text"})
            transcribe.assert_awaited_once_with(b"sample", "voice.webm")
            await self.request("POST", "/chat/transcribe", status=400,
                               files={"file": ("voice.webm", b"", "audio/webm")})

    async def test_context_drops_whole_oldest_turns_and_preserves_current_tool_pair(self):
        models = chat_service.Model("fake", "fixture-model", 128_000)
        user = {"role": "user", "content": "new question", "timestamp": 1}
        tool_result = {"role": "toolResult", "toolCallId": "call_1", "content": [{"type": "text", "text": "result"}]}
        current = [user, FIXTURE, tool_result]
        old = [{"role": "user", "content": "a" * 5000}, {"role": "assistant", "content": "b" * 5000}]
        recent = [{"role": "user", "content": "recent"}, {"role": "assistant", "content": "reply"}]
        base = chat_service.request_payload(models, "system", [], current)
        window = len(chat_service.json_text(base).encode()) + 2500
        payload = chat_service.request_payload(chat_service.Model("fake", "fixture-model", window),
                                               "system", [old, recent], current)
        self.assertEqual(payload["messages"], recent + current)
