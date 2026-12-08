import re

from pydantic import (
    BaseModel, ConfigDict, Field, FiniteFloat, SecretStr, StrictBool, StrictInt, field_validator, model_validator,
)
from pydantic.json_schema import SkipJsonSchema
from typing import Annotated, Any, List, Literal, Optional
from datetime import date, datetime, timezone
from enum import Enum
from uuid import UUID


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
    is_favorite: bool = False

    @field_validator("name")
    @classmethod
    def validate_project_name(cls, value: str) -> str:
        stripped = value.strip()
        if not stripped:
            raise ValueError("name must not be empty")
        return stripped

    @field_validator("description", "prompt")
    @classmethod
    def normalize_project_text(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        stripped = value.strip()
        return stripped or None


class ProjectCreate(ProjectBase):
    pass


class ProjectUpdate(BaseModel):
    name: Optional[str] = None
    description: Optional[str] = None
    prompt: Optional[str] = None
    is_persistent: Optional[bool] = None
    is_favorite: Optional[bool] = None
    color: str | None = Field(default=None, pattern=r"^#[0-9a-fA-F]{6}$")
    archived: bool | None = None

    @field_validator("name")
    @classmethod
    def validate_optional_project_name(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            raise ValueError("name cannot be null")
        stripped = value.strip()
        if not stripped:
            raise ValueError("name must not be empty")
        return stripped

    @field_validator("is_persistent", "is_favorite", "archived")
    @classmethod
    def reject_null_project_flags(cls, value: Optional[bool]) -> bool:
        if value is None:
            raise ValueError("This field cannot be null")
        return value

    @field_validator("description", "prompt")
    @classmethod
    def normalize_optional_project_text(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        stripped = value.strip()
        return stripped or None


class ProjectResponse(ProjectBase):
    id: int
    created_at: datetime
    color: str | None = None
    archived_at: datetime | None = None

    class Config:
        from_attributes = True


class ProjectDuplicate(BaseModel):
    title: str | None = None

    @field_validator("title")
    @classmethod
    def normalize_title(cls, value: str | None) -> str:
        if value is None or not value.strip():
            raise ValueError("title must not be empty")
        return value.strip()


class SavedFilterCriteria(BaseModel):
    model_config = ConfigDict(extra="forbid")

    search: str = Field(default="", max_length=200)
    show_done: StrictBool = True
    priority: Annotated[StrictInt, Field(ge=1, le=5)] | None = None
    label_ids: list[StrictInt] = Field(default_factory=list, max_length=50)
    project_ids: list[StrictInt] = Field(default_factory=list, max_length=50)
    due_from: date | None = None
    due_to: date | None = None


SavedFilterTitle = Annotated[str, Field(max_length=250)]


class SavedFilterCreate(BaseModel):
    title: SavedFilterTitle
    filters: SavedFilterCriteria

    @field_validator("title")
    @classmethod
    def normalize_title(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("title must not be empty")
        return value.strip()


class SavedFilterUpdate(BaseModel):
    title: SavedFilterTitle | None = None
    filters: SavedFilterCriteria | None = None

    @field_validator("title", "filters")
    @classmethod
    def reject_null_fields(cls, value):
        if value is None:
            raise ValueError("This field cannot be null")
        return value

    @field_validator("title")
    @classmethod
    def normalize_title(cls, value: str) -> str:
        return SavedFilterCreate.normalize_title(value)


class SavedFilterResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    title: str
    filters: dict[str, Any]
    created_at: datetime
    updated_at: datetime


class NotificationFeedItem(BaseModel):
    id: int
    kind: str
    task_id: int
    task_title: str
    created_at: datetime
    unread: bool


class NotificationFeedResponse(BaseModel):
    items: list[NotificationFeedItem]
    unread_count: int


# --- Task Schemas ---
# --- Task Add-ons Schemas ---


class LabelBase(BaseModel):
    title: str
    description: Optional[str] = None
    hex_color: Optional[str] = None

    @field_validator("title")
    @classmethod
    def normalize_title(cls, value: str) -> str:
        stripped = value.strip()
        if not stripped:
            raise ValueError("title must not be empty")
        return stripped

    @field_validator("description")
    @classmethod
    def normalize_description(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        stripped = value.strip()
        return stripped or None

    @field_validator("hex_color")
    @classmethod
    def normalize_hex_color(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        color = value.strip()
        if not color:
            return None
        if not color.startswith("#"):
            color = f"#{color}"
        color = color.lower()
        if not re.fullmatch(r"#[0-9a-f]{6}", color):
            raise ValueError("hex_color must be a valid 6-digit hex color")
        return color


class LabelCreate(LabelBase):
    pass


class LabelUpdate(BaseModel):
    title: Optional[str] = None
    description: Optional[str] = None
    hex_color: Optional[str] = None

    @field_validator("title")
    @classmethod
    def normalize_optional_title(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            raise ValueError("title cannot be null")
        stripped = value.strip()
        if not stripped:
            raise ValueError("title must not be empty")
        return stripped

    @field_validator("description")
    @classmethod
    def normalize_optional_description(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        stripped = value.strip()
        return stripped or None

    @field_validator("hex_color")
    @classmethod
    def normalize_optional_hex_color(cls, value: Optional[str]) -> Optional[str]:
        return LabelBase.normalize_hex_color(value)


class LabelResponse(LabelBase):
    id: int
    owner_id: int
    created_at: datetime
    updated_at: datetime

    class Config:
        from_attributes = True


class TaskAssigneeCreate(BaseModel):
    user_id: int


class TaskAssigneeResponse(BaseModel):
    task_id: int
    user_id: int

    class Config:
        from_attributes = True


class TaskReminderBase(BaseModel):
    reminder: datetime
    relative_period: Optional[int] = None
    relative_to: Optional[str] = None

    @field_validator("reminder")
    @classmethod
    def normalize_reminder_datetime(cls, value: datetime) -> datetime:
        if value.tzinfo is not None:
            return value.astimezone(timezone.utc).replace(tzinfo=None)
        return value


class TaskReminderCreate(TaskReminderBase):
    pass


class TaskReminderUpdate(BaseModel):
    reminder: Optional[datetime] = None
    relative_period: Optional[int] = None
    relative_to: Optional[str] = None

    @field_validator("reminder")
    @classmethod
    def normalize_reminder_datetime(cls, value: Optional[datetime]) -> datetime:
        if value is None:
            raise ValueError("reminder cannot be null")
        return TaskReminderBase.normalize_reminder_datetime(value)


class TaskReminderResponse(TaskReminderBase):
    id: int
    task_id: int

    class Config:
        from_attributes = True


# --- Task Schemas ---


class TaskBase(BaseModel):
    content: str
    description: Optional[str] = None
    status: TaskStatus = TaskStatus.PENDING
    project_id: Optional[int] = None
    tags: List[str] = Field(default_factory=list)
    priority: Optional[int] = None
    due_date: Optional[datetime] = None
    repeat_after: Optional[int] = None
    repeat_mode: int = 0
    start_date: Optional[datetime] = None
    end_date: Optional[datetime] = None

    @field_validator("due_date", "start_date", "end_date", mode="before")
    @classmethod
    def normalize_task_datetimes(cls, value):
        if value is None or value == "":
            return None
        if isinstance(value, str):
            parsed = value.strip()
            if not parsed:
                return None
            value = datetime.fromisoformat(parsed.replace("Z", "+00:00"))
        if isinstance(value, datetime) and value.tzinfo is not None:
            return value.astimezone(timezone.utc).replace(tzinfo=None)
        return value

    @field_validator("description")
    @classmethod
    def normalize_task_description(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        stripped = value.strip()
        plain_text = re.sub(r"<[^>]+>", " ", stripped)
        plain_text = plain_text.replace("&nbsp;", " ")
        if not plain_text.strip():
            return None
        return stripped or None


class TaskCreate(TaskBase):
    parent_id: int | None = None
    repeat_rule: Optional[str] = None
    reminders: list[TaskReminderCreate] = Field(default_factory=list, max_length=20)


class TaskUpdate(BaseModel):
    content: Optional[str] = None
    description: Optional[str] = None
    status: Optional[TaskStatus] = None
    project_id: Optional[int] = None
    tags: Optional[List[str]] = None
    is_favorite: Optional[bool] = None
    priority: Optional[int] = None
    due_date: Optional[datetime] = None
    repeat_rule: Optional[str] = None
    repeat_after: Optional[int] = None
    repeat_mode: Optional[int] = None
    start_date: Optional[datetime] = None
    end_date: Optional[datetime] = None

    @field_validator("content", "status", "tags", "is_favorite", "repeat_mode")
    @classmethod
    def reject_null_required_fields(cls, value):
        if value is None:
            raise ValueError("This field cannot be null")
        return value

    @field_validator("due_date", "start_date", "end_date", mode="before")
    @classmethod
    def normalize_task_datetimes(cls, value):
        if value is None or value == "":
            return None
        if isinstance(value, str):
            parsed = value.strip()
            if not parsed:
                return None
            value = datetime.fromisoformat(parsed.replace("Z", "+00:00"))
        if isinstance(value, datetime) and value.tzinfo is not None:
            return value.astimezone(timezone.utc).replace(tzinfo=None)
        return value

    @field_validator("description")
    @classmethod
    def normalize_optional_task_description(cls, value: Optional[str]) -> Optional[str]:
        return TaskBase.normalize_task_description(value)


class TaskSubscriptionResponse(BaseModel):
    subscribed: bool


class TelegramLinkStartResponse(BaseModel):
    link_code: str
    expires_at: datetime
    bot_username: Optional[str] = None
    link_url: Optional[str] = None


class TelegramLinkStatusResponse(BaseModel):
    configured: bool
    token_source: Literal["settings", "env"] | None = None
    bot_username: Optional[str] = None
    bot_state: Literal["off", "connecting", "ok", "error"]
    bot_error: str | None = None
    can_manage_instance: bool = False
    linked: bool = False
    telegram_chat_id: Optional[str] = None
    telegram_username: Optional[str] = None
    telegram_linked_at: Optional[datetime] = None
    notifications_enabled: bool = True
    reminder_notifications: bool = True
    subscription_notifications: bool = True
    daily_digest_enabled: bool = False
    digest_time: str
    quiet_hours_start: Optional[str] = None
    quiet_hours_end: Optional[str] = None
    timezone: str


class TelegramPreferencesUpdate(BaseModel):
    notifications_enabled: bool
    reminder_notifications: bool
    subscription_notifications: bool | SkipJsonSchema[None] = None
    daily_digest_enabled: bool
    digest_time: str | SkipJsonSchema[None] = None
    quiet_hours_start: Optional[str] = None
    quiet_hours_end: Optional[str] = None

    @field_validator("quiet_hours_start", "quiet_hours_end", "digest_time")
    @classmethod
    def validate_clock_time(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        stripped = value.strip()
        if not stripped:
            return None
        if not re.fullmatch(r"(?:[01]\d|2[0-3]):[0-5]\d", stripped):
            raise ValueError("Times must use HH:MM format")
        return stripped

    @model_validator(mode="after")
    def validate_optional_values(self):
        for field in ("subscription_notifications", "digest_time"):
            if field in self.model_fields_set and getattr(self, field) is None:
                raise ValueError(f"{field} needs a value")
        return self


class TelegramTestResponse(BaseModel):
    delivered: bool
    detail: str


class TelegramBotUpdate(BaseModel):
    token: SecretStr


class TelegramChatID(BaseModel):
    chat_id: str = Field(pattern=r"^[1-9][0-9]{0,63}$")


class TelegramChatIDResponse(BaseModel):
    expires_at: datetime


class TextIngestRequest(BaseModel):
    text: str = Field(
        min_length=1, description="Raw user text to parse into task drafts."
    )

    @field_validator("text")
    @classmethod
    def validate_text(cls, value: str) -> str:
        stripped = value.strip()
        if not stripped:
            raise ValueError("text must not be empty")
        return stripped


class TaskResponse(TaskBase):
    id: int
    parent_id: int | None = None
    subtask_count: int = 0
    subtask_done_count: int = 0
    blocked_by_count: int = 0
    bucket_id: Optional[int] = None
    kanban_position: Optional[float] = None
    is_favorite: bool = False
    is_subscribed: bool = False
    repeat_rule: Optional[str] = None
    created_at: datetime
    updated_at: datetime
    deleted_at: Optional[datetime] = None
    labels: List[LabelResponse] = Field(default_factory=list)
    assignees: List[TaskAssigneeResponse] = Field(default_factory=list)
    reminders: List[TaskReminderResponse] = Field(default_factory=list)

    class Config:
        from_attributes = True


class TaskRelationCreate(BaseModel):
    other_task_id: int
    kind: Literal["subtask", "parent", "blocks", "blocked_by", "related"]


class TaskSummary(BaseModel):
    relation_id: int
    id: int
    content: str
    status: TaskStatus | None
    project_id: int | None
    due_date: datetime | None


class TaskRelationsResponse(BaseModel):
    parent: TaskSummary | None = None
    subtasks: list[TaskSummary] = Field(default_factory=list)
    blocks: list[TaskSummary] = Field(default_factory=list)
    blocked_by: list[TaskSummary] = Field(default_factory=list)
    related: list[TaskSummary] = Field(default_factory=list)


class SearchResponse(BaseModel):
    tasks: list[TaskResponse]
    projects: list[ProjectResponse]
    labels: list[LabelResponse]


class TaskEventActor(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    username: str


class TaskConflictResponse(BaseModel):
    detail: Literal["Task was modified"] = "Task was modified"
    task: TaskResponse


class TaskEventResponse(BaseModel):
    id: int
    task_id: int
    kind: str
    changes: dict[str, Any]
    created_at: datetime
    actor: TaskEventActor | None


class TaskBulkRequest(BaseModel):
    task_ids: list[StrictInt] = Field(min_length=1, max_length=200)
    action: Literal[
        "complete", "reopen", "delete", "move_project", "add_label", "remove_label",
        "set_priority", "set_due",
    ]
    value: Any = None

    @field_validator("task_ids")
    @classmethod
    def unique_task_ids(cls, value: list[int]) -> list[int]:
        if len(set(value)) != len(value):
            raise ValueError("Task IDs must be unique")
        return value

    @model_validator(mode="after")
    def validate_action_value(self):
        value = self.value
        if self.action in {"move_project", "add_label", "remove_label"}:
            if type(value) is not int:
                raise ValueError("This action requires an integer ID")
        elif self.action == "set_priority":
            if value is not None and (type(value) is not int or not 1 <= value <= 5):
                raise ValueError("Priority must be an integer from 1 to 5 or null")
        elif self.action == "set_due":
            if value is not None:
                date_text = value.strip() if isinstance(value, str) else ""
                if "T" not in date_text and " " not in date_text:
                    raise ValueError("Due date must be an ISO datetime or null")
                try:
                    self.value = TaskBase.normalize_task_datetimes(date_text)
                except OverflowError as exc:
                    raise ValueError("Due date is outside the supported range") from exc
        elif value is not None:
            raise ValueError("This action does not accept a value")
        return self


class TaskBulkFailure(BaseModel):
    id: int
    detail: str


class TaskBulkResponse(BaseModel):
    updated: list[TaskResponse]
    failed: list[TaskBulkFailure]


class KanbanBucketCreate(BaseModel):
    title: str = Field(min_length=1, max_length=250)
    limit: int = Field(default=0, ge=0, le=2_147_483_647)


class KanbanBucketUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=250)
    position: FiniteFloat | None = None
    limit: int | None = Field(default=None, ge=0, le=2_147_483_647)
    is_default: StrictBool | None = None
    is_done: StrictBool | None = None

    @field_validator("title", "position", "limit", "is_default", "is_done")
    @classmethod
    def reject_null_fields(cls, value):
        if value is None:
            raise ValueError("This field cannot be null")
        return value

    @field_validator("is_default")
    @classmethod
    def require_true(cls, value):
        if value is not True:
            raise ValueError("is_default must be true")
        return value


class KanbanBucketResponse(BaseModel):
    id: int
    project_id: int
    title: str
    position: float
    limit: int
    is_default: bool
    is_done: bool


class KanbanTaskMove(BaseModel):
    bucket_id: int
    position: FiniteFloat


class BackupSnapshotResponse(BaseModel):
    id: int
    created_at: datetime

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
    project_name: Optional[str] = Field(
        None, description="The name of the project this belongs to"
    )
    tags: List[str] = Field(
        default_factory=list, description="Any relevant labels extracted or assigned"
    )
    priority: Optional[int] = Field(
        default=None, description="Task priority from 1 to 5"
    )
    assignees: List[str] = Field(
        default_factory=list, description="Usernames assigned via @username"
    )
    due_at: Optional[datetime] = Field(
        default=None, description="Due date and time in ISO format"
    )
    repeat_rule: Optional[str] = Field(
        default=None, description="Repeat interval expression"
    )

    reminder_times: list[datetime] = Field(default_factory=list, max_length=20)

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

    @field_validator("reminder_times", mode="before")
    @classmethod
    def normalize_reminder_times(cls, value):
        if not isinstance(value, list):
            return []
        reminders = []
        for item in value[:20]:
            if isinstance(item, str) and len(item.strip()) <= 10:
                continue
            parsed = cls.normalize_due_at(item)
            if parsed is not None:
                reminders.append(parsed)
        return reminders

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

    tasks: List[AIDraftTask] = Field(
        default_factory=list,
        description="A list of tasks extracted from the user's input.",
    )
    summary: Optional[str] = Field(
        None, description="A brief summary of what the AI did."
    )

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
    user_id: int
    is_team_admin: bool = False


class TeamMemberCreate(TeamMemberBase):
    pass


class TeamMemberUpdate(BaseModel):
    is_team_admin: bool


class TeamMemberResponse(BaseModel):
    id: int
    team_id: int
    user_id: int
    is_team_admin: bool
    created_at: datetime

    class Config:
        from_attributes = True


class ProjectUserShareCreate(BaseModel):
    user_id: int
    permission: SharePermission = SharePermission.READ


class ProjectUserShareResponse(BaseModel):
    id: int
    project_id: int
    user_id: int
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
    


class ChatTurnRequest(BaseModel):
    turn_id: UUID
    text: str = Field(min_length=1, max_length=8000)
    project_id: Annotated[StrictInt, Field(gt=0, le=2_147_483_647)] | None = None

    @field_validator("text")
    @classmethod
    def nonblank_text(cls, value: str) -> str:
        if not value.strip() or "\x00" in value:
            raise ValueError("Message must contain text")
        return value


class ChatSelection(BaseModel):
    selected: list[str] = Field(min_length=1, max_length=20)

    @field_validator("selected")
    @classmethod
    def unique_keys(cls, value: list[str]) -> list[str]:
        if len(set(value)) != len(value):
            raise ValueError("Row keys must be unique")
        return value


class ChatStatus(BaseModel):
    state: Literal["disabled", "no_model", "unavailable", "ready"]
    model: str | None
    is_admin: bool


class ChatConversationSummary(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    title: str
    updated_at: datetime


class ChatTaskCitation(BaseModel):
    id: int | None
    content: str


class ChatNewProject(BaseModel):
    name: str


class ChatChange(BaseModel):
    field: Literal["title", "description", "project", "due_date", "priority",
                   "status", "labels", "reminders", "repeat_rule", "parent"]
    before: Any
    after: Any


class ChatProposalRow(BaseModel):
    key: str
    parent_key: str | None
    kind: Literal["create", "update", "delete"]
    task_id: int | None
    title: str
    project_name: str | None
    in_new_project: bool
    available: bool
    changes: list[ChatChange]
    warning: str | None


class ChatReceiptTask(BaseModel):
    key: str
    id: int
    content: str
    deleted: bool


class ChatReceipt(BaseModel):
    project_id: int | None
    tasks: list[ChatReceiptTask]


class ChatProposalResponse(BaseModel):
    id: int
    status: Literal["pending", "applied", "dismissed", "needs_review", "superseded"]
    summary: str
    new_project: ChatNewProject | None
    rows: list[ChatProposalRow]
    result: ChatReceipt | None
    error: str | None


class ChatMessageResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    turn_id: UUID
    role: Literal["user", "assistant"]
    text: str
    status: Literal["running", "done", "stopped", "error"]
    error: str | None
    tasks: list[ChatTaskCitation]
    proposal: ChatProposalResponse | None
    created_at: datetime


class ChatConversationResponse(ChatConversationSummary):
    running: bool
    messages: list[ChatMessageResponse]


class ChatTranscription(BaseModel):
    text: str
