from fastapi import HTTPException
from sqlalchemy import Integer, any_, case, delete, func, literal, or_, select
from sqlalchemy.dialects.postgresql import ARRAY
from sqlalchemy.ext.asyncio import AsyncSession

from backend.models import Task, TaskRelation
from backend.permissions import require_task, task_access_condition
from backend.schemas import TaskRelationsResponse, TaskStatus, TaskSummary
from backend.services.task_events import TaskEventKind, record_event


_TASK_RELATIONS_LOCK_ID = 734284012
_INVERSE_KIND = {"subtask": "parent", "blocks": "blocked_by", "related": "related"}
_FORWARD_KIND = {"parent": "subtask", "blocked_by": "blocks"}


def _fits_integer_id(value: int) -> bool:
    return -(2**31) <= value < 2**31


async def require_relation_task(
    db: AsyncSession, task_id: int, user_id: int, permission: str = "read",
) -> None:
    if not _fits_integer_id(task_id):
        raise HTTPException(status_code=404, detail="Task not found")
    await require_task(db, task_id, user_id, permission)


def _involves(task_id: int):
    return or_(TaskRelation.task_id == task_id, TaskRelation.other_task_id == task_id)


async def get_task_relations(db: AsyncSession, task_id: int, user_id: int) -> TaskRelationsResponse:
    other_id = case(
        (TaskRelation.task_id == task_id, TaskRelation.other_task_id),
        else_=TaskRelation.task_id,
    )
    rows = await db.execute(
        select(TaskRelation, Task).join(Task, Task.id == other_id)
        .where(_involves(task_id), task_access_condition(user_id))
        .order_by(TaskRelation.created_at, TaskRelation.id),
    )
    response = TaskRelationsResponse()
    for relation, task in rows:
        kind = relation.kind if relation.task_id == task_id else _INVERSE_KIND[relation.kind]
        summary = TaskSummary(
            relation_id=relation.id, id=task.id, content=task.content, status=task.status,
            project_id=task.project_id, due_date=task.due_date,
        )
        if kind == "parent":
            response.parent = summary
        else:
            getattr(response, "subtasks" if kind == "subtask" else kind).append(summary)
    return response


async def load_relation_stats(
    db: AsyncSession, task_ids: list[int], user_id: int,
) -> dict[int, dict[str, int | None]]:
    if not task_ids:
        return {}

    ids = any_(literal(task_ids, ARRAY(Integer)))
    edges = select(
        TaskRelation.task_id.label("task_id"),
        TaskRelation.other_task_id.label("other_task_id"),
        TaskRelation.kind.label("kind"),
    ).where(
        TaskRelation.task_id == ids, TaskRelation.kind == "subtask",
    ).union_all(
        select(
            TaskRelation.other_task_id,
            TaskRelation.task_id,
            case((TaskRelation.kind == "subtask", "parent"), else_="blocked_by"),
        ).where(TaskRelation.other_task_id == ids, TaskRelation.kind.in_(("subtask", "blocks"))),
    ).subquery()
    completed = Task.status == TaskStatus.COMPLETED
    rows = await db.execute(
        select(
            edges.c.task_id,
            func.max(Task.id).filter(edges.c.kind == "parent"),
            func.count().filter(edges.c.kind == "subtask"),
            func.count().filter(edges.c.kind == "subtask", completed),
            func.count().filter(edges.c.kind == "blocked_by", Task.status.is_distinct_from(TaskStatus.COMPLETED)),
        ).join(Task, Task.id == edges.c.other_task_id)
        .where(task_access_condition(user_id))
        .group_by(edges.c.task_id),
    )
    return {
        task_id: {
            "parent_id": parent_id,
            "subtask_count": subtask_count,
            "subtask_done_count": subtask_done_count,
            "blocked_by_count": blocked_by_count,
        }
        for task_id, parent_id, subtask_count, subtask_done_count, blocked_by_count in rows
    }


async def _lock_tasks(db: AsyncSession, task_id: int, other_task_id: int) -> None:
    ids = {value for value in (task_id, other_task_id) if _fits_integer_id(value)}
    # Keep both endpoints stable through the mutation and lock them in a consistent order.
    await db.execute(
        select(Task.id).where(Task.id.in_(ids)).order_by(Task.id).with_for_update(key_share=True),
    )


async def _would_create_cycle(db: AsyncSession, task_id: int, other_task_id: int, kind: str) -> bool:
    reachable = select(TaskRelation.other_task_id.label("task_id")).where(
        TaskRelation.task_id == other_task_id, TaskRelation.kind == kind,
    ).cte(recursive=True)
    reachable = reachable.union(
        select(TaskRelation.other_task_id).join(reachable, TaskRelation.task_id == reachable.c.task_id)
        .where(TaskRelation.kind == kind),
    )
    return bool(await db.scalar(select(select(reachable.c.task_id).where(reachable.c.task_id == task_id).exists())))


def _record_relation_events(
    db: AsyncSession, relation: TaskRelation, actor_id: int, event_kind: TaskEventKind,
) -> None:
    record_event(db, relation.task_id, actor_id, event_kind, {
        "kind": relation.kind, "other_task_id": relation.other_task_id,
    })
    record_event(db, relation.other_task_id, actor_id, event_kind, {
        "kind": _INVERSE_KIND[relation.kind], "other_task_id": relation.task_id,
    })


async def add_task_relation(
    db: AsyncSession, task_id: int, other_task_id: int, kind: str, user_id: int,
    *, other_permission: str = "read",
) -> None:
    await _lock_tasks(db, task_id, other_task_id)
    await require_relation_task(db, task_id, user_id, "write")
    if task_id == other_task_id:
        raise HTTPException(status_code=400, detail="Cannot relate a task to itself")
    await require_relation_task(db, other_task_id, user_id, other_permission)

    if kind in _FORWARD_KIND:
        task_id, other_task_id = other_task_id, task_id
        kind = _FORWARD_KIND[kind]
    elif kind == "related":
        task_id, other_task_id = sorted((task_id, other_task_id))

    # Disjoint endpoint pairs can still close a cycle in the same graph.
    await db.execute(select(func.pg_advisory_xact_lock(_TASK_RELATIONS_LOCK_ID)))
    duplicate = select(TaskRelation.id).where(
        TaskRelation.task_id == task_id, TaskRelation.other_task_id == other_task_id,
        TaskRelation.kind == kind,
    )
    if await db.scalar(select(duplicate.exists())):
        raise HTTPException(status_code=409, detail="Relation already exists")
    if kind == "subtask":
        parent = select(TaskRelation.id).where(
            TaskRelation.other_task_id == other_task_id, TaskRelation.kind == "subtask",
        )
        if await db.scalar(select(parent.exists())):
            raise HTTPException(status_code=409, detail="Task already has a parent")
    if kind in {"subtask", "blocks"} and await _would_create_cycle(db, task_id, other_task_id, kind):
        raise HTTPException(status_code=409, detail="Relation would create a cycle")

    relation = TaskRelation(task_id=task_id, other_task_id=other_task_id, kind=kind, created_by=user_id)
    db.add(relation)
    _record_relation_events(db, relation, user_id, "relation_added")


async def remove_task_relation(db: AsyncSession, task_id: int, relation_id: int, user_id: int) -> None:
    await require_relation_task(db, task_id, user_id, "write")
    relation = None
    if _fits_integer_id(relation_id):
        relation = await db.scalar(select(TaskRelation).where(TaskRelation.id == relation_id, _involves(task_id)))
    if relation is None:
        raise HTTPException(status_code=404, detail="Relation not found")

    await _lock_tasks(db, relation.task_id, relation.other_task_id)
    await require_relation_task(db, task_id, user_id, "write")
    removed_id = await db.scalar(
        delete(TaskRelation).where(TaskRelation.id == relation_id).returning(TaskRelation.id),
    )
    if removed_id is None:
        raise HTTPException(status_code=404, detail="Relation not found")
    _record_relation_events(db, relation, user_id, "relation_removed")
