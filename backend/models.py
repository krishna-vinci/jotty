from sqlalchemy import Column, Integer, String, Boolean, DateTime, ForeignKey, Text, JSON, UniqueConstraint
from sqlalchemy.orm import relationship, declarative_base
from datetime import datetime

Base = declarative_base()

class Project(Base):
    __tablename__ = "projects"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, unique=True, index=True, nullable=False)
    description = Column(String, nullable=True)
    prompt = Column(Text, nullable=True)
    is_persistent = Column(Boolean, default=False)
    created_at = Column(DateTime, default=datetime.utcnow)

    tasks = relationship("Task", back_populates="project")
    user_shares = relationship("ProjectUserShare", back_populates="project", cascade="all, delete-orphan")
    team_shares = relationship("ProjectTeamShare", back_populates="project", cascade="all, delete-orphan")

class Task(Base):
    __tablename__ = "tasks"

    id = Column(Integer, primary_key=True, index=True)
    content = Column(String, nullable=False)
    status = Column(String, default="pending", index=True)  # draft, pending, completed
    project_id = Column(Integer, ForeignKey("projects.id"), nullable=True)
    tags = Column(JSON, default=list)
    created_at = Column(DateTime, default=datetime.utcnow)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)

    project = relationship("Project", back_populates="tasks")


class Team(Base):
    __tablename__ = "teams"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, unique=True, index=True, nullable=False)
    description = Column(String, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)

    members = relationship("TeamMember", back_populates="team", cascade="all, delete-orphan")
    project_shares = relationship("ProjectTeamShare", back_populates="team", cascade="all, delete-orphan")


class TeamMember(Base):
    __tablename__ = "team_members"
    __table_args__ = (
        UniqueConstraint("team_id", "member_identifier", name="uq_team_member_identifier"),
    )

    id = Column(Integer, primary_key=True, index=True)
    team_id = Column(Integer, ForeignKey("teams.id"), nullable=False, index=True)
    member_identifier = Column(String, nullable=False, index=True)
    is_team_admin = Column(Boolean, default=False, nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow)

    team = relationship("Team", back_populates="members")


class ProjectUserShare(Base):
    __tablename__ = "project_user_shares"
    __table_args__ = (
        UniqueConstraint("project_id", "member_identifier", name="uq_project_user_share"),
    )

    id = Column(Integer, primary_key=True, index=True)
    project_id = Column(Integer, ForeignKey("projects.id"), nullable=False, index=True)
    member_identifier = Column(String, nullable=False, index=True)
    permission = Column(String, nullable=False, default="read")
    created_at = Column(DateTime, default=datetime.utcnow)

    project = relationship("Project", back_populates="user_shares")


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
