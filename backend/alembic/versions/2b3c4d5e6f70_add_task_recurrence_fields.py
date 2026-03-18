"""Add task recurrence fields

Revision ID: 2b3c4d5e6f70
Revises: 1a2b3c4d5e6f
Create Date: 2026-03-17 18:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = "2b3c4d5e6f70"
down_revision: Union[str, None] = "1a2b3c4d5e6f"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("tasks", sa.Column("repeat_after", sa.Integer(), nullable=True))
    op.add_column(
        "tasks",
        sa.Column("repeat_mode", sa.SmallInteger(), nullable=False, server_default="0"),
    )
    op.create_index(op.f("ix_tasks_repeat_after"), "tasks", ["repeat_after"], unique=False)


def downgrade() -> None:
    op.drop_index(op.f("ix_tasks_repeat_after"), table_name="tasks")
    op.drop_column("tasks", "repeat_mode")
    op.drop_column("tasks", "repeat_after")
