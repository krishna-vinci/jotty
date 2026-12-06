from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from backend.api import _get_task_response
from backend.db import get_db
from backend.models import KanbanBucket, Project, Task, User
from backend.permissions import require_project, require_task
from backend.schemas import (
    KanbanBucketCreate,
    KanbanBucketResponse,
    KanbanBucketUpdate,
    KanbanTaskMove,
    TaskResponse,
)
from backend.services.auth_service import get_current_user
from backend.services.kanban_service import (
    POSITION_STEP,
    append_tasks,
    list_buckets,
    lock_project,
    lock_task_projects,
    move_task,
    prepare_board,
)
from backend.services.task_events import diff_task, record_event


router = APIRouter()


def _bucket_response(bucket: KanbanBucket, project: Project) -> KanbanBucketResponse:
    return KanbanBucketResponse(
        id=bucket.id, project_id=bucket.project_id, title=bucket.title,
        position=bucket.position, limit=bucket.limit,
        is_default=bucket.id == project.kanban_default_bucket_id,
        is_done=bucket.id == project.kanban_done_bucket_id,
    )


async def _require_bucket_write(
    db: AsyncSession, bucket_id: int, user_id: int,
) -> tuple[KanbanBucket, Project]:
    project_id = await db.scalar(select(KanbanBucket.project_id).where(KanbanBucket.id == bucket_id))
    if project_id is None:
        raise HTTPException(status_code=404, detail="Bucket not found")
    try:
        await require_project(db, project_id, user_id, "write")
    except HTTPException as exc:
        if exc.status_code == 404:
            raise HTTPException(status_code=404, detail="Bucket not found") from exc
        raise
    project = await lock_project(db, project_id)
    bucket = await db.get(KanbanBucket, bucket_id)
    if bucket is None:
        raise HTTPException(status_code=404, detail="Bucket not found")
    return bucket, project


@router.get("/projects/{project_id}/buckets", response_model=list[KanbanBucketResponse])
async def get_buckets(
    project_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    await require_project(db, project_id, current_user.id)
    project = await lock_project(db, project_id)
    buckets = await prepare_board(db, project, place_unbucketed=True)
    response = [_bucket_response(bucket, project) for bucket in buckets]
    await db.commit()
    return response


@router.post("/projects/{project_id}/buckets", response_model=KanbanBucketResponse)
async def create_bucket(
    project_id: int,
    payload: KanbanBucketCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    await require_project(db, project_id, current_user.id, "write")
    project = await lock_project(db, project_id)
    buckets = await prepare_board(db, project)
    bucket = KanbanBucket(
        project_id=project.id, title=payload.title, limit=payload.limit,
        position=buckets[-1].position + POSITION_STEP,
    )
    db.add(bucket)
    await db.flush()
    response = _bucket_response(bucket, project)
    await db.commit()
    return response


@router.patch("/buckets/{bucket_id}", response_model=KanbanBucketResponse)
async def update_bucket(
    bucket_id: int,
    payload: KanbanBucketUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    bucket, project = await _require_bucket_write(db, bucket_id, current_user.id)
    if payload.is_default:
        project.kanban_default_bucket_id = bucket.id
    if payload.is_done:
        project.kanban_done_bucket_id = bucket.id
    elif payload.is_done is False and project.kanban_done_bucket_id == bucket.id:
        project.kanban_done_bucket_id = None

    for field, value in payload.model_dump(exclude_unset=True, exclude={"is_default", "is_done"}).items():
        setattr(bucket, field, value)

    response = _bucket_response(bucket, project)
    await db.commit()
    return response


@router.delete("/buckets/{bucket_id}")
async def delete_bucket(
    bucket_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    bucket, project = await _require_bucket_write(db, bucket_id, current_user.id)
    remaining = [candidate for candidate in await list_buckets(db, project.id) if candidate.id != bucket.id]
    if not remaining:
        raise HTTPException(status_code=409, detail="Cannot delete the last bucket")
    if project.kanban_default_bucket_id in (None, bucket.id):
        project.kanban_default_bucket_id = remaining[0].id
    if project.kanban_done_bucket_id == bucket.id:
        project.kanban_done_bucket_id = None

    tasks = await db.scalars(
        select(Task).where(
            Task.project_id == project.id, Task.bucket_id == bucket.id, Task.deleted_at.is_(None),
        ).order_by(Task.id)
    )
    await append_tasks(db, project.id, project.kanban_default_bucket_id, list(tasks))
    await db.delete(bucket)
    await db.commit()
    return {"ok": True}


@router.post("/tasks/{task_id}/move", response_model=TaskResponse)
async def move_kanban_task(
    task_id: int,
    payload: KanbanTaskMove,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    task = await require_task(db, task_id, current_user.id, "write")
    projects = await lock_task_projects(db, task, current_user.id)
    bucket = await db.get(KanbanBucket, payload.bucket_id)
    if bucket is None:
        raise HTTPException(status_code=404, detail="Bucket not found")
    if bucket.project_id != task.project_id:
        raise HTTPException(status_code=400, detail="Bucket belongs to another project")

    before = task.__dict__.copy()
    await move_task(db, task, bucket, payload.position, projects[bucket.project_id])
    changes = diff_task(before, task.__dict__, ("bucket_id", "kanban_position", "status"))
    if changes:
        record_event(db, task, current_user.id, "moved", changes)
    response = await _get_task_response(task_id, db, current_user)
    await db.commit()
    return response
