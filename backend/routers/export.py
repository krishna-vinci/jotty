from datetime import datetime
from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import JSONResponse
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.future import select
from typing import List
import json

from backend.db import get_db
from backend.models import Task, Project, User, UserBackupSnapshot
from backend.schemas import BackupSnapshotResponse
from backend.services.auth_service import get_current_user

router = APIRouter(prefix="/export", tags=["export"])

MAX_SNAPSHOTS = 7


async def _build_user_data(user_id: int, db: AsyncSession) -> dict:
    """Collect all projects and tasks owned by the user into a dict."""
    projects_result = await db.execute(
        select(Project).where(Project.owner_id == user_id)
    )
    projects = projects_result.scalars().all()

    tasks_result = await db.execute(
        select(Task).where(Task.owner_id == user_id, Task.deleted_at.is_(None))
    )
    tasks = tasks_result.scalars().all()

    return {
        "exported_at": datetime.utcnow().isoformat(),
        "projects": [
            {
                "id": p.id,
                "name": p.name,
                "description": p.description,
                "is_persistent": p.is_persistent,
                "created_at": p.created_at.isoformat() if p.created_at else None,
            }
            for p in projects
        ],
        "tasks": [
            {
                "id": t.id,
                "content": t.content,
                "status": t.status,
                "project_id": t.project_id,
                "tags": t.tags or [],
                "is_favorite": t.is_favorite,
                "priority": t.priority,
                "due_date": t.due_date.isoformat() if t.due_date else None,
                "repeat_after": t.repeat_after,
                "repeat_mode": t.repeat_mode,
                "start_date": t.start_date.isoformat() if t.start_date else None,
                "end_date": t.end_date.isoformat() if t.end_date else None,
                "created_at": t.created_at.isoformat() if t.created_at else None,
                "updated_at": t.updated_at.isoformat() if t.updated_at else None,
            }
            for t in tasks
        ],
    }


@router.get("/json")
async def export_json(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Download all user data as JSON."""
    data = await _build_user_data(current_user.id, db)
    filename = f"jotty-export-{datetime.utcnow().strftime('%Y%m%d-%H%M%S')}.json"
    return JSONResponse(
        content=data,
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.get("/backups", response_model=List[BackupSnapshotResponse])
async def list_backups(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """List the last MAX_SNAPSHOTS backups for the current user."""
    result = await db.execute(
        select(UserBackupSnapshot)
        .where(UserBackupSnapshot.user_id == current_user.id)
        .order_by(UserBackupSnapshot.created_at.desc())
        .limit(MAX_SNAPSHOTS)
    )
    return result.scalars().all()


@router.post("/backups", response_model=BackupSnapshotResponse, status_code=201)
async def create_backup(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Create a new backup snapshot. Prune oldest if > MAX_SNAPSHOTS."""
    data = await _build_user_data(current_user.id, db)

    snapshot = UserBackupSnapshot(user_id=current_user.id, data=data)
    db.add(snapshot)
    await db.commit()
    await db.refresh(snapshot)

    # Prune oldest beyond MAX_SNAPSHOTS
    all_result = await db.execute(
        select(UserBackupSnapshot)
        .where(UserBackupSnapshot.user_id == current_user.id)
        .order_by(UserBackupSnapshot.created_at.desc())
    )
    all_snapshots = all_result.scalars().all()
    for old in all_snapshots[MAX_SNAPSHOTS:]:
        await db.delete(old)
    await db.commit()

    return snapshot


@router.get("/backups/{snapshot_id}")
async def download_backup(
    snapshot_id: int,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Download a specific backup snapshot as JSON."""
    result = await db.execute(
        select(UserBackupSnapshot).where(
            UserBackupSnapshot.id == snapshot_id,
            UserBackupSnapshot.user_id == current_user.id,
        )
    )
    snapshot = result.scalars().first()
    if not snapshot:
        raise HTTPException(status_code=404, detail="Snapshot not found")

    filename = f"jotty-backup-{snapshot.created_at.strftime('%Y%m%d-%H%M%S')}.json"
    return JSONResponse(
        content=snapshot.data,
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
