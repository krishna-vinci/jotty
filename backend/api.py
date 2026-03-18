from fastapi import APIRouter, Depends, HTTPException, UploadFile, File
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
    TaskCreate,
    TaskResponse,
    TaskUpdate,
    ProjectCreate,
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
from backend.services.recurrence import format_repeat_rule, parse_repeat_rule

router = APIRouter()


async def _get_or_create_inbox_project(db: AsyncSession, current_user: User) -> Project:
    result = await db.execute(
        select(Project).where(
            Project.name == "Inbox",
            Project.owner_id == current_user.id,
        )
    )
    inbox_project = result.scalars().first()
    if inbox_project:
        return inbox_project

    inbox_project = Project(
        name="Inbox",
        description="Default project for unassigned tasks",
        is_persistent=True,
        owner_id=current_user.id,
    )
    db.add(inbox_project)

    try:
        await db.flush()
    except IntegrityError:
        await db.rollback()
        result = await db.execute(
            select(Project).where(
                Project.name == "Inbox",
                Project.owner_id == current_user.id,
            )
        )
        inbox_project = result.scalars().first()
        if inbox_project:
            return inbox_project
        raise HTTPException(status_code=409, detail="Could not create Inbox project")

    return inbox_project


async def _get_task_response(task_id: int, db: AsyncSession, current_user: User):
    query = (
        select(Task)
        .options(
            selectinload(Task.labels).selectinload(TaskLabel.label),
            selectinload(Task.assignees),
            selectinload(Task.reminders),
            selectinload(Task.subscriptions),
        )
        .where(Task.id == task_id)
    )
    result = await db.execute(query)
    task = result.scalars().first()
    if not task:
        return None

    task_dict = task.__dict__.copy()
    task_dict["labels"] = [tl.label for tl in task.labels if tl.label]
    task_dict["assignees"] = list(task.assignees)
    task_dict["reminders"] = list(task.reminders)
    task_dict["repeat_rule"] = format_repeat_rule(task.repeat_after, task.repeat_mode)
    task_dict["is_subscribed"] = any(
        subscription.user_id == current_user.id for subscription in task.subscriptions
    )
    return task_dict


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
    query = select(Task).options(
        selectinload(Task.labels).selectinload(TaskLabel.label),
        selectinload(Task.assignees),
        selectinload(Task.reminders),
        selectinload(Task.subscriptions),
    )
    query = query.where(Task.owner_id == current_user.id)
    if favorite:
        query = query.where(Task.is_favorite == True)
    if project_id is not None:
        query = query.where(Task.project_id == project_id)
    result = await db.execute(query)

    tasks = []
    for t in result.scalars().all():
        task_dict = t.__dict__.copy()
        task_dict["labels"] = [tl.label for tl in t.labels if tl.label]
        task_dict["assignees"] = list(t.assignees)
        task_dict["reminders"] = list(t.reminders)
        task_dict["repeat_rule"] = format_repeat_rule(t.repeat_after, t.repeat_mode)
        task_dict["is_subscribed"] = any(
            subscription.user_id == current_user.id for subscription in t.subscriptions
        )
        tasks.append(task_dict)

    return tasks


@router.get("/tasks/{task_id}", response_model=TaskResponse)
async def get_task(
    task_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    result = await db.execute(
        select(Task.id).where(Task.id == task_id, Task.owner_id == current_user.id)
    )
    if not result.first():
        raise HTTPException(status_code=404, detail="Task not found")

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
    try:
        repeat_after, repeat_mode, _ = parse_repeat_rule(task.repeat_rule)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    if task.project_id is None:
        inbox_project = await _get_or_create_inbox_project(db, current_user)
        task.project_id = inbox_project.id
    else:
        result = await db.execute(
            select(Project).where(
                Project.id == task.project_id,
                Project.owner_id == current_user.id,
            )
        )
        project = result.scalars().first()
        if not project:
            raise HTTPException(status_code=404, detail="Project not found")

    task_data = task.model_dump(exclude={"repeat_rule"})
    task_data["repeat_after"] = repeat_after
    if repeat_mode is not None:
        task_data["repeat_mode"] = repeat_mode

    db_task = Task(**task_data, owner_id=current_user.id)
    db.add(db_task)
    await db.commit()
    await db.refresh(db_task)
    return await _get_task_response(db_task.id, db, current_user)


@router.patch("/tasks/{task_id}", response_model=TaskResponse)
async def update_task(
    task_id: int,
    task: TaskUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    result = await db.execute(
        select(Task).where(Task.id == task_id, Task.owner_id == current_user.id)
    )
    db_task = result.scalars().first()
    if not db_task:
        raise HTTPException(status_code=404, detail="Task not found")

    update_data = task.model_dump(exclude_unset=True)
    if "repeat_rule" in update_data:
        try:
            repeat_after, repeat_mode, _ = parse_repeat_rule(
                update_data.pop("repeat_rule")
            )
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        update_data["repeat_after"] = repeat_after
        update_data["repeat_mode"] = repeat_mode if repeat_mode is not None else 0

    if "project_id" in update_data and update_data["project_id"] is not None:
        result = await db.execute(
            select(Project).where(
                Project.id == update_data["project_id"],
                Project.owner_id == current_user.id,
            )
        )
        project = result.scalars().first()
        if not project:
            raise HTTPException(status_code=404, detail="Project not found")

    for key, value in update_data.items():
        setattr(db_task, key, value)

    await db.commit()
    await db.refresh(db_task)
    return await _get_task_response(db_task.id, db, current_user)


@router.delete("/tasks/{task_id}")
async def delete_task(
    task_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    result = await db.execute(
        select(Task).where(Task.id == task_id, Task.owner_id == current_user.id)
    )
    db_task = result.scalars().first()
    if not db_task:
        raise HTTPException(status_code=404, detail="Task not found")

    await db.delete(db_task)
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
    task_result = await db.execute(
        select(Task).where(Task.id == task_id, Task.owner_id == current_user.id)
    )
    db_task = task_result.scalars().first()
    if not db_task:
        raise HTTPException(status_code=404, detail="Task not found")

    label_result = await db.execute(
        select(Label).where(Label.id == label_id, Label.owner_id == current_user.id)
    )
    db_label = label_result.scalars().first()
    if not db_label:
        raise HTTPException(status_code=404, detail="Label not found")

    existing = await db.execute(
        select(TaskLabel).where(
            TaskLabel.task_id == task_id, TaskLabel.label_id == label_id
        )
    )
    if not existing.scalars().first():
        task_label = TaskLabel(task_id=task_id, label_id=label_id)
        db.add(task_label)
        await db.commit()

    # Re-fetch task with relationships
    query = (
        select(Task)
        .options(
            selectinload(Task.labels).selectinload(TaskLabel.label),
            selectinload(Task.assignees),
            selectinload(Task.reminders),
            selectinload(Task.subscriptions),
        )
        .where(Task.id == task_id)
    )
    result = await db.execute(query)
    t = result.scalars().first()
    task_dict = t.__dict__.copy()
    task_dict["labels"] = [tl.label for tl in t.labels if tl.label]
    task_dict["assignees"] = list(t.assignees)
    task_dict["reminders"] = list(t.reminders)
    task_dict["repeat_rule"] = format_repeat_rule(t.repeat_after, t.repeat_mode)
    task_dict["is_subscribed"] = any(
        subscription.user_id == current_user.id for subscription in t.subscriptions
    )
    return task_dict


@router.delete("/tasks/{task_id}/labels/{label_id}")
async def remove_task_label(
    task_id: int,
    label_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    result = await db.execute(
        select(TaskLabel).where(
            TaskLabel.task_id == task_id, TaskLabel.label_id == label_id
        )
    )
    db_task_label = result.scalars().first()
    if not db_task_label:
        raise HTTPException(status_code=404, detail="Task label not found")

    task_result = await db.execute(
        select(Task).where(Task.id == task_id, Task.owner_id == current_user.id)
    )
    if not task_result.scalars().first():
        raise HTTPException(status_code=404, detail="Task not found")

    await db.delete(db_task_label)
    await db.commit()
    return {"ok": True}


@router.post("/tasks/{task_id}/assignees", response_model=TaskAssigneeResponse)
async def add_task_assignee(
    task_id: int,
    payload: TaskAssigneeCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    task_result = await db.execute(select(Task).where(Task.id == task_id))
    if not task_result.scalars().first():
        raise HTTPException(status_code=404, detail="Task not found")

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
    task_result = await db.execute(
        select(Task).where(Task.id == task_id, Task.owner_id == current_user.id)
    )
    if not task_result.scalars().first():
        raise HTTPException(status_code=404, detail="Task not found")

    db_reminder = TaskReminder(task_id=task_id, **payload.model_dump())
    db.add(db_reminder)
    await db.commit()
    await db.refresh(db_reminder)
    return db_reminder


@router.get("/tasks/{task_id}/reminders", response_model=List[TaskReminderResponse])
async def get_task_reminders(
    task_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    task_result = await db.execute(
        select(Task).where(Task.id == task_id, Task.owner_id == current_user.id)
    )
    if not task_result.scalars().first():
        raise HTTPException(status_code=404, detail="Task not found")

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
        .where(TaskReminder.id == reminder_id, Task.owner_id == current_user.id)
    )
    db_reminder = result.scalars().first()
    if not db_reminder:
        raise HTTPException(status_code=404, detail="Reminder not found")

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
        .where(TaskReminder.id == reminder_id, Task.owner_id == current_user.id)
    )
    db_reminder = result.scalars().first()
    if not db_reminder:
        raise HTTPException(status_code=404, detail="Reminder not found")

    await db.delete(db_reminder)
    await db.commit()
    return {"ok": True}


@router.post("/tasks/{task_id}/subscription", response_model=TaskSubscriptionResponse)
async def subscribe_to_task(
    task_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    task_result = await db.execute(
        select(Task).where(Task.id == task_id, Task.owner_id == current_user.id)
    )
    if not task_result.scalars().first():
        raise HTTPException(status_code=404, detail="Task not found")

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
    task_result = await db.execute(
        select(Task).where(Task.id == task_id, Task.owner_id == current_user.id)
    )
    if not task_result.scalars().first():
        raise HTTPException(status_code=404, detail="Task not found")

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
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    result = await db.execute(
        select(Project).where(Project.owner_id == current_user.id)
    )
    return result.scalars().all()


@router.get("/projects/{project_id}", response_model=ProjectResponse)
async def get_project(
    project_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    result = await db.execute(
        select(Project).where(
            Project.id == project_id,
            Project.owner_id == current_user.id,
        )
    )
    project = result.scalars().first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    return project


@router.post("/projects", response_model=ProjectResponse)
async def create_project(
    project: ProjectCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    db_project = Project(**project.model_dump(), owner_id=current_user.id)
    db.add(db_project)
    try:
        await db.commit()
    except IntegrityError as exc:
        await db.rollback()
        raise HTTPException(
            status_code=409, detail="Project name already exists"
        ) from exc
    await db.refresh(db_project)
    return db_project


@router.patch("/projects/{project_id}", response_model=ProjectResponse)
async def update_project(
    project_id: int,
    project: ProjectUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    result = await db.execute(
        select(Project).where(
            Project.id == project_id, Project.owner_id == current_user.id
        )
    )
    db_project = result.scalars().first()
    if not db_project:
        raise HTTPException(status_code=404, detail="Project not found")

    update_data = project.model_dump(exclude_unset=True)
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


# ---------------------------------------------------------------------------
# Teams & Sharing
# ---------------------------------------------------------------------------


@router.get("/teams", response_model=List[TeamResponse])
async def get_teams(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    result = await db.execute(select(Team))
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


@router.post("/teams/{team_id}/members", response_model=TeamMemberResponse)
async def add_team_member(
    team_id: int,
    payload: TeamMemberCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    team_result = await db.execute(select(Team).where(Team.id == team_id))
    db_team = team_result.scalars().first()
    if not db_team:
        raise HTTPException(status_code=404, detail="Team not found")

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
    project_result = await db.execute(select(Project).where(Project.id == project_id))
    if not project_result.scalars().first():
        raise HTTPException(status_code=404, detail="Project not found")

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
    project_result = await db.execute(select(Project).where(Project.id == project_id))
    if not project_result.scalars().first():
        raise HTTPException(status_code=404, detail="Project not found")

    team_result = await db.execute(select(Team).where(Team.id == payload.team_id))
    if not team_result.scalars().first():
        raise HTTPException(status_code=404, detail="Team not found")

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
    project_result = await db.execute(select(Project).where(Project.id == project_id))
    if not project_result.scalars().first():
        raise HTTPException(status_code=404, detail="Project not found")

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
        return await parse_brain_dump(payload.text)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/ingest/voice", response_model=DraftResponse)
async def ingest_voice(
    file: UploadFile = File(...),
    current_user: User = Depends(get_current_user),
):
    if not file:
        raise HTTPException(status_code=400, detail="No file uploaded")

    content = await file.read()
    if not content:
        raise HTTPException(status_code=400, detail="Empty file")

    try:
        transcribed_text = await transcribe_audio(content, file.filename)
        if not transcribed_text:
            return DraftResponse(
                tasks=[], summary="No text transcribed from the audio."
            )

        draft_response = await parse_brain_dump(transcribed_text)
        if draft_response.summary:
            draft_response.summary = (
                f"Transcribed: '{transcribed_text}'\n{draft_response.summary}"
            )
        else:
            draft_response.summary = f"Transcribed: '{transcribed_text}'"
        return draft_response

    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))
