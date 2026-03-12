from pydantic import BaseModel, Field, ConfigDict, field_validator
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
    tags: List[str] = Field(default_factory=list)

class TaskCreate(TaskBase):
    pass

class TaskUpdate(BaseModel):
    content: Optional[str] = None
    status: Optional[TaskStatus] = None
    project_id: Optional[int] = None
    tags: Optional[List[str]] = None


class TextIngestRequest(BaseModel):
    text: str = Field(min_length=1, description="Raw user text to parse into task drafts.")

    @field_validator("text")
    @classmethod
    def validate_text(cls, value: str) -> str:
        stripped = value.strip()
        if not stripped:
            raise ValueError("text must not be empty")
        return stripped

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
    model_config = ConfigDict(extra="ignore")

    content: str = Field(description="The actionable task content")
    project_name: Optional[str] = Field(None, description="The name of the project this belongs to")
    tags: List[str] = Field(default_factory=list, description="Any relevant labels extracted or assigned")
    priority: Optional[int] = Field(default=None, description="Task priority from 1 to 5")
    assignees: List[str] = Field(default_factory=list, description="Usernames assigned via @username")
    due_at: Optional[datetime] = Field(default=None, description="Due date and time in ISO format")
    repeat_rule: Optional[str] = Field(default=None, description="Repeat interval expression")

    @field_validator("content")
    @classmethod
    def validate_content(cls, value: str) -> str:
        return value.strip()

    @field_validator("project_name")
    @classmethod
    def validate_project_name(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        stripped = value.strip()
        return stripped or None

    @field_validator("tags", "assignees", mode="before")
    @classmethod
    def normalize_string_lists(cls, value):
        if value is None:
            return []
        if isinstance(value, str):
            value = [value]
        if not isinstance(value, list):
            return []

        normalized: list[str] = []
        seen: set[str] = set()
        for item in value:
            if item is None:
                continue
            cleaned = str(item).strip()
            if not cleaned:
                continue
            lowered = cleaned.lower()
            if lowered in seen:
                continue
            seen.add(lowered)
            normalized.append(cleaned)
        return normalized

    @field_validator("priority", mode="before")
    @classmethod
    def normalize_priority(cls, value):
        if value is None or value == "":
            return None
        try:
            parsed = int(value)
        except (TypeError, ValueError):
            return None
        if 1 <= parsed <= 5:
            return parsed
        return None

    @field_validator("due_at", mode="before")
    @classmethod
    def normalize_due_at(cls, value):
        if value is None or value == "":
            return None
        if isinstance(value, datetime):
            return value
        if isinstance(value, str):
            parsed = value.strip()
            if not parsed:
                return None
            normalized = parsed.replace("Z", "+00:00")
            try:
                return datetime.fromisoformat(normalized)
            except ValueError:
                return None
        return None

    @field_validator("repeat_rule")
    @classmethod
    def normalize_repeat_rule(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        stripped = value.strip()
        return stripped or None

class DraftResponse(BaseModel):
    """
    The final response model expected from the AI tool when parsing a brain dump.
    """
    model_config = ConfigDict(extra="ignore")

    tasks: List[AIDraftTask] = Field(default_factory=list, description="A list of tasks extracted from the user's input.")
    summary: Optional[str] = Field(None, description="A brief summary of what the AI did.")

    @field_validator("summary")
    @classmethod
    def normalize_summary(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        stripped = value.strip()
        return stripped or None


# --- Teams & Sharing Schemas ---

class SharePermission(str, Enum):
    READ = "read"
    WRITE = "write"
    ADMIN = "admin"


class TeamBase(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    description: Optional[str] = None

    @field_validator("name")
    @classmethod
    def validate_team_name(cls, value: str) -> str:
        stripped = value.strip()
        if not stripped:
            raise ValueError("name must not be empty")
        return stripped

    @field_validator("description")
    @classmethod
    def normalize_description(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        stripped = value.strip()
        return stripped or None


class TeamCreate(TeamBase):
    pass


class TeamResponse(TeamBase):
    id: int
    created_at: datetime

    class Config:
        from_attributes = True


class TeamMemberBase(BaseModel):
    member_identifier: str = Field(min_length=1, max_length=255)
    is_team_admin: bool = False

    @field_validator("member_identifier")
    @classmethod
    def validate_member_identifier(cls, value: str) -> str:
        stripped = value.strip()
        if not stripped:
            raise ValueError("member_identifier must not be empty")
        return stripped


class TeamMemberCreate(TeamMemberBase):
    pass


class TeamMemberUpdate(BaseModel):
    is_team_admin: bool


class TeamMemberResponse(TeamMemberBase):
    id: int
    team_id: int
    created_at: datetime

    class Config:
        from_attributes = True


class ProjectUserShareCreate(BaseModel):
    member_identifier: str = Field(min_length=1, max_length=255)
    permission: SharePermission = SharePermission.READ

    @field_validator("member_identifier")
    @classmethod
    def validate_member_identifier(cls, value: str) -> str:
        stripped = value.strip()
        if not stripped:
            raise ValueError("member_identifier must not be empty")
        return stripped


class ProjectUserShareResponse(BaseModel):
    id: int
    project_id: int
    member_identifier: str
    permission: SharePermission
    created_at: datetime

    class Config:
        from_attributes = True


class ProjectTeamShareCreate(BaseModel):
    team_id: int
    permission: SharePermission = SharePermission.READ


class ProjectTeamShareResponse(BaseModel):
    id: int
    project_id: int
    team_id: int
    permission: SharePermission
    created_at: datetime

    class Config:
        from_attributes = True


class ProjectSharesResponse(BaseModel):
    users: List[ProjectUserShareResponse] = Field(default_factory=list)
    teams: List[ProjectTeamShareResponse] = Field(default_factory=list)
