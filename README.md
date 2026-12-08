# Jotty

Jotty is a full-stack, self-hosted task manager built for fast capture, structured planning, and local-first deployment. It combines a modern Next.js interface with a FastAPI backend, PostgreSQL persistence, an AI assistant, a Telegram bot, and Docker-based deployment.

![Overview](docs/screenshots/overview.png)

| Kanban | Gantt |
| --- | --- |
| ![Kanban board](docs/screenshots/kanban.png) | ![Gantt chart](docs/screenshots/gantt.png) |

| Assistant | Mobile |
| --- | --- |
| ![Assistant proposing a project plan](docs/screenshots/assistant.png) | <img src="docs/screenshots/mobile.png" alt="Overview on a phone" width="260"> |

Screenshots use demo data and a scripted assistant reply.

## Tech Stack

- **Frontend:** Next.js 16, React 19, TypeScript, Tailwind CSS 4, shadcn/ui
- **Backend:** FastAPI, SQLAlchemy, Pydantic, Alembic
- **Database:** PostgreSQL 15
- **Auth & Security:** JWT auth, optional TOTP two-factor authentication
- **AI & Input:** OpenAI-compatible text ingestion, local speech-to-text support
- **Infra:** Docker Compose for local and self-hosted deployment

## Project Highlights

- Full-stack architecture with a typed React frontend, Python API backend, and PostgreSQL persistence.
- AI-assisted capture flows for text and voice input, including review before task creation.
- Timezone-aware scheduling with recurring tasks, labels, favorites, and project organization.
- Security-focused account management with JWT auth, password flows, and optional TOTP 2FA.
- Self-hosted deployment path powered by Docker Compose and environment-driven configuration.

## What Jotty Supports

### Planning and execution

- quick task capture with natural date parsing
- due dates, start dates, end dates, and recurring task rules
- labels, favorites, and project-based organization
- inbox-style flow for tasks without a project
- list, table, Gantt, and Kanban project views
- subtasks and task relations, saved filters, and a command palette
- bulk actions, undo, trash, and per-task activity
- completed tasks folded away from active work

### AI-assisted input

- text-to-task draft generation
- voice-to-task ingestion flow
- draft review before saving tasks to the main list
- Assistant chat that answers questions about your tasks and proposes changes; nothing is saved until you select Apply

### Reminders and Telegram

- browser push reminders, opt-in per device
- Telegram bot setup from Settings, with no public webhook needed
- daily digest, quiet hours, and Done / Snooze / Tomorrow buttons on reminders
- `/today` and `/add` commands, plus text and voice messages to the Assistant

### Account and security

- local username or email login
- JWT session authentication
- optional TOTP enrollment, verification, and disable flow
- bootstrap admin user from environment variables

### Data portability

- export and backup actions from settings
- scheduled PostgreSQL backups with a restore script
- personal-token API and an optional MCP server for AI agents
- Docker-based local development and self-hosted deployment path

## Architecture

```text
frontend-next/   Next.js application (App Router, TypeScript, shadcn/ui)
backend/         FastAPI app, routers, services, models, Alembic migrations
mcp_server/      Optional Go MCP server
e2e/             Fixtures and fake services for the Playwright suite
docker-compose.yml
docker-compose.dev.yml
.env.example
```

## Getting Started

### Prerequisites

- Docker
- Docker Compose

### 1. Configure environment variables

Copy the template and fill in your own values:

```bash
cp .env.example .env
```

Important values:

- `BACKEND_PORT`
- `FRONTEND_PORT`
- `DATABASE_URL`
- `JWT_SECRET`
- `ADMIN_USERNAME`
- `ADMIN_EMAIL`
- `ADMIN_PASSWORD`
- `PUBLIC_URL`

Optional integrations:

- `OPENAI_API_KEY`
- `OPENAI_BASE_URL`
- `OPENAI_MODEL`
- `SPEACHES_PORT`

Voice capture selects a transcription provider with `STT_PROVIDER`:

- `whisper` uses local Speaches by default. The `STT_BASE_URL`, `STT_MODEL`, and
  `STT_API_KEY` settings can point it at a hosted Whisper service.
- `parakeet` uses NVIDIA Parakeet TDT 0.6B v3 on VLM Run. Set
  `VLM_RUN_API_KEY` in the server's `.env` file.

Recreate the backend after switching providers with
`docker compose up -d --no-deps backend`. The `OPENAI_*` settings separately
control how Jotty turns a transcript into editable task drafts.

### Optional Pi SDK for task drafting and the Assistant

To pick a drafting model in **Settings → Models**, set `PI_DRAFT_URL=http://pi-draft:8787`
and `PI_AGENT_DIR` to the absolute path of your private Pi agent directory in the
server's `.env`. The Pi service runs as UID 1000 and needs read/write access to
that directory to use and refresh existing Pi credentials. Keep the directory
outside the repository. Its `auth.json` and custom `models.json` stay on the server.

```sh
docker compose --profile pi up -d --build pi-draft backend
```

An administrator chooses the instance-wide drafting model from authenticated Pi
providers. The selection is persisted and takes effect when saved. Choose
**Server default** to use the `OPENAI_*` configuration. Voice recordings use the
separate speech-to-text provider, then send the transcript to the selected drafting model.

### 2. Start the development stack

```bash
docker compose -f docker-compose.dev.yml up
```

Services:

- `backend` - FastAPI API with reload
- `frontend` - Next.js app
- `db` - PostgreSQL 15
- `speaches` - local speech-to-text service

### 3. Open the app

- Frontend: `http://localhost:${FRONTEND_PORT}`
- Backend API: `http://localhost:${BACKEND_PORT}`
- API docs: `http://localhost:${BACKEND_PORT}/docs`

If you enable `DEV_HTTPS=true`, open the frontend over `https://localhost:${FRONTEND_PORT}` instead.

## Backend Surface

Main API areas include:

- `/v1/auth` - registration, login, profile, password flows
- `/v1/totp` - two-factor authentication setup and verification
- `/v1/tasks` - task CRUD, status updates, favorites, labels
- `/v1/projects` - project CRUD and project organization
- `/v1/ingest/text` - AI-assisted task draft generation from text
- `/v1/ingest/voice` - speech-to-task ingestion
- `/v1/export` - export and backup snapshot actions

## Database and Migrations

Alembic migrations live in `backend/alembic/versions`.

In Docker-based development, migrations are applied when the backend container starts. To run them manually:

```bash
docker compose -f docker-compose.dev.yml exec backend sh -c "cd backend && alembic upgrade head"
```

## Backups

Scheduled PostgreSQL backups and restore instructions are covered in [Backups](docs/backups.md).

## Open-Source Readiness Notes

- Keep real credentials and tokens out of `.env` before publishing publicly.
- Use `.env.example` as the safe template for contributors.
- Read service ports from `.env` instead of assuming defaults.

## Status

Jotty is actively evolving as a self-hosted productivity app focused on fast capture, strong task structure, and practical developer-owned infrastructure.

## Dedicated integration API and Go MCP

Settings > External API provides opt-in account access, write controls, and
named, expiring, revocable personal tokens. The dedicated `/api/external` API
uses these tokens independently of browser sessions. The optional Go MCP service
provides 43 tools over stdio or authenticated HTTP. See
[External API](docs/external-api.md) and [Go MCP setup](docs/mcp.md).

## Browser reminder notifications

Web Push reminders are available in Settings > Notifications, with opt-in per
browser/device, a test action, and direct task links. Configure persistent VAPID
keys and use trusted HTTPS (or localhost for development). Admins can connect a
Telegram bot in Settings > Notifications for actionable reminders, daily digests,
and Assistant conversations. See [notification setup](docs/notifications.md).
