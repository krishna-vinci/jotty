from collections import defaultdict

from fastapi import HTTPException
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from backend.models import KanbanBucket, Project, Task
from backend.permissions import task_access_condition, trashed_task_access_condition
from backend.schemas import TaskStatus


POSITION_STEP = 1024


async def _lock_projects(db: AsyncSession, *project_ids: int | None) -> dict[int, Project]:
    ids = {project_id for project_id in project_ids if project_id is not None}
    if not ids:
        return {}
    # Serialize board changes while allowing foreign-key checks on these projects.
    projects = await db.scalars(
        select(Project).where(Project.id.in_(ids)).order_by(Project.id)
        .with_for_update(key_share=True).execution_options(populate_existing=True)
    )
    return {project.id: project for project in projects}


async def lock_project(db: AsyncSession, project_id: int) -> Project:
    projects = await _lock_projects(db, project_id)
    if project_id not in projects:
        raise HTTPException(status_code=404, detail="Project not found")
    return projects[project_id]


async def lock_task_projects(
    db: AsyncSession, task: Task, user_id: int, destination_id: int | None = None,
    *, trashed: bool = False,
) -> dict[int, Project]:
    task_id, project_id = task.id, task.project_id
    access = trashed_task_access_condition(user_id) if trashed else task_access_condition(user_id, "write")
    while True:
        # Board writes lock the project before changing tasks. Release the locks
        # and retry if another request moved this task before we acquired them.
        async with db.begin_nested() as savepoint:
            projects = await _lock_projects(db, project_id, destination_id)
            current_task = await db.scalar(
                select(Task).where(Task.id == task_id, access).with_for_update(key_share=True)
                .execution_options(populate_existing=True)
            )
            if current_task is None:
                raise HTTPException(status_code=404, detail="Task not found")
            if current_task.project_id == project_id:
                return projects
            project_id = current_task.project_id
            await savepoint.rollback()


async def list_buckets(db: AsyncSession, project_id: int) -> list[KanbanBucket]:
    buckets = await db.scalars(
        select(KanbanBucket).where(KanbanBucket.project_id == project_id)
        .order_by(KanbanBucket.position, KanbanBucket.id)
    )
    return list(buckets)


async def prepare_board(
    db: AsyncSession, project: Project, *, place_unbucketed: bool = False,
) -> list[KanbanBucket]:
    buckets = await list_buckets(db, project.id)
    if not buckets:
        default, doing, done = [
            KanbanBucket(project_id=project.id, title=title, position=index * POSITION_STEP)
            for index, title in enumerate(("To Do", "Doing", "Done"), start=1)
        ]
        db.add_all([default, doing, done])
        await db.flush()
        project.kanban_default_bucket_id = default.id
        project.kanban_done_bucket_id = done.id
        buckets = await list_buckets(db, project.id)
        place_unbucketed = True

    if place_unbucketed:
        await _place_unbucketed_tasks(db, project, buckets)
    return buckets


async def _place_unbucketed_tasks(
    db: AsyncSession, project: Project, buckets: list[KanbanBucket],
) -> None:
    bucket_ids = [bucket.id for bucket in buckets]
    tasks = await db.scalars(
        select(Task).where(
            Task.project_id == project.id,
            Task.deleted_at.is_(None),
            or_(Task.bucket_id.is_(None), Task.bucket_id.not_in(bucket_ids)),
        ).order_by(Task.id)
    )
    tasks_by_bucket = defaultdict(list)
    for task in tasks:
        bucket_id = project.kanban_default_bucket_id
        if task.status == TaskStatus.COMPLETED and project.kanban_done_bucket_id is not None:
            bucket_id = project.kanban_done_bucket_id
        if bucket_id is not None:
            tasks_by_bucket[bucket_id].append(task)

    for bucket_id, bucket_tasks in tasks_by_bucket.items():
        await append_tasks(db, project.id, bucket_id, bucket_tasks)


async def append_tasks(
    db: AsyncSession, project_id: int, bucket_id: int, tasks: list[Task],
) -> None:
    if not tasks:
        return
    last_position = await db.scalar(
        select(func.max(Task.kanban_position)).where(
            Task.project_id == project_id, Task.bucket_id == bucket_id,
            Task.deleted_at.is_(None),
        )
    )
    position = last_position if last_position is not None else 0
    for task in tasks:
        position += POSITION_STEP
        task.bucket_id = bucket_id
        task.kanban_position = position


async def place_in_default(db: AsyncSession, task: Task, project: Project | None) -> None:
    if project is None or project.kanban_default_bucket_id is None:
        task.bucket_id = None
        task.kanban_position = None
    else:
        await append_tasks(db, project.id, project.kanban_default_bucket_id, [task])


async def sync_task_patch(
    db: AsyncSession, task: Task, project: Project | None, *,
    project_changed: bool, status: TaskStatus | None,
) -> None:
    if project_changed:
        await place_in_default(db, task, project)
    elif project is not None and project.kanban_done_bucket_id is not None:
        done_id = project.kanban_done_bucket_id
        if status == TaskStatus.COMPLETED and task.bucket_id != done_id:
            await append_tasks(db, project.id, done_id, [task])
        elif (
            status == TaskStatus.PENDING and task.status == TaskStatus.COMPLETED
            and task.bucket_id == done_id and project.kanban_default_bucket_id != done_id
        ):
            await place_in_default(db, task, project)


async def move_task(
    db: AsyncSession, task: Task, bucket: KanbanBucket, position: float, project: Project,
) -> None:
    if task.bucket_id != bucket.id and bucket.limit > 0:
        count = await db.scalar(
            select(func.count()).select_from(Task).where(
                Task.project_id == bucket.project_id, Task.bucket_id == bucket.id,
                Task.deleted_at.is_(None),
            )
        )
        if count >= bucket.limit:
            raise HTTPException(status_code=409, detail="Bucket limit reached")

    done_id = project.kanban_done_bucket_id
    if bucket.id == done_id:
        task.status = TaskStatus.COMPLETED
    elif done_id is not None and task.bucket_id == done_id:
        task.status = TaskStatus.PENDING
    task.bucket_id = bucket.id
    task.kanban_position = position
