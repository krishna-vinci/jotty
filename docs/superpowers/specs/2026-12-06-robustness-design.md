# Robustness features - design

Date: 2026-12-06
Classification: architectural (6 migrations' worth of schema, new services, compose changes, offline sync).
Reference behaviour: Vikunja (`vikunja/pkg/models/task_relation.go`, `saved_filters.go`, frontend quick-actions) where noted. Code is not copied.

## Decisions (recommended defaults; user may override at plan approval)

| # | Question | Decision |
|---|---|---|
| D1 | Delete semantics | Soft delete: `tasks.deleted_at`. Trash page restores. Purge after 30 days in the existing backend worker loop. |
| D2 | Undo scope | Toast with Undo for: complete/uncomplete, delete, move project, kanban move, bulk actions. 6 s window. Undo = inverse API call (no server-side undo stack). |
| D3 | Activity storage | `task_events` row per mutation with JSON field diff (`{field: [old, new]}`), actor, timestamp. No retention limit. |
| D4 | Search | Server-side Postgres `ILIKE` over task content/description, project names, label titles; limit 20 per type. No full-text index yet. |
| D5 | Bell | Reads existing `notification_events` for the user; unread = `created_at > users.notifications_seen_at`. |
| D6 | Project delete | Soft archive first (`projects.archived_at`); hard delete only for empty or archived projects, owner/admin only, cascades soft-delete of tasks. |
| D7 | Saved filters | Server-side table, filter JSON = same shape as frontend `TaskFilters` plus optional `project_ids`, due range. Appear in sidebar; open `/filters/{id}` rendering List/Table views. |
| D8 | Relations | Vikunja kinds subset: `subtask` (parent/child), `blocks` (blocked_by is the inverse view), `related`. Stored once, inverse derived. Cycle prevention for subtask and blocks. |
| D9 | Offline | Service worker caches app shell + GET `/api/v1/tasks*` and `/api/v1/projects*` (network-first). Task mutations (POST/PATCH/DELETE `/v1/tasks*`, `/move`) queue in IndexedDB when offline and replay in order on reconnect. Conflict rule: PATCH carries `If-Unmodified-Since: <task.updated_at>`; server returns 412 when stale; client drops that queued item and shows a toast with the server value. |
| D10 | Backups | `backup` service in docker-compose.yml using `postgres:15` image: `pg_dump -Fc` nightly at 03:00 local into bind-mounted `./backups/`, keep 14 daily + 8 weekly. `scripts/restore-backup.sh` + docs. `backups/` gitignored. |
| D11 | E2E | Playwright in `frontend-next` (devDependency). Separate compose project `jotty-e2e` (`docker-compose.e2e.yml`) with own db volume and ports `E2E_BACKEND_PORT` / `E2E_FRONTEND_PORT` (defaults 8941/8942). Seed script creates test user + fixtures. Never touches the live stack. |

## Release C - Safety net

Backend (C1):
- `tasks.deleted_at` (nullable, indexed). `task_access_condition` excludes deleted rows; `require_task` 404s deleted. Notification worker joins, kanban queries, export skip deleted.
- `DELETE /v1/tasks/{id}` -> soft delete (sets `deleted_at`, records event). `GET /v1/trash` -> deleted tasks visible to caller (owner or project write). `POST /v1/tasks/{id}/restore`. `DELETE /v1/trash/{id}` hard delete. Purge job: hard delete rows with `deleted_at < now - 30d`, once per hour from the worker loop.
- `task_events` (id, task_id FK CASCADE, actor_id FK users SET NULL, kind: created|updated|moved|deleted|restored|relation_added|relation_removed, changes JSON, created_at). Hooks in create/patch/move/delete/restore/bulk. `GET /v1/tasks/{id}/events` (task read) newest first, limit 100.
- `POST /v1/tasks/bulk` `{task_ids: int[1..200], action: "complete"|"reopen"|"delete"|"move_project"|"add_label"|"remove_label"|"set_priority"|"set_due", value?}` -> `{updated: Task[], failed: [{id, detail}]}`. Each task permission-checked; all-or-nothing per task, not per batch.
- Optional `If-Unmodified-Since` on `PATCH /v1/tasks/{id}` -> 412 when `task.updated_at` is newer (used by offline replay; groundwork here).

Backups (C2): compose service, scripts, docs as D10.

Frontend (C3):
- `lib/undo.ts`: `toastWithUndo(message, undoFn)` via sonner action.
- Undo wired into List/Table/Gantt/Kanban/TaskDetails for D2 actions.
- Trash page `/settings/trash` (restore, delete forever with confirm, empty states).
- Activity tab in TaskDetails (timeline: actor, relative time, field changes humanized).
- Bulk selection in List and Table: checkbox column / shift-click range, sticky action bar (Complete, Reopen, Move to project, Add label, Priority, Due date, Delete), select-all-visible, Esc clears.

## Release D - Navigation

Backend (D1):
- `GET /v1/search?q=&limit=` -> `{tasks: Task[], projects: Project[], labels: Label[]}`; q >= 1 char; access rules applied; deleted excluded.
- `GET /v1/notifications?limit=30` -> events for user with task title, kind, created_at, `unread` flag; `POST /v1/notifications/seen` sets `users.notifications_seen_at`.
- Projects: `color` (hex, nullable), `archived_at`; `PATCH` accepts `color`, `archived` bool; `POST /v1/projects/{id}/duplicate` (copies project, buckets, non-deleted tasks with labels; not shares); `DELETE /v1/projects/{id}` per D6 (409 otherwise). `GET /v1/projects?include_archived=true`. Inbox project cannot be archived or deleted.
- `saved_filters` (id, owner_id, title, filters JSON, created_at, updated_at); CRUD under `/v1/filters`; `GET /v1/filters/{id}/tasks` evaluates server-side (search, done, priority, labels, project_ids, due_from/due_to).

Frontend (D2):
- Command palette (Cmd/Ctrl+K and header search icon): debounced search, sections Tasks/Projects/Labels/Actions (new task, go to view, settings), keyboard nav.
- Bell popover: unread dot, list, mark seen on open, click opens task.
- Project "..." menu: rename (inline), color picker (preset swatches), favorite, duplicate, archive/unarchive, delete (confirm with typed name). Sidebar shows color dots and hides archived (toggle "Show archived").
- Saved filters: "Save as filter" in Filters popover; sidebar "Filters" section; `/filters/[id]` page with List/Table views, rename/delete.

## Release E - Structure

Backend (E1):
- `task_relations` (id, task_id, other_task_id, kind subtask|blocks|related, created_by, created_at; unique (task_id, other_task_id, kind)). For subtask: task_id = parent.
- `GET /v1/tasks/{id}/relations` -> `{parent, subtasks, blocks, blocked_by, related}` (TaskSummary: id, content, status, project_id). `POST /v1/tasks/{id}/relations` `{other_task_id, kind}`; `DELETE /v1/tasks/{id}/relations/{relation_id}`. Both tasks must be readable; write needed on task_id. Reject self-relation, duplicate, second parent (409), cycles (409).
- `TaskResponse` gains `parent_id`, `subtask_count`, `subtask_done_count`, `blocked_by_count`. Soft-deleted tasks hidden from relations.
- Events recorded (relation_added/removed).

Frontend (E2):
- TaskDetails "Relations" section: parent breadcrumb, subtasks checklist with progress + add (create new or link existing via search), blocks/blocked by/related lists with remove.
- List view: subtasks nested under parent (collapsible), progress chip. Kanban/Table: progress chip, "Blocked" badge.
- Gantt: dependency arrows from blocker end to blocked start (SVG overlay), red when violated.

## Release F - Offline + E2E

F1 (Sonnet): service worker app-shell + GET caching (D9); `lib/offline-queue.ts` (IndexedDB, idb-free minimal wrapper), `fetchApiClient` integration for task mutations, replay on `online`, offline banner with pending count, 412 handling. Temp IDs for tasks created offline (negative ids) mapped after replay.
F2 (Sonnet): Playwright + e2e stack (D11): seed, specs for login, overview, four views (incl. drag-and-drop), filters, bulk, undo, trash, palette, bell, project menu, saved filters, relations, offline (context.setOffline). `npm run e2e` script. Screenshots on failure only.

## Out of scope

Recurring-task exceptions, attachments, collaboration presence, mobile apps.
