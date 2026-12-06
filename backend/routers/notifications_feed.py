from datetime import datetime

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, select, true
from sqlalchemy.ext.asyncio import AsyncSession

from backend.db import get_db
from backend.models import NotificationEvent, Task, User
from backend.schemas import NotificationFeedItem, NotificationFeedResponse
from backend.services.auth_service import get_current_user


router = APIRouter(prefix="/notifications", tags=["notifications"])


@router.get("", response_model=NotificationFeedResponse)
async def get_notifications(
    limit: int = Query(default=30, ge=1, le=100),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    seen_at = current_user.notifications_seen_at
    unread = true() if seen_at is None else NotificationEvent.created_at > seen_at
    rows = (await db.execute(
        select(
            NotificationEvent.id, NotificationEvent.kind, NotificationEvent.task_id,
            Task.content.label("task_title"), NotificationEvent.created_at, unread.label("unread"),
            func.count().filter(unread).over().label("unread_count"),
        ).join(Task, Task.id == NotificationEvent.task_id)
        .where(NotificationEvent.user_id == current_user.id, Task.deleted_at.is_(None))
        .order_by(NotificationEvent.created_at.desc(), NotificationEvent.id.desc()).limit(limit),
    )).mappings().all()
    return NotificationFeedResponse(
        items=[NotificationFeedItem.model_validate(row) for row in rows],
        unread_count=rows[0]["unread_count"] if rows else 0,
    )


@router.post("/seen")
async def mark_notifications_seen(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    await db.refresh(current_user, attribute_names=["notifications_seen_at"], with_for_update={"key_share": True})
    current_user.notifications_seen_at = datetime.utcnow()
    await db.commit()
    return {"ok": True}
