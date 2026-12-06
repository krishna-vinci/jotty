from itertools import count

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from backend.models import KanbanBucket, Label, Project, Task, TaskLabel
from backend.services.kanban_service import list_buckets
from backend.services.task_events import record_event


MAX_DUPLICATE_TASKS = 1000


async def duplicate_project_with_tasks(
    db: AsyncSession, source: Project, user_id: int, title: str | None,
) -> Project:
    tasks = (await db.scalars(
        select(Task).where(Task.project_id == source.id, Task.deleted_at.is_(None))
        .order_by(Task.id).limit(MAX_DUPLICATE_TASKS + 1),
    )).all()
    if len(tasks) > MAX_DUPLICATE_TASKS:
        raise HTTPException(status_code=409, detail="Cannot duplicate a project with more than 1000 tasks")

    base_title = title or f"{source.name} (copy)"
    for suffix in count(1):
        name = base_title if suffix == 1 else f"{base_title} {suffix}"
        project = await db.scalar(
            insert(Project).values(
                name=name, owner_id=user_id, description=source.description,
                prompt=source.prompt, color=source.color,
            ).on_conflict_do_nothing(constraint="uq_projects_owner_name").returning(Project),
        )
        if project is not None:
            break

    buckets = {
        bucket.id: KanbanBucket(
            project_id=project.id, title=bucket.title, position=bucket.position, limit=bucket.limit,
        )
        for bucket in await list_buckets(db, source.id)
    }
    db.add_all(buckets.values())
    await db.flush()
    bucket_ids = {source_id: bucket.id for source_id, bucket in buckets.items()}
    project.kanban_default_bucket_id = bucket_ids.get(source.kanban_default_bucket_id)
    project.kanban_done_bucket_id = bucket_ids.get(source.kanban_done_bucket_id)

    # Copies start without task relations, including relations within the source project.
    task_copies = {
        task.id: Task(
            content=task.content, description=task.description, status=task.status,
            priority=task.priority, start_date=task.start_date, end_date=task.end_date,
            due_date=task.due_date, repeat_after=task.repeat_after, repeat_mode=task.repeat_mode,
            tags=task.tags, is_favorite=False, project_id=project.id, owner_id=user_id,
            bucket_id=bucket_ids.get(task.bucket_id), kanban_position=task.kanban_position,
        )
        for task in tasks
    }
    db.add_all(task_copies.values())
    await db.flush()

    if task_copies:
        labels = await db.execute(
            select(TaskLabel.task_id, TaskLabel.label_id).join(Label)
            .where(TaskLabel.task_id.in_(task_copies), Label.owner_id == user_id)
            .with_for_update(of=Label, read=True, key_share=True),
        )
        db.add_all(
            TaskLabel(task_id=task_copies[task_id].id, label_id=label_id)
            for task_id, label_id in labels
        )
        for task in task_copies.values():
            record_event(db, task, user_id, "created", {})

    return project
