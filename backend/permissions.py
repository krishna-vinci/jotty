"""Shared authorization rules for the application and integration API.

Assignees do not grant access. Project shares grant the strongest permission
from direct shares and any team the caller owns or belongs to.
"""
from fastapi import HTTPException
from sqlalchemy import and_, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from backend.models import (
    Project, ProjectTeamShare, ProjectUserShare, Task, Team, TeamMember,
)


_LEVELS = {"read": 1, "write": 2, "admin": 3}


def visible_team_condition(user_id: int):
    return or_(
        Team.owner_id == user_id,
        Team.id.in_(select(TeamMember.team_id).where(TeamMember.user_id == user_id)),
    )


def project_access_condition(user_id: int, permission: str = "read"):
    allowed = [name for name, rank in _LEVELS.items() if rank >= _LEVELS[permission]]
    team_ids = select(Team.id).where(visible_team_condition(user_id))
    return or_(
        Project.owner_id == user_id,
        Project.id.in_(
            select(ProjectUserShare.project_id).where(
                ProjectUserShare.user_id == user_id,
                ProjectUserShare.permission.in_(allowed),
            )
        ),
        Project.id.in_(
            select(ProjectTeamShare.project_id).where(
                ProjectTeamShare.team_id.in_(team_ids),
                ProjectTeamShare.permission.in_(allowed),
            )
        ),
    )


def _task_owner_or_project_access(user_id: int, permission: str):
    project_ids = select(Project.id).where(project_access_condition(user_id, permission))
    return or_(Task.owner_id == user_id, Task.project_id.in_(project_ids))


def task_access_condition(user_id: int, permission: str = "read"):
    return and_(Task.deleted_at.is_(None), _task_owner_or_project_access(user_id, permission))


def trashed_task_access_condition(user_id: int):
    return and_(Task.deleted_at.is_not(None), _task_owner_or_project_access(user_id, "write"))


async def require_project(
    db: AsyncSession, project_id: int, user_id: int, permission: str = "read",
) -> Project:
    project = await db.scalar(
        select(Project).where(Project.id == project_id, project_access_condition(user_id))
    )
    if project is None:
        raise HTTPException(status_code=404, detail="Project not found")
    if permission != "read":
        authorized = await db.scalar(
            select(Project.id).where(
                Project.id == project_id, project_access_condition(user_id, permission),
            )
        )
        if authorized is None:
            raise HTTPException(
                status_code=403, detail=f"Project {permission} permission required",
            )
    return project


async def require_task(
    db: AsyncSession, task_id: int, user_id: int, permission: str = "read", *, lock: bool = False,
) -> Task:
    query = select(Task).where(Task.id == task_id, task_access_condition(user_id))
    if lock:
        query = query.with_for_update(key_share=True).execution_options(populate_existing=True)
    task = await db.scalar(query)
    if task is None:
        raise HTTPException(status_code=404, detail="Task not found")
    if permission != "read" and task.owner_id != user_id:
        await require_project(db, task.project_id, user_id, permission)
    return task


async def require_team(
    db: AsyncSession, team_id: int, user_id: int, *, manage: bool = False,
) -> Team:
    team = await db.scalar(
        select(Team).where(Team.id == team_id, visible_team_condition(user_id))
    )
    if team is None:
        raise HTTPException(status_code=404, detail="Team not found")
    if manage and team.owner_id != user_id:
        membership = await db.scalar(
            select(TeamMember.id).where(
                TeamMember.team_id == team_id,
                TeamMember.user_id == user_id,
                TeamMember.is_team_admin.is_(True),
            )
        )
        if membership is None:
            raise HTTPException(
                status_code=403, detail="Team administrator permission required",
            )
    return team
