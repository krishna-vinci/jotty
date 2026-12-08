"""Deterministic fixture seed for the isolated Jotty e2e stack.

Runs inside the e2e backend container (mounted at /app/e2e_seed.py):

    docker compose -p jotty-e2e -f docker-compose.e2e.yml exec -T backend python -m e2e_seed

It refuses to run against any database that is not the dedicated e2e database,
wipes all application data (users and browser sessions are kept so stored
browser logins stay valid), recreates the fixtures through the real HTTP API
and prints a single JSON line with the created ids on stdout.
"""
import asyncio
import json
import os
import sys
from datetime import datetime, timedelta, timezone

import httpx
from sqlalchemy import text

OWNER = os.environ.get("E2E_OWNER_USERNAME", "e2e-owner")
OWNER_PASSWORD = os.environ.get("E2E_OWNER_PASSWORD", "e2e-owner-pass-1")
OTHER = os.environ.get("E2E_OTHER_USERNAME", "e2e-other")
OTHER_PASSWORD = os.environ.get("E2E_OTHER_PASSWORD", "e2e-other-pass-1")
API = "http://127.0.0.1:8000/v1"
DATA_TABLES = (
    "tasks", "projects", "kanban_buckets", "labels", "saved_filters", "teams",
    "notification_events", "web_push_subscriptions", "telegram_link_tokens",
    "user_backup_snapshots", "integration_tokens", "user_totp",
)


def guard() -> None:
    url = os.environ.get("DATABASE_URL", "")
    if "jotty_e2e" not in url or os.environ.get("E2E_STACK") != "1":
        sys.stderr.write("refusing to seed: not the isolated e2e stack\n")
        sys.exit(2)


def day(offset: int, hour: int = 0) -> str:
    base = datetime.now(timezone.utc).replace(hour=hour, minute=0, second=0, microsecond=0)
    return (base + timedelta(days=offset)).isoformat().replace("+00:00", "Z")


async def reset_and_create_users() -> dict[str, int]:
    from backend.db import async_session
    from backend.services.auth_service import hash_password

    async with async_session() as session:
        # Users reference conversations, so a cascading truncate would remove every user.
        await session.execute(text("DELETE FROM chat_conversations"))
        await session.execute(text(
            "TRUNCATE TABLE " + ", ".join(DATA_TABLES) + " CASCADE"
        ))
        keep = {OWNER, OTHER, os.environ.get("ADMIN_USERNAME", "admin")}
        await session.execute(
            text("DELETE FROM users WHERE username <> ALL(:keep)"), {"keep": list(keep)},
        )
        await session.execute(text(
            "UPDATE users SET telegram_chat_id = NULL, telegram_username = NULL, telegram_linked_at = NULL, "
            "telegram_conversation_id = NULL, telegram_digest_sent_on = NULL, telegram_digest_time = '08:00', "
            "telegram_quiet_hours_start = NULL, telegram_quiet_hours_end = NULL, "
            "telegram_notifications_enabled = true, telegram_reminder_notifications = true, "
            "telegram_subscription_notifications = true, telegram_daily_digest = false"
        ))
        ids: dict[str, int] = {}
        for username, password in ((OWNER, OWNER_PASSWORD), (OTHER, OTHER_PASSWORD)):
            row = (await session.execute(
                text("SELECT id FROM users WHERE username = :u"), {"u": username},
            )).first()
            if row is None:
                row = (await session.execute(text(
                    "INSERT INTO users (username, email, password_hash, status, is_admin, timezone, "
                    "integration_api_enabled, integration_write_enabled, telegram_notifications_enabled, "
                    "telegram_reminder_notifications, telegram_subscription_notifications, telegram_daily_digest) "
                    "VALUES (:u, :e, :p, 0, false, 'UTC', false, false, true, true, true, false) RETURNING id"
                ), {"u": username, "e": f"{username}@e2e.invalid", "p": hash_password(password)})).first()
            else:
                await session.execute(text(
                    "UPDATE users SET password_hash = :p, status = 0, timezone = 'UTC', "
                    "notifications_seen_at = NULL WHERE id = :id"
                ), {"p": hash_password(password), "id": row[0]})
            ids[username] = row[0]
        await session.commit()
    return ids


def login(client: httpx.Client, username: str, password: str) -> dict[str, str]:
    response = client.post(f"{API}/auth/login", json={"username": username, "password": password})
    response.raise_for_status()
    return {"Authorization": f"Bearer {response.json()['token']}"}


def post(client: httpx.Client, headers: dict, path: str, body: dict | None = None, **kwargs):
    response = client.post(f"{API}{path}", json=body, headers=headers, **kwargs)
    response.raise_for_status()
    return response.json()


def patch(client: httpx.Client, headers: dict, path: str, body: dict):
    response = client.patch(f"{API}{path}", json=body, headers=headers)
    response.raise_for_status()
    return response.json()


TASKS = [
    # title, priority, due, start, end, labels, done
    ("Write quarterly report", 3, 2, -1, 2, ["Work"], False),
    ("Review pull requests", 5, 0, -2, 0, ["Work", "Urgent"], False),
    ("Buy groceries", 1, 1, None, None, ["Home"], False),
    ("Plan team offsite", 2, 5, 1, 5, ["Work"], False),
    ("Fix login bug", 4, None, -3, 1, ["Work", "Urgent"], False),
    ("Call dentist", 2, -1, None, None, ["Home"], False),
    ("Update resume", None, None, 3, 6, [], False),
    ("Read design book", 1, None, None, None, ["Home"], False),
    ("Archive old invoices", 2, -3, None, None, ["Work"], True),
    ("Submit expense report", None, -2, None, None, [], True),
    ("Water the plants", 3, 3, None, None, ["Home"], False),
    ("Prepare demo slides", 4, 3, 0, 3, ["Work"], False),
]


def seed_owner(client: httpx.Client, headers: dict, owner_id: int) -> dict:
    labels = {
        title: post(client, headers, "/labels", {"title": title, "hex_color": color})["id"]
        for title, color in (("Work", "#2563eb"), ("Home", "#16a34a"), ("Urgent", "#dc2626"))
    }
    projects = {
        name: post(client, headers, "/projects", {"name": name})["id"]
        for name in ("E2E Project", "Archive Me")
    }

    tasks: dict[str, int] = {}
    for title, priority, due, start, end, task_labels, done in TASKS:
        body = {"content": title, "project_id": projects["E2E Project"], "priority": priority}
        if due is not None:
            body["due_date"] = day(due, 17)
        if start is not None:
            body["start_date"] = day(start)
        if end is not None:
            body["end_date"] = day(end)
        created = post(client, headers, "/tasks", body)
        tasks[title] = created["id"]
        for label in task_labels:
            client.post(
                f"{API}/tasks/{created['id']}/labels", params={"label_id": labels[label]}, headers=headers,
            ).raise_for_status()
        if done:
            patch(client, headers, f"/tasks/{created['id']}", {"status": "completed"})

    for title in ("Archive me task one", "Archive me task two"):
        tasks[title] = post(client, headers, "/tasks", {
            "content": title, "project_id": projects["Archive Me"],
        })["id"]
    projects["Bulk Pages"] = post(client, headers, "/projects", {"name": "Bulk Pages"})["id"]
    for number in range(1, 56):
        post(client, headers, "/tasks", {
            "content": f"Page task {number:02d}", "project_id": projects["Bulk Pages"],
        })
    inbox_ids = []
    for title in ("Inbox note alpha", "Inbox note beta"):
        created = post(client, headers, "/tasks", {"content": title})
        tasks[title] = created["id"]
        inbox_ids.append(created["project_id"])
    projects["Inbox"] = inbox_ids[0]

    return {"labels": labels, "projects": projects, "tasks": tasks}


def seed_other(client: httpx.Client, headers: dict) -> dict:
    project = post(client, headers, "/projects", {"name": "Other Private Project"})["id"]
    task = post(client, headers, "/tasks", {
        "content": "Other secret task", "project_id": project,
    })["id"]
    return {"projects": {"Other Private Project": project}, "tasks": {"Other secret task": task}}


async def seed_notifications(owner_id: int, task_ids: list[int]) -> list[int]:
    from backend.db import async_session

    created = []
    async with async_session() as session:
        for index, task_id in enumerate(task_ids):
            row = (await session.execute(text(
                "INSERT INTO notification_events (kind, task_id, user_id, payload, created_at) "
                "VALUES ('task_reminder_due', :t, :u, '{}'::json, :c) RETURNING id"
            ), {"t": task_id, "u": owner_id, "c": datetime.utcnow() - timedelta(minutes=5 * (index + 1))})).first()
            created.append(row[0])
        await session.commit()
    return created


async def main() -> None:
    guard()
    user_ids = await reset_and_create_users()
    with httpx.Client(timeout=30) as client:
        owner_headers = login(client, OWNER, OWNER_PASSWORD)
        other_headers = login(client, OTHER, OTHER_PASSWORD)
        owner = await asyncio.to_thread(seed_owner, client, owner_headers, user_ids[OWNER])
        other = await asyncio.to_thread(seed_other, client, other_headers)
    tasks = owner["tasks"]
    notifications = await seed_notifications(
        user_ids[OWNER],
        [tasks["Write quarterly report"], tasks["Review pull requests"], tasks["Fix login bug"]],
    )
    print(json.dumps({
        "users": {"owner": {"id": user_ids[OWNER], "username": OWNER}, "other": {"id": user_ids[OTHER], "username": OTHER}},
        "owner": owner,
        "other": other,
        "notifications": notifications,
    }))


if __name__ == "__main__":
    asyncio.run(main())
