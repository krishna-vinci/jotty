"""Add task relations.

Revision ID: e1f2a3b4c5d6
Revises: d1e2f3a4b5c6
"""
from alembic import op
import sqlalchemy as sa


revision = "e1f2a3b4c5d6"
down_revision = "d1e2f3a4b5c6"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "task_relations",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("task_id", sa.Integer(), sa.ForeignKey("tasks.id", ondelete="CASCADE"), nullable=False),
        sa.Column("other_task_id", sa.Integer(), sa.ForeignKey("tasks.id", ondelete="CASCADE"), nullable=False),
        sa.Column("kind", sa.String(16), nullable=False),
        sa.Column("created_by", sa.Integer(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("created_at", sa.DateTime(), server_default=sa.func.now(), nullable=False),
        sa.CheckConstraint("kind IN ('subtask', 'blocks', 'related')", name="ck_task_relations_kind"),
        sa.CheckConstraint("task_id <> other_task_id", name="ck_task_relations_distinct_tasks"),
        sa.UniqueConstraint("task_id", "other_task_id", "kind", name="uq_task_relations_tasks_kind"),
    )
    op.create_index("ix_task_relations_other_task_id", "task_relations", ["other_task_id"])


def downgrade() -> None:
    op.drop_index("ix_task_relations_other_task_id", table_name="task_relations")
    op.drop_table("task_relations")
