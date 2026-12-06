from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import case, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from backend.api import literal_search_pattern, serialize_tasks, task_response_query
from backend.db import get_db
from backend.models import Label, Project, Task, User
from backend.permissions import project_access_condition, task_access_condition
from backend.schemas import SearchResponse, TaskStatus
from backend.services.auth_service import get_current_user


router = APIRouter(tags=["search"])


@router.get("/search", response_model=SearchResponse)
async def search(
    q: str,
    limit: int = Query(default=20, ge=1, le=50),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    query = q.strip()
    if not 1 <= len(query) <= 200:
        raise HTTPException(status_code=422, detail="q must contain 1 to 200 characters after trimming")

    user_id = current_user.id
    pattern = literal_search_pattern(query)
    tasks = await db.scalars(
        task_response_query().where(
            task_access_condition(user_id),
            or_(Task.content.ilike(pattern, escape="!"), Task.description.ilike(pattern, escape="!")),
        ).order_by(
            case((Task.status == TaskStatus.PENDING, 0), else_=1),
            Task.updated_at.desc().nulls_last(), Task.id.desc(),
        ).limit(limit),
    )
    projects = await db.scalars(
        select(Project).where(
            project_access_condition(user_id), Project.archived_at.is_(None),
            Project.name.ilike(pattern, escape="!"),
        ).order_by(Project.name, Project.id).limit(limit),
    )
    labels = await db.scalars(
        select(Label).where(Label.owner_id == user_id, Label.title.ilike(pattern, escape="!"))
        .order_by(Label.title, Label.id).limit(limit),
    )
    return {
        "tasks": await serialize_tasks(tasks.all(), db, user_id),
        "projects": projects.all(),
        "labels": labels.all(),
    }
