"""Add per-browser Web Push subscriptions and independent delivery tracking.

Revision ID: 8b92a3c4d5e6
Revises: 7a8192b3c4d5
"""
from alembic import op
import sqlalchemy as sa

revision = "8b92a3c4d5e6"
down_revision = "7a8192b3c4d5"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("notification_deliveries", sa.Column("next_attempt_at", sa.DateTime(), nullable=True))
    op.create_index("ix_notification_deliveries_next_attempt_at", "notification_deliveries", ["next_attempt_at"])
    op.create_table(
        "web_push_subscriptions",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("endpoint", sa.Text(), nullable=False),
        sa.Column("p256dh_key", sa.String(128), nullable=False),
        sa.Column("auth_key", sa.String(64), nullable=False),
        sa.Column("user_agent", sa.String(500), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.UniqueConstraint("endpoint", name="uq_web_push_subscriptions_endpoint"),
    )
    for column in ("id", "user_id"):
        op.create_index(f"ix_web_push_subscriptions_{column}", "web_push_subscriptions", [column])
    op.create_table(
        "web_push_deliveries",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("event_id", sa.Integer(), sa.ForeignKey("notification_events.id", ondelete="CASCADE"), nullable=False),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("subscription_id", sa.Integer(), sa.ForeignKey("web_push_subscriptions.id", ondelete="SET NULL"), nullable=True),
        sa.Column("status", sa.String(32), nullable=False),
        sa.Column("attempts", sa.Integer(), nullable=False),
        sa.Column("next_attempt_at", sa.DateTime(), nullable=True),
        sa.Column("last_error", sa.Text(), nullable=True),
        sa.Column("sent_at", sa.DateTime(), nullable=True),
        sa.Column("failed_at", sa.DateTime(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.UniqueConstraint("event_id", "subscription_id", name="uq_web_push_delivery_event_subscription"),
    )
    for column in ("id", "event_id", "user_id", "subscription_id", "status", "next_attempt_at"):
        op.create_index(f"ix_web_push_deliveries_{column}", "web_push_deliveries", [column])


def downgrade() -> None:
    op.drop_table("web_push_deliveries")
    op.drop_table("web_push_subscriptions")
    op.drop_index("ix_notification_deliveries_next_attempt_at", table_name="notification_deliveries")
    op.drop_column("notification_deliveries", "next_attempt_at")
