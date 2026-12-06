from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import Date, cast, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from backend.api import literal_search_pattern, serialize_task, task_response_query
from backend.db import get_db
from backend.models import Label, Project, SavedFilter, Task, TaskLabel, User
from backend.permissions import project_access_condition, task_access_condition
from backend.schemas import SavedFilterCreate, SavedFilterCriteria, SavedFilterResponse, SavedFilterUpdate, TaskResponse, TaskStatus
from backend.services.auth_service import get_current_user


router = APIRouter(prefix="/filters", tags=["filters"])


def _fits_integer_id(value: int) -> bool:
    return -(2**31) <= value < 2**31


async def _require_filter(
    db: AsyncSession, filter_id: int, user_id: int, *, lock: bool = False,
) -> SavedFilter:
    if _fits_integer_id(filter_id):
        query = select(SavedFilter).where(SavedFilter.id == filter_id, SavedFilter.owner_id == user_id)
        if lock:
            query = query.with_for_update()
        saved_filter = await db.scalar(query)
        if saved_filter is not None:
            return saved_filter
    raise HTTPException(status_code=404, detail="Saved filter not found")


async def _commit_filter(db: AsyncSession) -> None:
    try:
        await db.commit()
    except IntegrityError as exc:
        await db.rollback()
        if getattr(exc.orig, "sqlstate", None) == "23505":
            raise HTTPException(status_code=409, detail="Saved filter title already exists") from exc
        raise


@router.get("", response_model=list[SavedFilterResponse])
async def list_filters(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    filters = await db.scalars(
        select(SavedFilter).where(SavedFilter.owner_id == current_user.id).order_by(SavedFilter.id),
    )
    return filters.all()


@router.post("", response_model=SavedFilterResponse)
async def create_filter(
    payload: SavedFilterCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    saved_filter = SavedFilter(owner_id=current_user.id, **payload.model_dump(mode="json", exclude_unset=True))
    db.add(saved_filter)
    await _commit_filter(db)
    return saved_filter


@router.get("/{filter_id}", response_model=SavedFilterResponse)
async def get_filter(
    filter_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return await _require_filter(db, filter_id, current_user.id)


@router.patch("/{filter_id}", response_model=SavedFilterResponse)
async def update_filter(
    filter_id: int,
    payload: SavedFilterUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    saved_filter = await _require_filter(db, filter_id, current_user.id, lock=True)
    for field, value in payload.model_dump(mode="json", exclude_unset=True).items():
        setattr(saved_filter, field, value)
    await _commit_filter(db)
    return saved_filter


@router.delete("/{filter_id}")
async def delete_filter(
    filter_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    saved_filter = await _require_filter(db, filter_id, current_user.id, lock=True)
    await db.delete(saved_filter)
    await db.commit()
    return {"ok": True}


@router.get("/{filter_id}/tasks", response_model=list[TaskResponse])
async def get_filter_tasks(
    filter_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    user_id = current_user.id
    saved_filter = await _require_filter(db, filter_id, user_id)
    filters = SavedFilterCriteria.model_validate(saved_filter.filters)
    query = task_response_query().where(task_access_condition(user_id))

    if filters.project_ids:
        project_ids = [value for value in filters.project_ids if _fits_integer_id(value)]
        accessible = select(Project.id).where(Project.id.in_(project_ids), project_access_condition(user_id))
        query = query.where(Task.project_id.in_(accessible))
    else:
        archived = select(Project.id).where(Project.id == Task.project_id, Project.archived_at.is_not(None))
        query = query.where(~archived.exists())

    if search := filters.search.strip():
        query = query.where(Task.content.ilike(literal_search_pattern(search), escape="!"))
    if not filters.show_done:
        query = query.where(Task.status.is_distinct_from(TaskStatus.COMPLETED))
    if filters.priority is not None:
        query = query.where(Task.priority == filters.priority)
    if filters.label_ids:
        label_ids = [value for value in filters.label_ids if _fits_integer_id(value)]
        matching_labels = select(TaskLabel.task_id).join(Label).where(
            Label.owner_id == user_id, Label.id.in_(label_ids),
        )
        query = query.where(Task.id.in_(matching_labels))
    # Task due dates are stored as naive UTC timestamps.
    due_date = cast(Task.due_date, Date)
    if filters.due_from is not None:
        query = query.where(due_date >= filters.due_from)
    if filters.due_to is not None:
        query = query.where(due_date <= filters.due_to)

    tasks = await db.scalars(query.order_by(Task.due_date.asc().nulls_last(), Task.id.desc()).limit(500))
    return [serialize_task(task, user_id) for task in tasks]
