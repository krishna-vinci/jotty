"""Add opt-in integration settings and hashed personal API tokens.

Revision ID: 7a8192b3c4d5
Revises: 6f708192a3b4
"""

from alembic import op
import sqlalchemy as sa

revision = "7a8192b3c4d5"
down_revision = "6f708192a3b4"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "users",
        sa.Column("integration_api_enabled", sa.Boolean(), nullable=False, server_default=sa.false()),
    )
    op.add_column(
        "users",
        sa.Column("integration_write_enabled", sa.Boolean(), nullable=False, server_default=sa.false()),
    )
    op.create_table(
        "integration_tokens",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("name", sa.String(100), nullable=False),
        sa.Column("prefix", sa.String(12), nullable=False),
        sa.Column("token_hash", sa.String(64), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("expires_at", sa.DateTime(), nullable=True),
        sa.Column("last_used_at", sa.DateTime(), nullable=True),
        sa.Column("revoked_at", sa.DateTime(), nullable=True),
    )
    op.create_index("ix_integration_tokens_id", "integration_tokens", ["id"])
    op.create_index("ix_integration_tokens_user_id", "integration_tokens", ["user_id"])
    op.create_index("ix_integration_tokens_token_hash", "integration_tokens", ["token_hash"], unique=True)


def downgrade() -> None:
    op.drop_table("integration_tokens")
    op.drop_column("users", "integration_write_enabled")
    op.drop_column("users", "integration_api_enabled")
