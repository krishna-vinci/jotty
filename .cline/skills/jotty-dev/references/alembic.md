# Jotty Database Migrations — Alembic

Jotty uses **Alembic** for all schema changes. The `Base.metadata.create_all()` in `main.py` lifespan is a dev convenience only and must never be relied upon for production deployments. On remote servers, Alembic is the only safe way to evolve the schema without missing columns, type mismatches, or broken tables.

---

## One-Time Setup (if not already done)

### 1. Install Alembic (already in requirements.txt)
```
alembic==1.13.3
```

### 2. Initialize Alembic in the backend directory
```bash
cd backend
alembic init alembic
```

This creates:
```
backend/
├── alembic/
│   ├── env.py           ← configure this to use your async engine
│   ├── script.py.mako   ← migration file template
│   └── versions/        ← generated migration files go here
└── alembic.ini          ← points to versions dir and DB URL
```

### 3. Configure alembic.ini
```ini
# alembic.ini
[alembic]
script_location = alembic
sqlalchemy.url = postgresql+asyncpg://postgres:1122@db:5432/postgres
# In production, override via environment variable in env.py instead of hardcoding here
```

### 4. Configure alembic/env.py for async
```python
# alembic/env.py
import asyncio
from logging.config import fileConfig
from sqlalchemy.ext.asyncio import create_async_engine
from alembic import context
import os
import sys

# Make sure backend package is importable
sys.path.insert(0, os.path.dirname(os.path.dirname(__file__)))

from backend.models import Base
from backend.config import settings

config = context.config
if config.config_file_name:
    fileConfig(config.config_file_name)

target_metadata = Base.metadata


def get_url():
    return settings.DATABASE_URL  # pulls from env / .env file


def run_migrations_offline() -> None:
    url = get_url()
    context.configure(
        url=url,
        target_metadata=target_metadata,
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
    )
    with context.begin_transaction():
        context.run_migrations()


def do_run_migrations(connection):
    context.configure(connection=connection, target_metadata=target_metadata)
    with context.begin_transaction():
        context.run_migrations()


async def run_migrations_online() -> None:
    connectable = create_async_engine(get_url(), future=True)
    async with connectable.connect() as connection:
        await connection.run_sync(do_run_migrations)
    await connectable.dispose()


if context.is_offline_mode():
    run_migrations_offline()
else:
    asyncio.run(run_migrations_online())
```

---

## Daily Workflow — Adding or Changing a Column

### Step 1: Edit models.py
```python
# Example: adding due_at and priority to Task
class Task(Base):
    __tablename__ = "tasks"
    ...
    due_at   = Column(DateTime, nullable=True)       # new column
    priority = Column(SmallInteger, nullable=True)   # new column
```

### Step 2: Generate migration
```bash
# From the project root (where alembic.ini lives, or use -c to point at it)
alembic revision --autogenerate -m "add due_at and priority to tasks"
```

This creates `backend/alembic/versions/xxxx_add_due_at_and_priority_to_tasks.py`.

### Step 3: Review the generated file
**Always review before applying.** Autogenerate is smart but not perfect — it can miss:
- Renamed columns (detects as drop + add, which loses data — fix manually)
- Server defaults that need data backfill
- Index changes on expressions

```python
# Example generated migration
def upgrade() -> None:
    op.add_column('tasks', sa.Column('due_at', sa.DateTime(), nullable=True))
    op.add_column('tasks', sa.Column('priority', sa.SmallInteger(), nullable=True))

def downgrade() -> None:
    op.drop_column('tasks', 'priority')
    op.drop_column('tasks', 'due_at')
```

### Step 4: Apply locally
```bash
alembic upgrade head
```

### Step 5: Commit the migration file
The generated file in `alembic/versions/` MUST be committed to git. It's the source of truth for every server.

---

## Production Deployment Flow

### Docker entrypoint (backend/entrypoint.sh)
```bash
#!/bin/sh
set -e

echo "Running Alembic migrations..."
alembic upgrade head
echo "Migrations complete."

exec python backend/main.py
```

Make it executable: `chmod +x backend/entrypoint.sh`

### Dockerfile — use entrypoint
```dockerfile
# At the end of backend/Dockerfile, replace CMD with:
COPY entrypoint.sh /app/entrypoint.sh
RUN chmod +x /app/entrypoint.sh
CMD ["/app/entrypoint.sh"]
```

### docker-compose.yml — no change needed
The entrypoint handles migrations. On `docker compose up` or `docker compose pull && docker compose up -d`:
1. Container starts
2. `alembic upgrade head` runs — applies any new migration files from the image
3. FastAPI starts

This works correctly for:
- **Fresh install** (empty DB): Alembic creates all tables from scratch via migrations
- **Update on existing server**: Alembic detects current DB version, applies only new migrations
- **No changes**: Alembic detects "already at head", exits cleanly, FastAPI starts

### Removing create_all from main.py (production hardening)
Once Alembic is set up, remove or guard `create_all` to avoid it masking migration errors:
```python
# In main.py lifespan — remove the create_all block entirely, or guard with env var:
if os.getenv("DEV_CREATE_ALL", "false").lower() == "true":
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
```

---

## Common Migration Scenarios

### Add a nullable column (safe, zero-downtime)
```python
def upgrade():
    op.add_column('tasks', sa.Column('notes', sa.Text(), nullable=True))
```

### Add a non-nullable column with default (backfill required)
```python
def upgrade():
    # Add as nullable first
    op.add_column('tasks', sa.Column('color', sa.String(7), nullable=True))
    # Backfill existing rows
    op.execute("UPDATE tasks SET color = '#6366f1' WHERE color IS NULL")
    # Now make non-nullable
    op.alter_column('tasks', 'color', nullable=False)
```

### Add an index
```python
def upgrade():
    op.create_index('ix_tasks_due_at', 'tasks', ['due_at'])

def downgrade():
    op.drop_index('ix_tasks_due_at', 'tasks')
```

### Rename a column (NEVER drop + add — data loss)
```python
def upgrade():
    op.alter_column('tasks', 'old_name', new_column_name='new_name')

def downgrade():
    op.alter_column('tasks', 'new_name', new_column_name='old_name')
```

### Add a new table
Autogenerate handles this. Just add the model class to `models.py` and run `--autogenerate`.

### Drop a column (destructive — be careful)
```python
def upgrade():
    op.drop_column('tasks', 'deprecated_field')

def downgrade():
    op.add_column('tasks', sa.Column('deprecated_field', sa.String(), nullable=True))
```

---

## Alembic Commands Reference

```bash
# Check current DB version
alembic current

# Show pending migrations
alembic history --verbose

# Apply all pending migrations
alembic upgrade head

# Apply next N migrations
alembic upgrade +2

# Roll back last migration
alembic downgrade -1

# Roll back to specific revision
alembic downgrade abc123

# Generate new migration (autogenerate from model changes)
alembic revision --autogenerate -m "description of change"

# Generate empty migration (for custom SQL, data migrations)
alembic revision -m "backfill user preferences"

# Check if autogenerate detects changes correctly (dry run)
alembic check
```

---

## Multi-Server Deployment Checklist

When pushing a schema change to a remote server (or multiple servers):

1. ✅ `models.py` updated with new columns/tables
2. ✅ `alembic revision --autogenerate -m "..."` run locally
3. ✅ Generated migration file reviewed and looks correct
4. ✅ Migration file committed to git and pushed
5. ✅ On server: `docker compose pull` (pulls new image with the migration file baked in)
6. ✅ On server: `docker compose up -d` (entrypoint runs `alembic upgrade head` automatically)
7. ✅ Check logs: `docker compose logs backend | head -20` — confirm "Migrations complete."

**Never**: SSH to a production server and manually run `ALTER TABLE`. Always go through Alembic.
