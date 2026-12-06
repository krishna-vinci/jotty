from collections.abc import Iterable
from datetime import datetime, timedelta, timezone
from typing import Literal

from sqlalchemy import delete
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from backend.models import Task, TaskEvent


TRACKED_TASK_FIELDS = (
    "content", "description", "status", "project_id", "priority", "due_date",
    "start_date", "end_date", "repeat_after", "repeat_mode", "is_favorite", "bucket_id",
)

TaskEventKind = Literal[
    "created", "updated", "moved", "deleted", "restored", "relation_added", "relation_removed",
]


def record_event(
    db: AsyncSession, task: Task | int, actor_id: int | None, kind: TaskEventKind, changes: dict,
) -> None:
    task_id = task if isinstance(task, int) else task.id
    db.add(TaskEvent(task_id=task_id, actor_id=actor_id, kind=kind, changes=changes))


def diff_task(before: dict, after: dict, fields: Iterable[str]) -> dict:
    changes = {}
    for field in fields:
        old, new = before.get(field), after.get(field)
        if old != new:
            changes[field] = [
                value.isoformat() if isinstance(value, datetime) else value
                for value in (old, new)
            ]
    return changes


def soft_delete_task(db: AsyncSession, task: Task, actor_id: int) -> None:
    task.deleted_at = datetime.utcnow()
    record_event(db, task, actor_id, "deleted", {})


async def purge_expired_trash(
    session_factory: async_sessionmaker, now: datetime | None = None,
) -> int:
    now = now if now is not None else datetime.utcnow()
    if now.tzinfo is not None:
        now = now.astimezone(timezone.utc).replace(tzinfo=None)
    cutoff = now - timedelta(days=30)
    async with session_factory.begin() as db:
        result = await db.execute(delete(Task).where(Task.deleted_at < cutoff))
        return result.rowcount
