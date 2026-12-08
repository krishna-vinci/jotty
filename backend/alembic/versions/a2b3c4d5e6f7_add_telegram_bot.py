"""Add Telegram polling, digest scheduling and reminder actions.

Revision ID: a2b3c4d5e6f7
Revises: f1a2b3c4d5e6
"""
from alembic import op
import sqlalchemy as sa


revision = "a2b3c4d5e6f7"
down_revision = "f1a2b3c4d5e6"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bot = op.create_table(
        "telegram_bot",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=False),
        sa.Column("token", sa.Text()),
        sa.Column("bot_id", sa.BigInteger()),
        sa.Column("username", sa.String(250)),
        sa.Column("last_update_id", sa.BigInteger()),
        sa.Column("updated_at", sa.DateTime(), nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint("id = 1", name="ck_telegram_bot_singleton"),
    )
    op.bulk_insert(bot, [{"id": 1}])
    op.add_column("users", sa.Column("telegram_digest_time", sa.String(5), nullable=False, server_default="08:00"))
    op.add_column("users", sa.Column("telegram_digest_sent_on", sa.Date()))
    op.add_column("users", sa.Column("telegram_conversation_id", sa.Integer()))
    op.create_foreign_key(
        "fk_users_telegram_conversation", "users", "chat_conversations",
        ["telegram_conversation_id"], ["id"], ondelete="SET NULL",
    )
    op.add_column("telegram_link_tokens", sa.Column("chat_id", sa.String(64)))
    op.add_column("notification_deliveries", sa.Column("acted_at", sa.DateTime()))


def downgrade() -> None:
    op.drop_column("notification_deliveries", "acted_at")
    op.drop_column("telegram_link_tokens", "chat_id")
    op.drop_constraint("fk_users_telegram_conversation", "users", type_="foreignkey")
    op.drop_column("users", "telegram_conversation_id")
    op.drop_column("users", "telegram_digest_sent_on")
    op.drop_column("users", "telegram_digest_time")
    op.drop_table("telegram_bot")
