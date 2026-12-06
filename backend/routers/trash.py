from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import ValidationError
from sqlalchemy import delete, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from backend.api import (
    _get_task_response, apply_task_patch, change_task_label, lock_task_patch,
    serialize_task, task_response_query,
)
from backend.db import get_db
from backend.models import KanbanBucket, Task, TaskEvent, User
from backend.permissions import require_project, require_task, task_access_condition, trashed_task_access_condition
from backend.schemas import TaskBulkRequest, TaskBulkResponse, TaskEventResponse, TaskResponse, TaskStatus
from backend.services.auth_service import get_current_user
from backend.services.kanban_service import lock_task_projects, place_in_default, prepare_board
from backend.services.task_events import diff_task, record_event, soft_delete_task


router = APIRouter()


@router.get("/trash", response_model=list[TaskResponse])
async def get_trash(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    tasks = await db.scalars(
        task_response_query().where(trashed_task_access_condition(current_user.id))
        .order_by(Task.deleted_at.desc(), Task.id.desc()),
    )
    return [serialize_task(task, current_user.id) for task in tasks]


@router.post("/tasks/{task_id}/restore", response_model=TaskResponse)
async def restore_task(
    task_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    task = await db.scalar(
        select(Task).where(Task.id == task_id, trashed_task_access_condition(current_user.id)),
    )
    if task is None:
        raise HTTPException(status_code=404, detail="Task not found")

    projects = await lock_task_projects(db, task, current_user.id, trashed=True)
    project = projects.get(task.project_id)
    bucket = await db.get(KanbanBucket, task.bucket_id) if task.bucket_id is not None else None
    before = task.__dict__.copy()
    if bucket is None or bucket.project_id != task.project_id:
        if project is not None:
            await prepare_board(db, project)
        await place_in_default(db, task, project)
    task.deleted_at = None
    changes = diff_task(before, task.__dict__, ("bucket_id", "kanban_position"))
    record_event(db, task, current_user.id, "restored", changes)
    response = await _get_task_response(task_id, db, current_user)
    await db.commit()
    return response


@router.delete("/trash/{task_id}")
async def delete_trashed_task(
    task_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    result = await db.execute(
        delete(Task).where(Task.id == task_id, trashed_task_access_condition(current_user.id)),
    )
    if result.rowcount == 0:
        raise HTTPException(status_code=404, detail="Task not found")
    await db.commit()
    return {"ok": True}


@router.delete("/trash")
async def empty_trash(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    result = await db.execute(
        delete(Task).where(Task.deleted_at.is_not(None), Task.owner_id == current_user.id),
    )
    await db.commit()
    return {"deleted": result.rowcount}


@router.get("/tasks/{task_id}/events", response_model=list[TaskEventResponse])
async def get_task_events(
    task_id: int,
    limit: int = Query(default=100, ge=1, le=200),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    events = (await db.scalars(
        select(TaskEvent).select_from(Task).outerjoin(TaskEvent, TaskEvent.task_id == Task.id)
        .where(
            Task.id == task_id,
            or_(task_access_condition(current_user.id), trashed_task_access_condition(current_user.id)),
        )
        .options(selectinload(TaskEvent.actor))
        .order_by(TaskEvent.created_at.desc(), TaskEvent.id.desc()).limit(limit),
    )).all()
    if not events:
        raise HTTPException(status_code=404, detail="Task not found")

    response = []
    for event in events:
        if event is None:
            continue
        changes = event.changes
        # Label titles are personal even when the task is shared.
        if "labels" in changes and event.actor_id != current_user.id:
            changes = {field: diff for field, diff in changes.items() if field != "labels"}
        response.append(TaskEventResponse(
            id=event.id, task_id=event.task_id, kind=event.kind,
            changes=changes, created_at=event.created_at, actor=event.actor,
        ))
    return response


_BULK_PATCH_FIELDS = {
    "move_project": "project_id",
    "set_priority": "priority",
    "set_due": "due_date",
}


def _fits_integer_id(value: int) -> bool:
    return -(2**31) <= value < 2**31


async def _apply_bulk_action(
    db: AsyncSession, task_id: int, user_id: int, payload: TaskBulkRequest,
) -> None:
    action, value = payload.action, payload.value
    if not _fits_integer_id(task_id):
        raise HTTPException(status_code=404, detail="Task not found")
    if action in {"delete", "add_label", "remove_label"}:
        task = await require_task(db, task_id, user_id, "write", lock=True)
        if action == "delete":
            soft_delete_task(db, task, user_id)
        else:
            if not _fits_integer_id(value):
                raise HTTPException(status_code=404, detail="Label not found")
            await change_task_label(db, task, user_id, value, add=action == "add_label")
        return

    if action == "complete":
        update = {"status": TaskStatus.COMPLETED}
    elif action == "reopen":
        update = {"status": TaskStatus.PENDING}
    else:
        if action == "move_project" and not _fits_integer_id(value):
            await require_task(db, task_id, user_id, "write")
            raise HTTPException(status_code=404, detail="Project not found")
        update = {_BULK_PATCH_FIELDS[action]: value}

    task, projects = await lock_task_patch(db, task_id, user_id, update)
    if action == "move_project" and value == task.project_id:
        await require_project(db, value, user_id, "write")
    await apply_task_patch(db, task, user_id, update, projects)


@router.post("/tasks/bulk", response_model=TaskBulkResponse)
async def bulk_tasks(
    payload: TaskBulkRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    updated, failed = [], []
    for task_id in payload.task_ids:
        try:
            async with db.begin_nested():
                await _apply_bulk_action(db, task_id, current_user.id, payload)
                response = TaskResponse.model_validate(await _get_task_response(
                    task_id, db, current_user, include_deleted=payload.action == "delete",
                ))
        except HTTPException as exc:
            failed.append({"id": task_id, "detail": exc.detail})
        except ValidationError:
            failed.append({"id": task_id, "detail": "Task validation failed"})
        else:
            # Release the task and board locks before moving to the next item.
            await db.commit()
            updated.append(response)
    return {"updated": updated, "failed": failed}
