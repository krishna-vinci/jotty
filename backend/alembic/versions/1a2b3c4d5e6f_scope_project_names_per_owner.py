"""Scope project names per owner

Revision ID: 1a2b3c4d5e6f
Revises: 9d88b619c1c4
Create Date: 2026-03-17 17:30:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = "1a2b3c4d5e6f"
down_revision: Union[str, None] = "9d88b619c1c4"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.drop_index(op.f("ix_projects_name"), table_name="projects")
    op.create_index(op.f("ix_projects_name"), "projects", ["name"], unique=False)
    op.create_unique_constraint(
        "uq_projects_owner_name",
        "projects",
        ["owner_id", "name"],
    )


def downgrade() -> None:
    op.drop_constraint("uq_projects_owner_name", "projects", type_="unique")
    op.drop_index(op.f("ix_projects_name"), table_name="projects")
    op.create_index(op.f("ix_projects_name"), "projects", ["name"], unique=True)
