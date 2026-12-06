from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from backend.db import get_db
from backend.models import User
from backend.schemas import TaskRelationCreate, TaskRelationsResponse
from backend.services.auth_service import get_current_user
from backend.services.relation_service import (
    add_task_relation, get_task_relations, remove_task_relation, require_relation_task,
)


router = APIRouter(prefix="/tasks/{task_id}/relations", tags=["relations"])


@router.get("", response_model=TaskRelationsResponse)
async def list_relations(
    task_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    await require_relation_task(db, task_id, current_user.id)
    return await get_task_relations(db, task_id, current_user.id)


@router.post("", response_model=TaskRelationsResponse)
async def create_relation(
    task_id: int,
    payload: TaskRelationCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    await add_task_relation(db, task_id, payload.other_task_id, payload.kind, current_user.id)
    response = await get_task_relations(db, task_id, current_user.id)
    await db.commit()
    return response


@router.delete("/{relation_id}", response_model=TaskRelationsResponse)
async def delete_relation(
    task_id: int,
    relation_id: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    await remove_task_relation(db, task_id, relation_id, current_user.id)
    response = await get_task_relations(db, task_id, current_user.id)
    await db.commit()
    return response
