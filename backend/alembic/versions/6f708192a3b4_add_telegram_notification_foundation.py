"""Add telegram notification foundation

Revision ID: 6f708192a3b4
Revises: 5e6f708192a3
Create Date: 2026-03-18 20:20:00.000000

"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = "6f708192a3b4"
down_revision: Union[str, None] = "5e6f708192a3"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "users", sa.Column("telegram_chat_id", sa.String(length=64), nullable=True)
    )
    op.add_column(
        "users", sa.Column("telegram_username", sa.String(length=250), nullable=True)
    )
    op.add_column(
        "users", sa.Column("telegram_linked_at", sa.DateTime(), nullable=True)
    )
    op.add_column(
        "users",
        sa.Column(
            "telegram_notifications_enabled",
            sa.Boolean(),
            nullable=False,
            server_default=sa.true(),
        ),
    )
    op.add_column(
        "users",
        sa.Column(
            "telegram_reminder_notifications",
            sa.Boolean(),
            nullable=False,
            server_default=sa.true(),
        ),
    )
    op.add_column(
        "users",
        sa.Column(
            "telegram_subscription_notifications",
            sa.Boolean(),
            nullable=False,
            server_default=sa.true(),
        ),
    )
    op.add_column(
        "users",
        sa.Column(
            "telegram_daily_digest",
            sa.Boolean(),
            nullable=False,
            server_default=sa.false(),
        ),
    )
    op.add_column(
        "users",
        sa.Column("telegram_quiet_hours_start", sa.String(length=5), nullable=True),
    )
    op.add_column(
        "users",
        sa.Column("telegram_quiet_hours_end", sa.String(length=5), nullable=True),
    )
    op.create_index(
        op.f("ix_users_telegram_chat_id"), "users", ["telegram_chat_id"], unique=True
    )

    op.alter_column("users", "telegram_notifications_enabled", server_default=None)
    op.alter_column("users", "telegram_reminder_notifications", server_default=None)
    op.alter_column("users", "telegram_subscription_notifications", server_default=None)
    op.alter_column("users", "telegram_daily_digest", server_default=None)

    op.create_table(
        "telegram_link_tokens",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("token", sa.String(length=64), nullable=False),
        sa.Column("expires_at", sa.DateTime(), nullable=False),
        sa.Column("consumed_at", sa.DateTime(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("token"),
    )
    op.create_index(
        op.f("ix_telegram_link_tokens_id"), "telegram_link_tokens", ["id"], unique=False
    )
    op.create_index(
        op.f("ix_telegram_link_tokens_token"),
        "telegram_link_tokens",
        ["token"],
        unique=False,
    )
    op.create_index(
        op.f("ix_telegram_link_tokens_user_id"),
        "telegram_link_tokens",
        ["user_id"],
        unique=False,
    )

    op.create_table(
        "notification_events",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("kind", sa.String(length=64), nullable=False),
        sa.Column("task_id", sa.Integer(), nullable=True),
        sa.Column("reminder_id", sa.Integer(), nullable=True),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("payload", sa.JSON(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(
            ["reminder_id"], ["task_reminders.id"], ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(["task_id"], ["tasks.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "kind", "reminder_id", "user_id", name="uq_notification_event_reminder"
        ),
    )
    op.create_index(
        op.f("ix_notification_events_id"), "notification_events", ["id"], unique=False
    )
    op.create_index(
        op.f("ix_notification_events_kind"),
        "notification_events",
        ["kind"],
        unique=False,
    )
    op.create_index(
        op.f("ix_notification_events_reminder_id"),
        "notification_events",
        ["reminder_id"],
        unique=False,
    )
    op.create_index(
        op.f("ix_notification_events_task_id"),
        "notification_events",
        ["task_id"],
        unique=False,
    )
    op.create_index(
        op.f("ix_notification_events_user_id"),
        "notification_events",
        ["user_id"],
        unique=False,
    )

    op.create_table(
        "notification_deliveries",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("event_id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("channel", sa.String(length=32), nullable=False),
        sa.Column("status", sa.String(length=32), nullable=False),
        sa.Column("attempts", sa.Integer(), nullable=False),
        sa.Column("last_error", sa.Text(), nullable=True),
        sa.Column("sent_at", sa.DateTime(), nullable=True),
        sa.Column("failed_at", sa.DateTime(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=True),
        sa.ForeignKeyConstraint(
            ["event_id"], ["notification_events.id"], ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "event_id", "channel", name="uq_notification_delivery_event_channel"
        ),
    )
    op.create_index(
        op.f("ix_notification_deliveries_channel"),
        "notification_deliveries",
        ["channel"],
        unique=False,
    )
    op.create_index(
        op.f("ix_notification_deliveries_event_id"),
        "notification_deliveries",
        ["event_id"],
        unique=False,
    )
    op.create_index(
        op.f("ix_notification_deliveries_id"),
        "notification_deliveries",
        ["id"],
        unique=False,
    )
    op.create_index(
        op.f("ix_notification_deliveries_status"),
        "notification_deliveries",
        ["status"],
        unique=False,
    )
    op.create_index(
        op.f("ix_notification_deliveries_user_id"),
        "notification_deliveries",
        ["user_id"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index(
        op.f("ix_notification_deliveries_user_id"), table_name="notification_deliveries"
    )
    op.drop_index(
        op.f("ix_notification_deliveries_status"), table_name="notification_deliveries"
    )
    op.drop_index(
        op.f("ix_notification_deliveries_id"), table_name="notification_deliveries"
    )
    op.drop_index(
        op.f("ix_notification_deliveries_event_id"),
        table_name="notification_deliveries",
    )
    op.drop_index(
        op.f("ix_notification_deliveries_channel"), table_name="notification_deliveries"
    )
    op.drop_table("notification_deliveries")

    op.drop_index(
        op.f("ix_notification_events_user_id"), table_name="notification_events"
    )
    op.drop_index(
        op.f("ix_notification_events_task_id"), table_name="notification_events"
    )
    op.drop_index(
        op.f("ix_notification_events_reminder_id"), table_name="notification_events"
    )
    op.drop_index(op.f("ix_notification_events_kind"), table_name="notification_events")
    op.drop_index(op.f("ix_notification_events_id"), table_name="notification_events")
    op.drop_table("notification_events")

    op.drop_index(
        op.f("ix_telegram_link_tokens_user_id"), table_name="telegram_link_tokens"
    )
    op.drop_index(
        op.f("ix_telegram_link_tokens_token"), table_name="telegram_link_tokens"
    )
    op.drop_index(op.f("ix_telegram_link_tokens_id"), table_name="telegram_link_tokens")
    op.drop_table("telegram_link_tokens")

    op.drop_index(op.f("ix_users_telegram_chat_id"), table_name="users")
    op.drop_column("users", "telegram_quiet_hours_end")
    op.drop_column("users", "telegram_quiet_hours_start")
    op.drop_column("users", "telegram_daily_digest")
    op.drop_column("users", "telegram_subscription_notifications")
    op.drop_column("users", "telegram_reminder_notifications")
    op.drop_column("users", "telegram_notifications_enabled")
    op.drop_column("users", "telegram_linked_at")
    op.drop_column("users", "telegram_username")
    op.drop_column("users", "telegram_chat_id")
