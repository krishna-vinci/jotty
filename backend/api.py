from collections.abc import Sequence
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime

from fastapi import APIRouter, Depends, Header, HTTPException, UploadFile, File
from fastapi.responses import JSONResponse
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.future import select
from sqlalchemy.exc import IntegrityError
from typing import List

from backend.db import get_db
from sqlalchemy.orm import selectinload
from backend.models import (
    Task,
    Project,
    Team,
    TeamMember,
    ProjectUserShare,
    ProjectTeamShare,
    User,
    Label,
    TaskLabel,
    TaskAssignee,
    TaskReminder,
    TaskSubscription,
)
from backend.schemas import (
    TaskConflictResponse,
    TaskCreate,
    TaskResponse,
    TaskUpdate,
    ProjectCreate,
    ProjectDuplicate,
    ProjectResponse,
    ProjectUpdate,
    DraftResponse,
    TextIngestRequest,
    TeamCreate,
    TeamResponse,
    TeamMemberCreate,
    TeamMemberUpdate,
    TeamMemberResponse,
    ProjectUserShareCreate,
    ProjectUserShareResponse,
    ProjectTeamShareCreate,
    ProjectTeamShareResponse,
    ProjectSharesResponse,
    LabelCreate,
    LabelResponse,
    LabelUpdate,
    TaskAssigneeCreate,
    TaskAssigneeResponse,
    TaskReminderCreate,
    TaskReminderResponse,
    TaskReminderUpdate,
    TaskSubscriptionResponse,
)
from backend.services.ai_service import parse_brain_dump, transcribe_audio
from backend.services.auth_service import get_current_user
from backend.services.kanban_service import (
    lock_project,
    lock_task_projects,
    place_in_default,
    sync_task_patch,
)
from backend.services.project_service import duplicate_project_with_tasks
from backend.services.recurrence import format_repeat_rule, parse_repeat_rule
from backend.services.relation_service import add_task_relation, load_relation_stats, require_relation_task
from backend.services.task_events import TRACKED_TASK_FIELDS, diff_task, record_event, soft_delete_task

from backend.permissions import (
    project_access_condition,
    require_project,
    require_task,
    require_team,
    task_access_condition,
    visible_team_condition,
)

router = APIRouter()


async def _get_or_create_inbox_project(db: AsyncSession, user_id: int) -> Project:
    query = select(Project).where(Project.name == "Inbox", Project.owner_id == user_id)
    inbox_project = await db.scalar(query)
    if inbox_project:
        return inbox_project

    inbox_project = Project(
        name="Inbox",
        description="Default project for unassigned tasks",
        is_persistent=True,
        owner_id=user_id,
    )
    try:
        async with db.begin_nested():
            db.add(inbox_project)
            await db.flush()
    except IntegrityError:
        inbox_project = await db.scalar(query)
        if inbox_project:
            return inbox_project
        raise HTTPException(status_code=409, detail="Could not create Inbox project")

    return inbox_project


def literal_search_pattern(query: str) -> str:
    escaped = query.replace("!", "!!").replace("%", "!%").replace("_", "!_")
    return f"%{escaped}%"


def task_response_query():
    return select(Task).options(
        selectinload(Task.labels).selectinload(TaskLabel.label),
        selectinload(Task.assignees),
        selectinload(Task.reminders),
        selectinload(Task.subscriptions),
    )


def serialize_task(task: Task, user_id: int, relation_stats: dict[str, int | None]) -> dict:
    task_dict = task.__dict__.copy()
    task_dict.update(relation_stats)
    task_dict["labels"] = [
        tl.label for tl in task.labels
        if tl.label and tl.label.owner_id == user_id
    ]
    task_dict["assignees"] = list(task.assignees)
    task_dict["reminders"] = list(task.reminders)
    task_dict["repeat_rule"] = format_repeat_rule(task.repeat_after, task.repeat_mode)
    task_dict["is_subscribed"] = any(
        subscription.user_id == user_id for subscription in task.subscriptions
    )
    return task_dict


async def serialize_tasks(tasks: Sequence[Task], db: AsyncSession, user_id: int) -> list[dict]:
    stats = await load_relation_stats(db, [task.id for task in tasks], user_id)
    return [serialize_task(task, user_id, stats.get(task.id, {})) for task in tasks]


async def _get_task_response(
    task_id: int, db: AsyncSession, current_user: User, *, include_deleted: bool = False,
):
    query = task_response_query().where(Task.id == task_id).execution_options(populate_existing=True)
    if not include_deleted:
        query = query.where(Task.deleted_at.is_(None))
    task = await db.scalar(query)
    if task is None:
        return None
    response, = await serialize_tasks([task], db, current_user.id)
    return response


# ---------------------------------------------------------------------------
# Tasks
# ---------------------------------------------------------------------------


@router.get("/tasks", response_model=List[TaskResponse])
async def get_tasks(
    favorite: bool = False,
    project_id: int | None = None,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    query = task_response_query().where(task_access_condition(current_user.id))
    if favorite:
        query = query.where(Task.is_favorite == True)
    if project_id is not None:
        query = query.where(Task.project_id == project_id)
    tasks = await db.scalars(query)
    return await serialize_tasks(tasks.all(), db, current_user.id)


@router.get("/tasks/{task_id}", response_model=TaskResponse)
async def get_task(
    task_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    await require_task(db, task_id, current_user.id)

    task = await _get_task_response(task_id, db, current_user)
    if not task:
        raise HTTPException(status_code=404, detail="Task not found")
    return task


@router.post("/tasks", response_model=TaskResponse)
async def create_task(
    task: TaskCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    db_task = await insert_task(db, task, current_user.id)
    response = await _get_task_response(db_task.id, db, current_user)
    await db.commit()
    return response


async def insert_task(db: AsyncSession, task: TaskCreate, user_id: int) -> Task:
    try:
        repeat_after, repeat_mode, _ = parse_repeat_rule(task.repeat_rule)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    if task.parent_id is not None:
        await require_relation_task(db, task.parent_id, user_id, "write")

    if task.project_id is None:
        inbox_project = await _get_or_create_inbox_project(db, user_id)
        task.project_id = inbox_project.id
    else:
        await require_project(db, task.project_id, user_id, "write")

    task_data = task.model_dump(exclude={"repeat_rule", "reminders", "parent_id"})
    task_data["repeat_after"] = repeat_after
    if repeat_mode is not None:
        task_data["repeat_mode"] = repeat_mode

    db_task = Task(**task_data, owner_id=user_id)
    db_task.reminders = [TaskReminder(**reminder.model_dump()) for reminder in task.reminders]
    project = await lock_project(db, db_task.project_id)
    await place_in_default(db, db_task, project)
    db.add(db_task)
    await db.flush()
    record_event(db, db_task, user_id, "created", {})
    if task.parent_id is not None:
        await add_task_relation(
            db, db_task.id, task.parent_id, "parent", user_id, other_permission="write",
        )
    return db_task


def _parse_if_unmodified_since(value: str) -> datetime:
    try:
        try:
            parsed = datetime.fromisoformat(value.strip().replace("Z", "+00:00"))
        except ValueError:
            parsed = parsedate_to_datetime(value)
        if parsed.tzinfo is not None:
            parsed = parsed.astimezone(timezone.utc).replace(tzinfo=None)
        return parsed.replace(microsecond=0)
    except (ValueError, TypeError, OverflowError) as exc:
        raise HTTPException(status_code=422, detail="Invalid If-Unmodified-Since date") from exc


@router.patch("/tasks/{task_id}", response_model=TaskResponse, responses={412: {"model": TaskConflictResponse}})
async def update_task(
    task_id: int,
    task: TaskUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    if_unmodified_since: str | None = Header(default=None),
):
    update_data = task.model_dump(exclude_unset=True)
    db_task, projects = await lock_task_patch(db, task_id, current_user.id, update_data)
    if if_unmodified_since is not None:
        cutoff = _parse_if_unmodified_since(if_unmodified_since)
        if db_task.updated_at is not None and db_task.updated_at.replace(microsecond=0) > cutoff:
            response = await _get_task_response(task_id, db, current_user)
            conflict = TaskConflictResponse(task=response)
            return JSONResponse(status_code=412, content=conflict.model_dump(mode="json"))

    await apply_task_patch(db, db_task, current_user.id, update_data, projects)
    response = await _get_task_response(task_id, db, current_user)
    await db.commit()
    return response


async def lock_task_patch(
    db: AsyncSession, task_id: int, user_id: int, update_data: dict,
) -> tuple[Task, dict[int, Project]]:
    needs_board = "project_id" in update_data or "status" in update_data
    task = await require_task(db, task_id, user_id, "write", lock=not needs_board)
    projects = {}
    if needs_board:
        projects = await lock_task_projects(db, task, user_id, update_data.get("project_id"))
    return task, projects


async def apply_task_patch(
    db: AsyncSession, db_task: Task, user_id: int, update_data: dict, projects: dict[int, Project],
) -> None:
    if "repeat_rule" in update_data:
        try:
            repeat_after, repeat_mode, _ = parse_repeat_rule(
                update_data.pop("repeat_rule")
            )
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        update_data["repeat_after"] = repeat_after
        update_data["repeat_mode"] = repeat_mode if repeat_mode is not None else 0

    project_id = update_data.get("project_id", db_task.project_id)
    project_changed = project_id != db_task.project_id
    if project_changed:
        # A project writer may edit shared tasks, but cannot extract another
        # person's task into a different project or remove its project access.
        if db_task.owner_id != user_id:
            await require_project(db, db_task.project_id, user_id, "admin")
        if project_id is not None:
            await require_project(db, project_id, user_id, "write")

    before = db_task.__dict__.copy()
    await sync_task_patch(
        db, db_task, projects.get(project_id),
        project_changed=project_changed, status=update_data.get("status"),
    )

    for key, value in update_data.items():
        setattr(db_task, key, value)

    if db.is_modified(db_task, include_collections=False):
        changes = diff_task(before, db_task.__dict__, TRACKED_TASK_FIELDS)
        record_event(db, db_task, user_id, "updated", changes)


@router.delete("/tasks/{task_id}")
async def delete_task(
    task_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    db_task = await require_task(db, task_id, current_user.id, "write", lock=True)

    soft_delete_task(db, db_task, current_user.id)
    await db.commit()
    return {"ok": True}


# ---------------------------------------------------------------------------
# Task Labels, Assignees, Reminders
# ---------------------------------------------------------------------------


@router.get("/labels", response_model=List[LabelResponse])
async def get_labels(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    result = await db.execute(select(Label).where(Label.owner_id == current_user.id))
    return result.scalars().all()


@router.post("/labels", response_model=LabelResponse)
async def create_label(
    label: LabelCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    db_label = Label(**label.model_dump(), owner_id=current_user.id)
    db.add(db_label)
    await db.commit()
    await db.refresh(db_label)
    return db_label


@router.patch("/labels/{label_id}", response_model=LabelResponse)
async def update_label(
    label_id: int,
    payload: LabelUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    result = await db.execute(
        select(Label).where(Label.id == label_id, Label.owner_id == current_user.id)
    )
    db_label = result.scalars().first()
    if not db_label:
        raise HTTPException(status_code=404, detail="Label not found")

    for key, value in payload.model_dump(exclude_unset=True).items():
        setattr(db_label, key, value)

    await db.commit()
    await db.refresh(db_label)
    return db_label


@router.delete("/labels/{label_id}")
async def delete_label(
    label_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    result = await db.execute(
        select(Label).where(Label.id == label_id, Label.owner_id == current_user.id)
    )
    db_label = result.scalars().first()
    if not db_label:
        raise HTTPException(status_code=404, detail="Label not found")

    await db.delete(db_label)
    await db.commit()
    return {"ok": True}


@router.post("/tasks/{task_id}/labels", response_model=TaskResponse)
async def add_task_label(
    task_id: int,
    label_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    task = await require_task(db, task_id, current_user.id, "write", lock=True)
    await change_task_label(db, task, current_user.id, label_id, add=True)
    response = await _get_task_response(task_id, db, current_user)
    await db.commit()
    return response


@router.delete("/tasks/{task_id}/labels/{label_id}")
async def remove_task_label(
    task_id: int,
    label_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    task = await require_task(db, task_id, current_user.id, "write", lock=True)
    await change_task_label(db, task, current_user.id, label_id, add=False)
    await db.commit()
    return {"ok": True}


async def change_task_label(
    db: AsyncSession, task: Task, user_id: int, label_id: int, *, add: bool,
) -> None:
    label = await db.scalar(
        select(Label).where(Label.id == label_id, Label.owner_id == user_id)
        .with_for_update(read=True, key_share=True)
    )
    if label is None:
        raise HTTPException(status_code=404, detail="Label not found")

    labels = (await db.execute(
        select(TaskLabel, Label.title).join(Label).where(
            TaskLabel.task_id == task.id, Label.owner_id == user_id,
        ),
    )).all()
    task_label = next((link for link, _ in labels if link.label_id == label_id), None)
    before = sorted(title for _, title in labels)
    if add:
        if task_label is not None:
            return
        db.add(TaskLabel(task_id=task.id, label_id=label_id))
        after = sorted([*before, label.title])
    else:
        if task_label is None:
            raise HTTPException(status_code=404, detail="Task label not found")
        await db.delete(task_label)
        after = sorted(title for link, title in labels if link.label_id != label_id)

    record_event(
        db, task, user_id, "updated", {"labels": [before, after]},
    )


@router.post("/tasks/{task_id}/assignees", response_model=TaskAssigneeResponse)
async def add_task_assignee(
    task_id: int,
    payload: TaskAssigneeCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    await require_task(db, task_id, current_user.id, "write", lock=True)

    user_result = await db.execute(select(User).where(User.id == payload.user_id))
    if not user_result.scalars().first():
        raise HTTPException(status_code=404, detail="User not found")

    existing = await db.execute(
        select(TaskAssignee).where(
            TaskAssignee.task_id == task_id, TaskAssignee.user_id == payload.user_id
        )
    )
    if existing.scalars().first():
        raise HTTPException(status_code=409, detail="User already assigned")

    db_assignee = TaskAssignee(task_id=task_id, user_id=payload.user_id)
    db.add(db_assignee)
    await db.commit()
    return db_assignee


@router.delete("/tasks/{task_id}/assignees/{user_id}")
async def remove_task_assignee(
    task_id: int,
    user_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    await require_task(db, task_id, current_user.id, "write", lock=True)

    result = await db.execute(
        select(TaskAssignee).where(
            TaskAssignee.task_id == task_id, TaskAssignee.user_id == user_id
        )
    )
    db_assignee = result.scalars().first()
    if not db_assignee:
        raise HTTPException(status_code=404, detail="Task assignee not found")

    await db.delete(db_assignee)
    await db.commit()
    return {"ok": True}


@router.post("/tasks/{task_id}/reminders", response_model=TaskReminderResponse)
async def create_task_reminder(
    task_id: int,
    payload: TaskReminderCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    task = await require_task(db, task_id, current_user.id, "write", lock=True)
    db_reminder = insert_task_reminder(db, task, payload)
    await db.commit()
    await db.refresh(db_reminder)
    return db_reminder


def insert_task_reminder(db: AsyncSession, task: Task, payload: TaskReminderCreate) -> TaskReminder:
    reminder = TaskReminder(task_id=task.id, **payload.model_dump())
    db.add(reminder)
    return reminder


@router.get("/tasks/{task_id}/reminders", response_model=List[TaskReminderResponse])
async def get_task_reminders(
    task_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    await require_task(db, task_id, current_user.id, "read")

    result = await db.execute(
        select(TaskReminder).where(TaskReminder.task_id == task_id)
    )
    return result.scalars().all()


@router.put("/reminders/{reminder_id}", response_model=TaskReminderResponse)
async def update_task_reminder(
    reminder_id: int,
    payload: TaskReminderUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    result = await db.execute(
        select(TaskReminder)
        .join(Task, Task.id == TaskReminder.task_id)
        .where(TaskReminder.id == reminder_id, Task.deleted_at.is_(None))
    )
    db_reminder = result.scalars().first()
    if not db_reminder:
        raise HTTPException(status_code=404, detail="Reminder not found")

    await require_task(db, db_reminder.task_id, current_user.id, "write", lock=True)

    update_data = payload.model_dump(exclude_unset=True)
    for key, value in update_data.items():
        setattr(db_reminder, key, value)

    await db.commit()
    await db.refresh(db_reminder)
    return db_reminder


@router.delete("/reminders/{reminder_id}")
async def delete_task_reminder(
    reminder_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    result = await db.execute(
        select(TaskReminder)
        .join(Task, Task.id == TaskReminder.task_id)
        .where(TaskReminder.id == reminder_id, Task.deleted_at.is_(None))
    )
    db_reminder = result.scalars().first()
    if not db_reminder:
        raise HTTPException(status_code=404, detail="Reminder not found")

    await require_task(db, db_reminder.task_id, current_user.id, "write", lock=True)

    await db.delete(db_reminder)
    await db.commit()
    return {"ok": True}


@router.post("/tasks/{task_id}/subscription", response_model=TaskSubscriptionResponse)
async def subscribe_to_task(
    task_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    await require_task(db, task_id, current_user.id, "read", lock=True)

    existing = await db.execute(
        select(TaskSubscription).where(
            TaskSubscription.task_id == task_id,
            TaskSubscription.user_id == current_user.id,
        )
    )
    if not existing.scalars().first():
        db_subscription = TaskSubscription(task_id=task_id, user_id=current_user.id)
        db.add(db_subscription)
        await db.commit()

    return {"subscribed": True}


@router.delete("/tasks/{task_id}/subscription", response_model=TaskSubscriptionResponse)
async def unsubscribe_from_task(
    task_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    await require_task(db, task_id, current_user.id, "read", lock=True)

    result = await db.execute(
        select(TaskSubscription).where(
            TaskSubscription.task_id == task_id,
            TaskSubscription.user_id == current_user.id,
        )
    )
    db_subscription = result.scalars().first()
    if db_subscription:
        await db.delete(db_subscription)
        await db.commit()

    return {"subscribed": False}


# ---------------------------------------------------------------------------
# Projects
# ---------------------------------------------------------------------------


@router.get("/projects", response_model=List[ProjectResponse])
async def get_projects(
    include_archived: bool = False,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    query = select(Project).where(project_access_condition(current_user.id))
    if not include_archived:
        query = query.where(Project.archived_at.is_(None))
    return (await db.scalars(query)).all()


@router.get("/projects/{project_id}", response_model=ProjectResponse)
async def get_project(
    project_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return await require_project(db, project_id, current_user.id)


@router.post("/projects", response_model=ProjectResponse)
async def create_project(
    project: ProjectCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    try:
        db_project = await insert_project(db, project, current_user.id)
        await db.commit()
    except IntegrityError as exc:
        await db.rollback()
        raise HTTPException(
            status_code=409, detail="Project name already exists"
        ) from exc
    await db.refresh(db_project)
    return db_project


async def insert_project(db: AsyncSession, project: ProjectCreate, user_id: int) -> Project:
    db_project = Project(**project.model_dump(), owner_id=user_id)
    db.add(db_project)
    await db.flush()
    return db_project


@router.patch("/projects/{project_id}", response_model=ProjectResponse)
async def update_project(
    project_id: int,
    project: ProjectUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    update_data = project.model_dump(exclude_unset=True)
    archived = update_data.pop("archived", None)
    permission = "admin" if archived is not None else "write"
    db_project = await require_project(db, project_id, current_user.id, permission)

    if archived is not None:
        db_project = await lock_project(db, project_id)
        if archived and (
            db_project.is_persistent or db_project.name == "Inbox"
            or update_data.get("is_persistent") or update_data.get("name") == "Inbox"
        ):
            raise HTTPException(status_code=409, detail="Inbox project cannot be archived")
        db_project.archived_at = (db_project.archived_at or datetime.utcnow()) if archived else None

    for key, value in update_data.items():
        setattr(db_project, key, value)

    try:
        await db.commit()
    except IntegrityError as exc:
        await db.rollback()
        raise HTTPException(
            status_code=409, detail="Project name already exists"
        ) from exc
    await db.refresh(db_project)
    return db_project


@router.post("/projects/{project_id}/duplicate", response_model=ProjectResponse)
async def duplicate_project(
    project_id: int,
    payload: ProjectDuplicate | None = None,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    await require_project(db, project_id, current_user.id)
    source = await lock_project(db, project_id)
    title = payload.title if payload else None
    duplicate = await duplicate_project_with_tasks(db, source, current_user.id, title)
    await db.commit()
    return duplicate


@router.delete("/projects/{project_id}")
async def delete_project(
    project_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    user_id = current_user.id
    row = (await db.execute(
        select(Project, project_access_condition(user_id, "admin"))
        .where(Project.id == project_id).with_for_update(of=Project),
    )).one_or_none()
    if row is None:
        raise HTTPException(status_code=404, detail="Project not found")
    project, can_admin = row
    if not can_admin:
        raise HTTPException(status_code=403, detail="Project admin permission required")
    if project.is_persistent or project.name == "Inbox":
        raise HTTPException(status_code=409, detail="Inbox project cannot be deleted")

    tasks = (await db.scalars(
        select(Task).where(Task.project_id == project_id).order_by(Task.id)
        .with_for_update(key_share=True),
    )).all()
    active_tasks = [task for task in tasks if task.deleted_at is None]
    if active_tasks and project.archived_at is None:
        raise HTTPException(status_code=409, detail="Archive the project before deleting it")

    if tasks:
        owner_ids = {task.owner_id if task.owner_id is not None else user_id for task in tasks}
        inboxes = {
            owner_id: await _get_or_create_inbox_project(db, owner_id)
            for owner_id in sorted(owner_ids)
        }
        for task in active_tasks:
            soft_delete_task(db, task, user_id)
        # Move trash to the destination Inbox and clear bucket references before deleting the source project.
        for task in tasks:
            owner_id = task.owner_id if task.owner_id is not None else user_id
            task.project_id = inboxes[owner_id].id
            task.bucket_id = None
            task.kanban_position = None
        await db.flush()

    await db.delete(project)
    await db.commit()
    return {"ok": True, "trashed_tasks": len(active_tasks)}


# ---------------------------------------------------------------------------
# Teams & Sharing
# ---------------------------------------------------------------------------


@router.get("/teams", response_model=List[TeamResponse])
async def get_teams(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    result = await db.execute(
        select(Team).where(visible_team_condition(current_user.id))
    )
    return result.scalars().all()


@router.post("/teams", response_model=TeamResponse)
async def create_team(
    payload: TeamCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    db_team = Team(**payload.model_dump(), owner_id=current_user.id)
    db.add(db_team)
    await db.commit()
    await db.refresh(db_team)
    return db_team


@router.get("/teams/{team_id}/members", response_model=List[TeamMemberResponse])
async def get_team_members(
    team_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    await require_team(db, team_id, current_user.id)
    result = await db.execute(select(TeamMember).where(TeamMember.team_id == team_id))
    return result.scalars().all()


@router.post("/teams/{team_id}/members", response_model=TeamMemberResponse)
async def add_team_member(
    team_id: int,
    payload: TeamMemberCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    await require_team(db, team_id, current_user.id, manage=True)

    # Verify target user exists
    user_result = await db.execute(select(User).where(User.id == payload.user_id))
    if not user_result.scalars().first():
        raise HTTPException(status_code=404, detail="User not found")

    existing = await db.execute(
        select(TeamMember).where(
            TeamMember.team_id == team_id,
            TeamMember.user_id == payload.user_id,
        )
    )
    if existing.scalars().first():
        raise HTTPException(status_code=409, detail="Member already in team")

    db_member = TeamMember(team_id=team_id, **payload.model_dump())
    db.add(db_member)
    await db.commit()
    await db.refresh(db_member)
    return db_member


@router.patch("/teams/{team_id}/members/{member_id}", response_model=TeamMemberResponse)
async def update_team_member(
    team_id: int,
    member_id: int,
    payload: TeamMemberUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    await require_team(db, team_id, current_user.id, manage=True)

    result = await db.execute(
        select(TeamMember).where(
            TeamMember.team_id == team_id,
            TeamMember.id == member_id,
        )
    )
    db_member = result.scalars().first()
    if not db_member:
        raise HTTPException(status_code=404, detail="Team member not found")

    db_member.is_team_admin = payload.is_team_admin
    await db.commit()
    await db.refresh(db_member)
    return db_member


@router.delete("/teams/{team_id}/members/{member_id}")
async def delete_team_member(
    team_id: int,
    member_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    await require_team(db, team_id, current_user.id, manage=True)

    result = await db.execute(
        select(TeamMember).where(
            TeamMember.team_id == team_id,
            TeamMember.id == member_id,
        )
    )
    db_member = result.scalars().first()
    if not db_member:
        raise HTTPException(status_code=404, detail="Team member not found")

    await db.delete(db_member)
    await db.commit()
    return {"ok": True}


@router.post(
    "/projects/{project_id}/shares/users", response_model=ProjectUserShareResponse
)
async def upsert_project_user_share(
    project_id: int,
    payload: ProjectUserShareCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    await require_project(db, project_id, current_user.id, "admin")

    # Verify target user exists
    user_result = await db.execute(select(User).where(User.id == payload.user_id))
    if not user_result.scalars().first():
        raise HTTPException(status_code=404, detail="User not found")

    share_result = await db.execute(
        select(ProjectUserShare).where(
            ProjectUserShare.project_id == project_id,
            ProjectUserShare.user_id == payload.user_id,
        )
    )
    db_share = share_result.scalars().first()
    if db_share:
        db_share.permission = payload.permission.value
    else:
        db_share = ProjectUserShare(
            project_id=project_id,
            user_id=payload.user_id,
            permission=payload.permission.value,
        )
        db.add(db_share)

    await db.commit()
    await db.refresh(db_share)
    return db_share


@router.post(
    "/projects/{project_id}/shares/teams", response_model=ProjectTeamShareResponse
)
async def upsert_project_team_share(
    project_id: int,
    payload: ProjectTeamShareCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    await require_project(db, project_id, current_user.id, "admin")

    await require_team(db, payload.team_id, current_user.id)

    share_result = await db.execute(
        select(ProjectTeamShare).where(
            ProjectTeamShare.project_id == project_id,
            ProjectTeamShare.team_id == payload.team_id,
        )
    )
    db_share = share_result.scalars().first()
    if db_share:
        db_share.permission = payload.permission.value
    else:
        db_share = ProjectTeamShare(
            project_id=project_id,
            team_id=payload.team_id,
            permission=payload.permission.value,
        )
        db.add(db_share)

    await db.commit()
    await db.refresh(db_share)
    return db_share


@router.get("/projects/{project_id}/shares", response_model=ProjectSharesResponse)
async def get_project_shares(
    project_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    await require_project(db, project_id, current_user.id, "admin")

    user_result = await db.execute(
        select(ProjectUserShare).where(ProjectUserShare.project_id == project_id)
    )
    team_result = await db.execute(
        select(ProjectTeamShare).where(ProjectTeamShare.project_id == project_id)
    )

    return ProjectSharesResponse(
        users=list(user_result.scalars().all()),
        teams=list(team_result.scalars().all()),
    )


# ---------------------------------------------------------------------------
# Users lookup (for team member selection in UI)
# ---------------------------------------------------------------------------


@router.get("/users", response_model=List[dict])
async def list_users(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    result = await db.execute(select(User.id, User.username, User.email))
    rows = result.all()
    return [{"id": r.id, "username": r.username, "email": r.email} for r in rows]


# ---------------------------------------------------------------------------
# Ingestion & AI
# ---------------------------------------------------------------------------


@router.post("/ingest/text", response_model=DraftResponse)
async def ingest_text(
    payload: TextIngestRequest,
    current_user: User = Depends(get_current_user),
):
    try:
        return await parse_brain_dump(payload.text, timezone_name=current_user.timezone)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/ingest/voice", response_model=DraftResponse)
async def ingest_voice(
    file: UploadFile = File(...),
    current_user: User = Depends(get_current_user),
):
    transcribed_text = await transcribe_upload(file)
    try:
        if not transcribed_text:
            return DraftResponse(
                tasks=[], summary="No text transcribed from the audio."
            )

        draft_response = await parse_brain_dump(transcribed_text, timezone_name=current_user.timezone)
        if draft_response.summary:
            draft_response.summary = (
                f"Transcribed: '{transcribed_text}'\n{draft_response.summary}"
            )
        else:
            draft_response.summary = f"Transcribed: '{transcribed_text}'"
        return draft_response

    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


async def transcribe_upload(file: UploadFile) -> str:
    if not file:
        raise HTTPException(status_code=400, detail="No file uploaded")

    content = await file.read()
    if not content:
        raise HTTPException(status_code=400, detail="Empty file")

    try:
        return await transcribe_audio(content, file.filename)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))
