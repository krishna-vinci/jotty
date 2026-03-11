from fastapi import APIRouter, Depends, HTTPException, UploadFile, File
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.future import select
from typing import List

from backend.db import get_db
from backend.models import Task, Project
from backend.schemas import TaskCreate, TaskResponse, TaskUpdate, ProjectCreate, ProjectResponse, ProjectUpdate, DraftResponse
from backend.services.ai_service import parse_brain_dump, transcribe_audio

router = APIRouter()

# --- Tasks ---

@router.get("/tasks", response_model=List[TaskResponse])
async def get_tasks(db: AsyncSession = Depends(get_db)):
    result = await db.execute(select(Task))
    return result.scalars().all()

@router.post("/tasks", response_model=TaskResponse)
async def create_task(task: TaskCreate, db: AsyncSession = Depends(get_db)):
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

# --- Ingestion & AI ---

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
