from sqlalchemy import (
    Column,
    BigInteger,
    Date,
    Integer,
    String,
    Boolean,
    DateTime,
    ForeignKey,
    Text,
    JSON,
    SmallInteger,
    Float,
    CheckConstraint,
    Index,
    UniqueConstraint,
    Uuid,
    func,
)
from sqlalchemy.orm import relationship, declarative_base
from datetime import datetime

Base = declarative_base()


# ---------------------------------------------------------------------------
# Users
# ---------------------------------------------------------------------------


class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True, index=True)
    username = Column(String(250), unique=True, index=True, nullable=False)
    email = Column(String(250), unique=True, index=True, nullable=False)
    password_hash = Column(String(255), nullable=False)
    # 0 = active, 1 = disabled
    status = Column(SmallInteger, default=0, nullable=False)
    is_admin = Column(Boolean, default=False, nullable=False)
    timezone = Column(String(64), default="UTC", nullable=False)
    integration_api_enabled = Column(Boolean, default=False, nullable=False)
    integration_write_enabled = Column(Boolean, default=False, nullable=False)
    telegram_chat_id = Column(String(64), nullable=True, unique=True, index=True)
    telegram_username = Column(String(250), nullable=True)
    telegram_linked_at = Column(DateTime, nullable=True)
    telegram_notifications_enabled = Column(Boolean, default=True, nullable=False)
    telegram_reminder_notifications = Column(Boolean, default=True, nullable=False)
    telegram_subscription_notifications = Column(Boolean, default=True, nullable=False)
    telegram_daily_digest = Column(Boolean, default=False, nullable=False)
    telegram_digest_time = Column(String(5), server_default="08:00", nullable=False)
    telegram_digest_sent_on = Column(Date)
    telegram_conversation_id = Column(Integer, ForeignKey(
        "chat_conversations.id", name="fk_users_telegram_conversation", ondelete="SET NULL", use_alter=True,
    ))
    telegram_quiet_hours_start = Column(String(5), nullable=True)
    telegram_quiet_hours_end = Column(String(5), nullable=True)
    notifications_seen_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)

    totp = relationship(
        "UserTOTP", back_populates="user", uselist=False, cascade="all, delete-orphan"
    )
    tokens = relationship(
        "UserToken", back_populates="user", cascade="all, delete-orphan"
    )
    team_memberships = relationship(
        "TeamMember", back_populates="user", cascade="all, delete-orphan"
    )
    project_shares = relationship(
        "ProjectUserShare", back_populates="user", cascade="all, delete-orphan"
    )


class BrowserSession(Base):
    __tablename__ = "browser_sessions"

    token_hash = Column(String(64), primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False)
    idle_expires_at = Column(DateTime, nullable=False)
    absolute_expires_at = Column(DateTime, nullable=False)


class UserTOTP(Base):
    """Mirrors Vikunja pkg/user/totp.go — enrolled but not yet enabled until user verifies."""

    __tablename__ = "user_totp"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(
        Integer, ForeignKey("users.id", ondelete="CASCADE"), unique=True, nullable=False
    )
    secret = Column(Text, nullable=False)
    enabled = Column(Boolean, default=False, nullable=False)
    # otpauth:// URL for generating QR code
    url = Column(Text, nullable=True)

    user = relationship("User", back_populates="totp")


class UserToken(Base):
    """Generic per-user tokens (password reset, email confirm) — mirrors Vikunja user_tokens."""

    __tablename__ = "user_tokens"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(
        Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    token_hash = Column(String(450), nullable=False, index=True)
    # 0 = password_reset, 1 = email_confirm
    kind = Column(SmallInteger, nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow)

    user = relationship("User", back_populates="tokens")


class IntegrationToken(Base):
    """Personal integration credentials. Only the SHA-256 digest is persisted."""

    __tablename__ = "integration_tokens"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(
        Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    name = Column(String(100), nullable=False)
    prefix = Column(String(12), nullable=False)
    token_hash = Column(String(64), nullable=False, unique=True, index=True)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)
    expires_at = Column(DateTime, nullable=True)
    last_used_at = Column(DateTime, nullable=True)
    revoked_at = Column(DateTime, nullable=True)

    user = relationship("User")


# ---------------------------------------------------------------------------
# Projects
# ---------------------------------------------------------------------------


class Project(Base):
    __tablename__ = "projects"
    __table_args__ = (
        UniqueConstraint("owner_id", "name", name="uq_projects_owner_name"),
    )

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, index=True, nullable=False)
    description = Column(String, nullable=True)
    prompt = Column(Text, nullable=True)
    is_persistent = Column(Boolean, default=False)
    is_favorite = Column(Boolean, default=False, nullable=False)
    color = Column(String(7), nullable=True)
    archived_at = Column(DateTime, nullable=True)
    owner_id = Column(
        Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True
    )
    kanban_default_bucket_id = Column(
        Integer,
        ForeignKey(
            "kanban_buckets.id", name="fk_projects_kanban_default_bucket_id",
            ondelete="SET NULL", use_alter=True,
        ),
        nullable=True,
    )
    kanban_done_bucket_id = Column(
        Integer,
        ForeignKey(
            "kanban_buckets.id", name="fk_projects_kanban_done_bucket_id",
            ondelete="SET NULL", use_alter=True,
        ),
        nullable=True,
    )
    created_at = Column(DateTime, default=datetime.utcnow)

    tasks = relationship("Task", back_populates="project")
    user_shares = relationship(
        "ProjectUserShare", back_populates="project", cascade="all, delete-orphan"
    )
    team_shares = relationship(
        "ProjectTeamShare", back_populates="project", cascade="all, delete-orphan"
    )


class SavedFilter(Base):
    __tablename__ = "saved_filters"
    __table_args__ = (UniqueConstraint("owner_id", "title", name="uq_saved_filters_owner_title"),)

    id = Column(Integer, primary_key=True)
    owner_id = Column(
        Integer, ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False
    )
    title = Column(String(250), nullable=False)
    filters = Column(JSON, nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow, server_default=func.now(), nullable=False)
    updated_at = Column(
        DateTime, default=datetime.utcnow, server_default=func.now(), onupdate=datetime.utcnow, nullable=False
    )


class KanbanBucket(Base):
    __tablename__ = "kanban_buckets"

    id = Column(Integer, primary_key=True)
    project_id = Column(
        Integer, ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    title = Column(String(250), nullable=False)
    position = Column(Float, nullable=False)
    limit = Column(Integer, nullable=False, default=0, server_default="0")
    created_at = Column(DateTime, default=datetime.utcnow)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)


class Task(Base):
    __tablename__ = "tasks"

    id = Column(Integer, primary_key=True, index=True)
    content = Column(String, nullable=False)
    description = Column(Text, nullable=True)
    # draft, pending, completed
    status = Column(String, default="pending", index=True)
    project_id = Column(Integer, ForeignKey("projects.id"), nullable=True)
    bucket_id = Column(
        Integer, ForeignKey("kanban_buckets.id", name="fk_tasks_bucket_id", ondelete="SET NULL"),
        nullable=True, index=True,
    )
    kanban_position = Column(Float, nullable=True)
    owner_id = Column(
        Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True
    )
    tags = Column(JSON, default=list)
    is_favorite = Column(Boolean, default=False, nullable=False)
    priority = Column(Integer, nullable=True)
    due_date = Column(DateTime, nullable=True)
    repeat_after = Column(Integer, nullable=True, index=True)
    repeat_mode = Column(SmallInteger, default=0, nullable=False)
    start_date = Column(DateTime, nullable=True)
    end_date = Column(DateTime, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)
    deleted_at = Column(DateTime, nullable=True, index=True)

    project = relationship("Project", back_populates="tasks")
    labels = relationship(
        "TaskLabel", back_populates="task", cascade="all, delete-orphan"
    )
    assignees = relationship(
        "TaskAssignee", back_populates="task", cascade="all, delete-orphan"
    )
    reminders = relationship(
        "TaskReminder", back_populates="task", cascade="all, delete-orphan"
    )
    subscriptions = relationship(
        "TaskSubscription", back_populates="task", cascade="all, delete-orphan"
    )


class TaskRelation(Base):
    __tablename__ = "task_relations"
    __table_args__ = (
        CheckConstraint("kind IN ('subtask', 'blocks', 'related')", name="ck_task_relations_kind"),
        CheckConstraint("task_id <> other_task_id", name="ck_task_relations_distinct_tasks"),
        UniqueConstraint("task_id", "other_task_id", "kind", name="uq_task_relations_tasks_kind"),
    )

    id = Column(Integer, primary_key=True)
    task_id = Column(Integer, ForeignKey("tasks.id", ondelete="CASCADE"), nullable=False)
    other_task_id = Column(
        Integer, ForeignKey("tasks.id", ondelete="CASCADE"), index=True, nullable=False,
    )
    kind = Column(String(16), nullable=False)
    created_by = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow, server_default=func.now(), nullable=False)


class TaskEvent(Base):
    __tablename__ = "task_events"
    __table_args__ = (Index("ix_task_events_task_id_created_at", "task_id", "created_at"),)

    id = Column(Integer, primary_key=True)
    task_id = Column(
        Integer, ForeignKey("tasks.id", ondelete="CASCADE"), nullable=False, index=True
    )
    actor_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    kind = Column(String(32), nullable=False)
    changes = Column(JSON, default=dict, server_default="{}", nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow, server_default=func.now(), nullable=False)

    actor = relationship("User")


# ---------------------------------------------------------------------------
# Task Add-ons (Labels, Assignees, Reminders)
# ---------------------------------------------------------------------------


class Label(Base):
    __tablename__ = "labels"

    id = Column(Integer, primary_key=True, index=True)
    title = Column(String(250), index=True, nullable=False)
    description = Column(String, nullable=True)
    hex_color = Column(String(7), nullable=True)
    owner_id = Column(
        Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    created_at = Column(DateTime, default=datetime.utcnow)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)

    tasks = relationship(
        "TaskLabel", back_populates="label", cascade="all, delete-orphan"
    )


class TaskLabel(Base):
    __tablename__ = "task_labels"

    task_id = Column(
        Integer, ForeignKey("tasks.id", ondelete="CASCADE"), primary_key=True
    )
    label_id = Column(
        Integer, ForeignKey("labels.id", ondelete="CASCADE"), primary_key=True
    )

    task = relationship("Task", back_populates="labels")
    label = relationship("Label", back_populates="tasks")


class TaskAssignee(Base):
    __tablename__ = "task_assignees"

    task_id = Column(
        Integer, ForeignKey("tasks.id", ondelete="CASCADE"), primary_key=True
    )
    user_id = Column(
        Integer, ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )

    task = relationship("Task", back_populates="assignees")
    user = relationship("User")


class TaskReminder(Base):
    __tablename__ = "task_reminders"

    id = Column(Integer, primary_key=True, index=True)
    task_id = Column(
        Integer, ForeignKey("tasks.id", ondelete="CASCADE"), nullable=False, index=True
    )
    reminder = Column(DateTime, nullable=False)
    relative_period = Column(Integer, nullable=True)
    relative_to = Column(String, nullable=True)

    task = relationship("Task", back_populates="reminders")


class TaskSubscription(Base):
    __tablename__ = "task_subscriptions"
    __table_args__ = (
        UniqueConstraint("task_id", "user_id", name="uq_task_subscription"),
    )

    id = Column(Integer, primary_key=True, index=True)
    task_id = Column(
        Integer, ForeignKey("tasks.id", ondelete="CASCADE"), nullable=False, index=True
    )
    user_id = Column(
        Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    created_at = Column(DateTime, default=datetime.utcnow)

    task = relationship("Task", back_populates="subscriptions")
    user = relationship("User")


class TelegramBot(Base):
    __tablename__ = "telegram_bot"
    __table_args__ = (CheckConstraint("id = 1", name="ck_telegram_bot_singleton"),)

    id = Column(Integer, primary_key=True, autoincrement=False)
    token = Column(Text)
    bot_id = Column(BigInteger)
    username = Column(String(250))
    last_update_id = Column(BigInteger)
    updated_at = Column(DateTime, nullable=False, server_default=func.now(), onupdate=func.now())


class TelegramLinkToken(Base):
    __tablename__ = "telegram_link_tokens"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(
        Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    token = Column(String(64), unique=True, nullable=False, index=True)
    expires_at = Column(DateTime, nullable=False)
    consumed_at = Column(DateTime, nullable=True)
    chat_id = Column(String(64))
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)

    user = relationship("User")


class NotificationEvent(Base):
    __tablename__ = "notification_events"
    __table_args__ = (
        UniqueConstraint(
            "kind", "reminder_id", "user_id", name="uq_notification_event_reminder"
        ),
    )

    id = Column(Integer, primary_key=True, index=True)
    kind = Column(String(64), nullable=False, index=True)
    task_id = Column(
        Integer, ForeignKey("tasks.id", ondelete="CASCADE"), nullable=True, index=True
    )
    reminder_id = Column(
        Integer,
        ForeignKey("task_reminders.id", ondelete="CASCADE"),
        nullable=True,
        index=True,
    )
    user_id = Column(
        Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    payload = Column(JSON, default=dict, nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)

    task = relationship("Task")
    reminder = relationship("TaskReminder")
    user = relationship("User")
    deliveries = relationship(
        "NotificationDelivery", back_populates="event", cascade="all, delete-orphan"
    )


class NotificationDelivery(Base):
    __tablename__ = "notification_deliveries"
    __table_args__ = (
        UniqueConstraint(
            "event_id", "channel", name="uq_notification_delivery_event_channel"
        ),
    )

    id = Column(Integer, primary_key=True, index=True)
    event_id = Column(
        Integer,
        ForeignKey("notification_events.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    user_id = Column(
        Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    channel = Column(String(32), nullable=False, index=True)
    status = Column(String(32), default="pending", nullable=False, index=True)
    attempts = Column(Integer, default=0, nullable=False)
    next_attempt_at = Column(DateTime, nullable=True, index=True)
    last_error = Column(Text, nullable=True)
    sent_at = Column(DateTime, nullable=True)
    acted_at = Column(DateTime)
    failed_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)

    event = relationship("NotificationEvent", back_populates="deliveries")
    user = relationship("User")


class WebPushSubscription(Base):
    __tablename__ = "web_push_subscriptions"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(
        Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    endpoint = Column(Text, nullable=False, unique=True)
    p256dh_key = Column(String(128), nullable=False)
    auth_key = Column(String(64), nullable=False)
    user_agent = Column(String(500), nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow, nullable=False)

    user = relationship("User")


class WebPushDelivery(Base):
    __tablename__ = "web_push_deliveries"
    __table_args__ = (
        UniqueConstraint("event_id", "subscription_id", name="uq_web_push_delivery_event_subscription"),
    )

    id = Column(Integer, primary_key=True, index=True)
    event_id = Column(
        Integer, ForeignKey("notification_events.id", ondelete="CASCADE"), nullable=False, index=True
    )
    user_id = Column(
        Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    subscription_id = Column(
        Integer, ForeignKey("web_push_subscriptions.id", ondelete="SET NULL"), nullable=True, index=True
    )
    status = Column(String(32), default="pending", nullable=False, index=True)
    attempts = Column(Integer, default=0, nullable=False)
    next_attempt_at = Column(DateTime, nullable=True, index=True)
    last_error = Column(Text, nullable=True)
    sent_at = Column(DateTime, nullable=True)
    failed_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow, nullable=False)

    event = relationship("NotificationEvent")
    user = relationship("User")
    subscription = relationship("WebPushSubscription")


# ---------------------------------------------------------------------------
# Teams
# ---------------------------------------------------------------------------


class Team(Base):
    __tablename__ = "teams"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, unique=True, index=True, nullable=False)
    description = Column(String, nullable=True)
    owner_id = Column(
        Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True
    )
    created_at = Column(DateTime, default=datetime.utcnow)

    members = relationship(
        "TeamMember", back_populates="team", cascade="all, delete-orphan"
    )
    project_shares = relationship(
        "ProjectTeamShare", back_populates="team", cascade="all, delete-orphan"
    )


class TeamMember(Base):
    __tablename__ = "team_members"
    __table_args__ = (UniqueConstraint("team_id", "user_id", name="uq_team_member"),)

    id = Column(Integer, primary_key=True, index=True)
    team_id = Column(Integer, ForeignKey("teams.id"), nullable=False, index=True)
    user_id = Column(
        Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    is_team_admin = Column(Boolean, default=False, nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow)

    team = relationship("Team", back_populates="members")
    user = relationship("User", back_populates="team_memberships")


# ---------------------------------------------------------------------------
# Project Sharing
# ---------------------------------------------------------------------------


class ProjectUserShare(Base):
    __tablename__ = "project_user_shares"
    __table_args__ = (
        UniqueConstraint("project_id", "user_id", name="uq_project_user_share"),
    )

    id = Column(Integer, primary_key=True, index=True)
    project_id = Column(Integer, ForeignKey("projects.id"), nullable=False, index=True)
    user_id = Column(
        Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    permission = Column(String, nullable=False, default="read")
    created_at = Column(DateTime, default=datetime.utcnow)

    project = relationship("Project", back_populates="user_shares")
    user = relationship("User", back_populates="project_shares")


class ProjectTeamShare(Base):
    __tablename__ = "project_team_shares"
    __table_args__ = (
        UniqueConstraint("project_id", "team_id", name="uq_project_team_share"),
    )

    id = Column(Integer, primary_key=True, index=True)
    project_id = Column(Integer, ForeignKey("projects.id"), nullable=False, index=True)
    team_id = Column(Integer, ForeignKey("teams.id"), nullable=False, index=True)
    permission = Column(String, nullable=False, default="read")
    created_at = Column(DateTime, default=datetime.utcnow)

    project = relationship("Project", back_populates="team_shares")
    team = relationship("Team", back_populates="project_shares")


# ---------------------------------------------------------------------------
# Backup Snapshots
# ---------------------------------------------------------------------------


class UserBackupSnapshot(Base):
    """Stores point-in-time JSON snapshots of a user's data for restore."""

    __tablename__ = "user_backup_snapshots"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(
        Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    created_at = Column(DateTime, default=datetime.utcnow)
    # Full JSON blob of projects + tasks at snapshot time
    data = Column(JSON, nullable=False)

    user = relationship("User")


class ChatConversation(Base):
    __tablename__ = "chat_conversations"
    __table_args__ = (Index("ix_chat_conversations_user_updated", "user_id", "updated_at"),)

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    title = Column(String(100), nullable=False)
    updated_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())


class ChatMessage(Base):
    __tablename__ = "chat_messages"
    __table_args__ = (
        UniqueConstraint("conversation_id", "turn_id", "role", name="uq_chat_messages_turn_role"),
        Index("ix_chat_messages_conversation_id", "conversation_id", "id"),
    )

    id = Column(Integer, primary_key=True)
    conversation_id = Column(Integer, ForeignKey("chat_conversations.id", ondelete="CASCADE"), nullable=False)
    turn_id = Column(Uuid, nullable=False)
    role = Column(String(9), nullable=False)
    text = Column(Text, nullable=False)
    status = Column(String(7), nullable=False)
    error = Column(Text)
    project_id = Column(Integer)
    response_model = Column(JSON)
    task_ids = Column(JSON, nullable=False, default=list)
    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())


class ChatProposal(Base):
    __tablename__ = "chat_proposals"
    __table_args__ = (Index("ix_chat_proposals_conversation_id", "conversation_id"),)

    id = Column(Integer, primary_key=True)
    conversation_id = Column(Integer, ForeignKey("chat_conversations.id", ondelete="CASCADE"), nullable=False)
    message_id = Column(Integer, ForeignKey("chat_messages.id", ondelete="CASCADE"), nullable=False, unique=True)
    status = Column(String(12), nullable=False)
    summary = Column(Text, nullable=False)
    new_project = Column(JSON)
    rows = Column(JSON, nullable=False)
    selected = Column(JSON)
    result = Column(JSON)
    error_key = Column(String(16))
