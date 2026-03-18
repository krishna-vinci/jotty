"""Add task subscriptions

Revision ID: 4d5e6f708192
Revises: 3c4d5e6f7081
Create Date: 2026-03-18 16:30:00.000000

"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = "4d5e6f708192"
down_revision: Union[str, None] = "3c4d5e6f7081"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "task_subscriptions",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("task_id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=True),
        sa.ForeignKeyConstraint(["task_id"], ["tasks.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("task_id", "user_id", name="uq_task_subscription"),
    )
    op.create_index(
        op.f("ix_task_subscriptions_id"), "task_subscriptions", ["id"], unique=False
    )
    op.create_index(
        op.f("ix_task_subscriptions_task_id"),
        "task_subscriptions",
        ["task_id"],
        unique=False,
    )
    op.create_index(
        op.f("ix_task_subscriptions_user_id"),
        "task_subscriptions",
        ["user_id"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index(
        op.f("ix_task_subscriptions_user_id"), table_name="task_subscriptions"
    )
    op.drop_index(
        op.f("ix_task_subscriptions_task_id"), table_name="task_subscriptions"
    )
    op.drop_index(op.f("ix_task_subscriptions_id"), table_name="task_subscriptions")
    op.drop_table("task_subscriptions")
