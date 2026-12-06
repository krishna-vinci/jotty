# Project History

## 2026-12-06 - Project views Release A: UI cleanup, view shell, Table, Gantt

What changed:
- Overview: removed subtitle lines under "Overview" and "Current Tasks".
- Task input: AI Magic and Record Brain Dump are icon buttons with tooltips in the input row.
- Header: Jotty logo links to /overview.
- Project page: real view switcher (List / Table / Gantt / Kanban slot) persisted in `?view=` and localStorage; working Filters popover (search, show done, priority, labels).
- Table view: column toggles, sorting, pagination. Gantt view: date range, drag to move/resize, due-date diamonds draggable, undated toggle.

Files: `frontend-next/src/components/project-views/*`, `frontend-next/src/components/ui/table.tsx`, `frontend-next/src/app/(dashboard)/projects/[id]/project-client.tsx`, `overview-client.tsx`, `task-input.tsx`, `header.tsx`.
Spec: `docs/superpowers/specs/2026-12-06-project-views-design.md`.

Verified: `tsc --noEmit`, `eslint src` clean, `next build` passes. Repo-wide lint still has 9 pre-existing errors in `tests/web-push.*.cjs`.
Not verified: browser interaction (Chrome extension unavailable during review).
Open: Kanban view is a placeholder until Release B.

## 2026-12-06 - Project views Release B1: Kanban buckets backend

What changed:
- New `kanban_buckets` table; `projects.kanban_default_bucket_id` / `kanban_done_bucket_id`; `tasks.bucket_id` / `kanban_position`. Migration `ab12c3d4e5f6` (down_revision `9ca3b4d5e6f7`).
- Endpoints: `GET/POST /v1/projects/{id}/buckets`, `PATCH/DELETE /v1/buckets/{id}`, `POST /v1/tasks/{id}/move`. TaskResponse includes `bucket_id`, `kanban_position`.
- Lazy board init (To Do / Doing / Done), done-bucket status sync, bucket limits (409), project-row locking for concurrent board writes.

Files: `backend/routers/kanban.py`, `backend/services/kanban_service.py`, `backend/models.py`, `backend/schemas.py`, `backend/api.py`, `backend/main.py`, `backend/tests/test_kanban.py`, migration.

Verified: test_kanban 15/15, test_permissions 14/14, test_integrations 19/19 on throwaway DBs; migration upgrade/downgrade/upgrade on empty DB; upgrade on a throwaway copy of the real DB kept 73 tasks / 10 projects.
Open: migration not yet applied to the live database.
