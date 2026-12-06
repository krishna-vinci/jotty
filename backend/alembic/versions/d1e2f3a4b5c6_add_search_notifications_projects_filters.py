"""Add notification markers, project metadata, and saved filters.

Revision ID: d1e2f3a4b5c6
Revises: c1d2e3f4a5b6
"""
from alembic import op
import sqlalchemy as sa

revision = "d1e2f3a4b5c6"
down_revision = "c1d2e3f4a5b6"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("users", sa.Column("notifications_seen_at", sa.DateTime(), nullable=True))
    op.add_column("projects", sa.Column("color", sa.String(7), nullable=True))
    op.add_column("projects", sa.Column("archived_at", sa.DateTime(), nullable=True))
    op.create_table(
        "saved_filters",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("owner_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("title", sa.String(250), nullable=False),
        sa.Column("filters", sa.JSON(), nullable=False),
        sa.Column("created_at", sa.DateTime(), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), server_default=sa.func.now(), nullable=False),
        sa.UniqueConstraint("owner_id", "title", name="uq_saved_filters_owner_title"),
    )
    op.create_index("ix_saved_filters_owner_id", "saved_filters", ["owner_id"])


def downgrade() -> None:
    op.drop_index("ix_saved_filters_owner_id", table_name="saved_filters")
    op.drop_table("saved_filters")
    op.drop_column("projects", "archived_at")
    op.drop_column("projects", "color")
    op.drop_column("users", "notifications_seen_at")
