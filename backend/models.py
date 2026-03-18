from sqlalchemy import (
    Column,
    Integer,
    String,
    Boolean,
    DateTime,
    ForeignKey,
    Text,
    JSON,
    SmallInteger,
    UniqueConstraint,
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
    owner_id = Column(
        Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True
    )
    created_at = Column(DateTime, default=datetime.utcnow)

    tasks = relationship("Task", back_populates="project")
    user_shares = relationship(
        "ProjectUserShare", back_populates="project", cascade="all, delete-orphan"
    )
    team_shares = relationship(
        "ProjectTeamShare", back_populates="project", cascade="all, delete-orphan"
    )


class Task(Base):
    __tablename__ = "tasks"

    id = Column(Integer, primary_key=True, index=True)
    content = Column(String, nullable=False)
    description = Column(Text, nullable=True)
    # draft, pending, completed
    status = Column(String, default="pending", index=True)
    project_id = Column(Integer, ForeignKey("projects.id"), nullable=True)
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
