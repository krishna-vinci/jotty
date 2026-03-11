from pydantic import BaseModel, Field
from typing import List, Optional
from datetime import datetime
from enum import Enum

class TaskStatus(str, Enum):
    DRAFT = "draft"
    PENDING = "pending"
    COMPLETED = "completed"

# --- Project Schemas ---
class ProjectBase(BaseModel):
    name: str
    description: Optional[str] = None
    prompt: Optional[str] = None
    is_persistent: bool = False

class ProjectCreate(ProjectBase):
    pass

class ProjectUpdate(BaseModel):
    description: Optional[str] = None
    prompt: Optional[str] = None
    is_persistent: Optional[bool] = None

class ProjectResponse(ProjectBase):
    id: int
    created_at: datetime
    
    class Config:
        from_attributes = True

# --- Task Schemas ---
class TaskBase(BaseModel):
    content: str
    status: TaskStatus = TaskStatus.PENDING
    project_id: Optional[int] = None
    tags: Optional[List[str]] = []

class TaskCreate(TaskBase):
    pass

class TaskUpdate(BaseModel):
    content: Optional[str] = None
    status: Optional[TaskStatus] = None
    project_id: Optional[int] = None
    tags: Optional[List[str]] = None

class TaskResponse(TaskBase):
    id: int
    created_at: datetime
    updated_at: datetime
    
    class Config:
        from_attributes = True

# --- AI Integration Schemas ---

class AIDraftTask(BaseModel):
    """
    Used by the AI to return drafted tasks.
    These are the objects the AI suggests.
    """
    content: str = Field(description="The actionable task content")
    project_name: Optional[str] = Field(None, description="The name of the project this belongs to (creates it if doesn't exist)")
    tags: List[str] = Field(default=[], description="Any relevant tags extracted or assigned")

class DraftResponse(BaseModel):
    """
    The final response model expected from the AI tool when parsing a brain dump.
    """
    tasks: List[AIDraftTask] = Field(description="A list of tasks extracted from the user's input.")
    summary: Optional[str] = Field(None, description="A brief summary of what the AI did.")
