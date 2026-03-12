from fastapi import APIRouter, Depends, HTTPException, UploadFile, File
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.future import select
from typing import List

from backend.db import get_db
from backend.models import Task, Project, Team, TeamMember, ProjectUserShare, ProjectTeamShare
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
)
from backend.services.ai_service import parse_brain_dump, transcribe_audio

router = APIRouter()

# --- Tasks ---

@router.get("/tasks", response_model=List[TaskResponse])
async def get_tasks(db: AsyncSession = Depends(get_db)):
    result = await db.execute(select(Task))
    return result.scalars().all()

@router.post("/tasks", response_model=TaskResponse)
async def create_task(task: TaskCreate, db: AsyncSession = Depends(get_db)):
    if task.project_id is None:
        result = await db.execute(select(Project).where(Project.name == "Inbox"))
        inbox_project = result.scalars().first()
        if not inbox_project:
            inbox_project = Project(
                name="Inbox", 
                description="Default project for unassigned tasks", 
                is_persistent=True
            )
            db.add(inbox_project)
            await db.commit()
            await db.refresh(inbox_project)
        task.project_id = inbox_project.id

    db_task = Task(**task.model_dump())
    db.add(db_task)
    await db.commit()
    await db.refresh(db_task)
    return db_task

@router.patch("/tasks/{task_id}", response_model=TaskResponse)
async def update_task(task_id: int, task: TaskUpdate, db: AsyncSession = Depends(get_db)):
    result = await db.execute(select(Task).where(Task.id == task_id))
    db_task = result.scalars().first()
    if not db_task:
        raise HTTPException(status_code=404, detail="Task not found")
    
    update_data = task.model_dump(exclude_unset=True)
    for key, value in update_data.items():
        setattr(db_task, key, value)
        
    await db.commit()
    await db.refresh(db_task)
    return db_task

@router.delete("/tasks/{task_id}")
async def delete_task(task_id: int, db: AsyncSession = Depends(get_db)):
    result = await db.execute(select(Task).where(Task.id == task_id))
    db_task = result.scalars().first()
    if not db_task:
        raise HTTPException(status_code=404, detail="Task not found")
    
    await db.delete(db_task)
    await db.commit()
    return {"ok": True}

# --- Projects ---

@router.get("/projects", response_model=List[ProjectResponse])
async def get_projects(db: AsyncSession = Depends(get_db)):
    result = await db.execute(select(Project))
    return result.scalars().all()

@router.post("/projects", response_model=ProjectResponse)
async def create_project(project: ProjectCreate, db: AsyncSession = Depends(get_db)):
    db_project = Project(**project.model_dump())
    db.add(db_project)
    await db.commit()
    await db.refresh(db_project)
    return db_project

@router.patch("/projects/{project_id}", response_model=ProjectResponse)
async def update_project(project_id: int, project: ProjectUpdate, db: AsyncSession = Depends(get_db)):
    result = await db.execute(select(Project).where(Project.id == project_id))
    db_project = result.scalars().first()
    if not db_project:
        raise HTTPException(status_code=404, detail="Project not found")
    
    update_data = project.model_dump(exclude_unset=True)
    for key, value in update_data.items():
        setattr(db_project, key, value)
        
    await db.commit()
    await db.refresh(db_project)
    return db_project


# --- Teams & Sharing ---

@router.get("/teams", response_model=List[TeamResponse])
async def get_teams(db: AsyncSession = Depends(get_db)):
    result = await db.execute(select(Team))
    return result.scalars().all()


@router.post("/teams", response_model=TeamResponse)
async def create_team(payload: TeamCreate, db: AsyncSession = Depends(get_db)):
    db_team = Team(**payload.model_dump())
    db.add(db_team)
    await db.commit()
    await db.refresh(db_team)
    return db_team


@router.post("/teams/{team_id}/members", response_model=TeamMemberResponse)
async def add_team_member(team_id: int, payload: TeamMemberCreate, db: AsyncSession = Depends(get_db)):
    team_result = await db.execute(select(Team).where(Team.id == team_id))
    db_team = team_result.scalars().first()
    if not db_team:
        raise HTTPException(status_code=404, detail="Team not found")

    existing_member_result = await db.execute(
        select(TeamMember).where(
            TeamMember.team_id == team_id,
            TeamMember.member_identifier == payload.member_identifier,
        )
    )
    existing_member = existing_member_result.scalars().first()
    if existing_member:
        raise HTTPException(status_code=409, detail="Member already exists in team")

    db_member = TeamMember(team_id=team_id, **payload.model_dump())
    db.add(db_member)
    await db.commit()
    await db.refresh(db_member)
    return db_member


@router.patch("/teams/{team_id}/members/{member_identifier}", response_model=TeamMemberResponse)
async def update_team_member(
    team_id: int,
    member_identifier: str,
    payload: TeamMemberUpdate,
    db: AsyncSession = Depends(get_db),
):
    result = await db.execute(
        select(TeamMember).where(
            TeamMember.team_id == team_id,
            TeamMember.member_identifier == member_identifier,
        )
    )
    db_member = result.scalars().first()
    if not db_member:
        raise HTTPException(status_code=404, detail="Team member not found")

    db_member.is_team_admin = payload.is_team_admin
    await db.commit()
    await db.refresh(db_member)
    return db_member


@router.delete("/teams/{team_id}/members/{member_identifier}")
async def delete_team_member(team_id: int, member_identifier: str, db: AsyncSession = Depends(get_db)):
    result = await db.execute(
        select(TeamMember).where(
            TeamMember.team_id == team_id,
            TeamMember.member_identifier == member_identifier,
        )
    )
    db_member = result.scalars().first()
    if not db_member:
        raise HTTPException(status_code=404, detail="Team member not found")

    await db.delete(db_member)
    await db.commit()
    return {"ok": True}


@router.post("/projects/{project_id}/shares/users", response_model=ProjectUserShareResponse)
async def upsert_project_user_share(
    project_id: int,
    payload: ProjectUserShareCreate,
    db: AsyncSession = Depends(get_db),
):
    project_result = await db.execute(select(Project).where(Project.id == project_id))
    db_project = project_result.scalars().first()
    if not db_project:
        raise HTTPException(status_code=404, detail="Project not found")

    share_result = await db.execute(
        select(ProjectUserShare).where(
            ProjectUserShare.project_id == project_id,
            ProjectUserShare.member_identifier == payload.member_identifier,
        )
    )
    db_share = share_result.scalars().first()
    if db_share:
        db_share.permission = payload.permission.value
    else:
        db_share = ProjectUserShare(
            project_id=project_id,
            member_identifier=payload.member_identifier,
            permission=payload.permission.value,
        )
        db.add(db_share)

    await db.commit()
    await db.refresh(db_share)
    return db_share


@router.post("/projects/{project_id}/shares/teams", response_model=ProjectTeamShareResponse)
async def upsert_project_team_share(
    project_id: int,
    payload: ProjectTeamShareCreate,
    db: AsyncSession = Depends(get_db),
):
    project_result = await db.execute(select(Project).where(Project.id == project_id))
    db_project = project_result.scalars().first()
    if not db_project:
        raise HTTPException(status_code=404, detail="Project not found")

    team_result = await db.execute(select(Team).where(Team.id == payload.team_id))
    db_team = team_result.scalars().first()
    if not db_team:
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
async def get_project_shares(project_id: int, db: AsyncSession = Depends(get_db)):
    project_result = await db.execute(select(Project).where(Project.id == project_id))
    db_project = project_result.scalars().first()
    if not db_project:
        raise HTTPException(status_code=404, detail="Project not found")

    user_result = await db.execute(select(ProjectUserShare).where(ProjectUserShare.project_id == project_id))
    team_result = await db.execute(select(ProjectTeamShare).where(ProjectTeamShare.project_id == project_id))

    return ProjectSharesResponse(
        users=list(user_result.scalars().all()),
        teams=list(team_result.scalars().all()),
    )

# --- Ingestion & AI ---

@router.post("/ingest/text", response_model=DraftResponse)
async def ingest_text(payload: TextIngestRequest):
    """
    Receives raw text and parses it into structured task drafts using the LLM parser.
    """
    try:
        return await parse_brain_dump(payload.text)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@router.post("/ingest/voice", response_model=DraftResponse)
async def ingest_voice(file: UploadFile = File(...)):
    """
    Receives an audio file, transcribes it via whisper.cpp server,
    and then parses the transcribed text into a DraftResponse using the AI.
    """
    if not file:
        raise HTTPException(status_code=400, detail="No file uploaded")
        
    content = await file.read()
    if not content:
        raise HTTPException(status_code=400, detail="Empty file")
        
    try:
        # Transcribe audio to text
        transcribed_text = await transcribe_audio(content, file.filename)
        
        if not transcribed_text:
             return DraftResponse(tasks=[], summary="No text transcribed from the audio.")
             
        # Parse the text into tasks using LLM
        draft_response = await parse_brain_dump(transcribed_text)
        
        # We can append the original transcribed text to the summary if we want
        if draft_response.summary:
            draft_response.summary = f"Transcribed: '{transcribed_text}'\n{draft_response.summary}"
        else:
            draft_response.summary = f"Transcribed: '{transcribed_text}'"
            
        return draft_response
        
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))
