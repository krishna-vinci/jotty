"""Add project Kanban buckets and task positions.

Revision ID: ab12c3d4e5f6
Revises: 9ca3b4d5e6f7
"""
from alembic import op
import sqlalchemy as sa

revision = "ab12c3d4e5f6"
down_revision = "9ca3b4d5e6f7"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "kanban_buckets",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("project_id", sa.Integer(), sa.ForeignKey("projects.id", ondelete="CASCADE"), nullable=False),
        sa.Column("title", sa.String(250), nullable=False),
        sa.Column("position", sa.Float(), nullable=False),
        sa.Column("limit", sa.Integer(), server_default="0", nullable=False),
        sa.Column("created_at", sa.DateTime()),
        sa.Column("updated_at", sa.DateTime()),
    )
    op.create_index("ix_kanban_buckets_project_id", "kanban_buckets", ["project_id"])

    for column in ("kanban_default_bucket_id", "kanban_done_bucket_id"):
        op.add_column("projects", sa.Column(column, sa.Integer()))
        op.create_foreign_key(
            f"fk_projects_{column}", "projects", "kanban_buckets", [column], ["id"],
            ondelete="SET NULL",
        )

    op.add_column("tasks", sa.Column("bucket_id", sa.Integer()))
    op.add_column("tasks", sa.Column("kanban_position", sa.Float()))
    op.create_foreign_key(
        "fk_tasks_bucket_id", "tasks", "kanban_buckets", ["bucket_id"], ["id"],
        ondelete="SET NULL",
    )
    op.create_index("ix_tasks_bucket_id", "tasks", ["bucket_id"])


def downgrade() -> None:
    op.drop_index("ix_tasks_bucket_id", table_name="tasks")
    op.drop_constraint("fk_tasks_bucket_id", "tasks", type_="foreignkey")
    op.drop_column("tasks", "kanban_position")
    op.drop_column("tasks", "bucket_id")

    for column in ("kanban_done_bucket_id", "kanban_default_bucket_id"):
        op.drop_constraint(f"fk_projects_{column}", "projects", type_="foreignkey")
        op.drop_column("projects", column)

    op.drop_table("kanban_buckets")
