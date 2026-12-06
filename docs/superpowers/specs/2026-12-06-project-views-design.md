# Project views (List / Table / Gantt / Kanban) and UI cleanup - design

Date: 2026-12-06
Classification: architectural (new tables, migration, new endpoints, four views).
Reference: `vikunja/frontend/src/components/project/views/` (ProjectKanban.vue, ProjectGantt.vue, ProjectTable.vue). Behaviour is modeled on Vikunja; code is not copied.

## Decisions (approved by user)

- Kanban: Vikunja-style per-project buckets with a default bucket and a done bucket.
- Gantt: custom React build, no gantt library.
- Drag and drop: `@dnd-kit/core` + `@dnd-kit/sortable`.
- Implementers: Codex (gpt-6.2-sol high) for backend, Sonnet subagent for frontend.

## 1. Quick fixes

1. Overview: remove the subtitle under "Overview" ("Capture tasks quickly...") and the "Current Tasks" helper line.
2. Task input: "AI Magic" and "Record Brain Dump" become icon-only buttons (Wand2, Mic / Square while recording, Loader2 while busy) placed in the input row next to Add, each with a shadcn Tooltip and `aria-label`. Recording state shows a red pulsing mic button.
3. Header: the "J" logo + "Jotty" text is a `next/link` to `/overview`.

## 2. View shell (project page)

- Segmented view switcher: List, Table, Gantt, Kanban. Active view in URL `?view=list|table|gantt|kanban` (default list), last choice remembered per project in localStorage (try/catch).
- Project title row left-aligned, project "..." menu stays as is (out of scope).
- Filters popover (shared by all views, client-side): search text, show done tasks (default off for List/Table/Gantt, Kanban always shows all), priority (any / 1-5), labels (multi). Active filter count badge on the button.
- One `tasks` state in `project-client.tsx`; views receive `tasks` + `onTaskUpdate` + `onOpenTask`. All edits PATCH `/v1/tasks/{id}` optimistically and roll back with a toast on failure.

## 3. Table view

- Columns: #, Done, Title, Priority, Labels, Due, Start, End, Created, Updated. Column visibility toggle (popover of checkboxes), stored in localStorage per project. Default: Done, Title, Priority, Labels, Due.
- Sortable headers (click asc/desc), default sort: id desc. Nulls last.
- Client pagination 50 rows/page.
- Click title opens TaskDetails; checkbox toggles done.
- Mobile: horizontal scroll inside the table container only (no page scroll).

## 4. Gantt view

- Bars from `start_date`..`end_date`. Task with only `due_date`: diamond marker on that day. Task with no dates: hidden unless "Show tasks without dates" is on; then listed with an empty track, and clicking a day in its track sets start=end=that day.
- Range picker (from/to), default today-7 .. today+30. Day columns, weekend shading, month labels, today line.
- Drag bar body to move (keeps duration), drag left/right edge to resize. Snap to day. PATCH `start_date`/`end_date` on drop. Pointer events (works on touch).
- Left column: task titles (sticky). Click bar or title opens TaskDetails. Done tasks shown dimmed.
- Dates are rendered in the user's timezone via existing `lib/timezone.ts` helpers.

## 5. Kanban (backend)

### Data

New table `kanban_buckets`:
| column | type |
|---|---|
| id | int pk |
| project_id | int fk projects.id ON DELETE CASCADE, indexed |
| title | varchar(250) not null |
| position | float not null |
| limit | int not null default 0 (0 = no limit) |
| created_at, updated_at | datetime |

`projects`: add `kanban_default_bucket_id`, `kanban_done_bucket_id` (int, nullable, fk kanban_buckets.id ON DELETE SET NULL, use_alter).
`tasks`: add `bucket_id` (int nullable fk kanban_buckets.id ON DELETE SET NULL, indexed), `kanban_position` (float nullable).

Alembic migration after head `9ca3b4d5e6f7`. Downgrade drops all of the above.

### Rules

1. Lazy init: first `GET /v1/projects/{id}/buckets` on a project with no buckets creates "To Do" (default), "Doing", "Done" (done bucket), positions 1024/2048/3072. Every project task with no bucket is placed: completed -> done bucket, else default bucket; positions by id.
2. Every GET also places any project task with `bucket_id` null (or pointing to another project's bucket) using the same rule, so tasks created elsewhere show up.
3. Task create in a project that has buckets: default bucket, position = max + 1024.
4. Task PATCH `status` -> completed: move to done bucket (if set). completed -> pending while in done bucket: move to default bucket.
5. Task PATCH `project_id`: bucket reset to new project's default (or null if none).
6. Move endpoint into the done bucket sets status completed; out of the done bucket sets pending.
7. Bucket limit: moving into a full bucket (count >= limit, limit > 0, task not already in it) -> 409 `{"detail": "Bucket limit reached"}`.
8. Delete bucket: 409 if it is the last bucket. Its tasks move to default bucket; if deleting the default, the lowest-position remaining bucket becomes default. Deleting the done bucket clears `kanban_done_bucket_id`.
9. Permissions: read endpoints need project read; writes need project write (existing `require_project` / `require_task` in `backend/permissions.py`).

### Endpoints (under `/api/v1`)

- `GET /projects/{project_id}/buckets` -> `[{id, project_id, title, position, limit, is_default, is_done}]` ordered by position.
- `POST /projects/{project_id}/buckets` body `{title, limit?=0}` -> bucket (position = max + 1024).
- `PATCH /buckets/{bucket_id}` body `{title?, position?, limit?, is_default?: true, is_done?: bool}` -> bucket. `is_done: true` sets project done bucket; `false` clears it if it was this one.
- `DELETE /buckets/{bucket_id}` -> `{"ok": true}`.
- `POST /tasks/{task_id}/move` body `{bucket_id, position}` -> TaskResponse. 400 if bucket belongs to another project.
- `TaskResponse` gains `bucket_id: int | null`, `kanban_position: float | null`.

## 6. Kanban (frontend)

- Horizontal scroll of columns (w-72). Column header: title (double-click or menu to rename), task count / limit, "..." menu: rename, set limit, mark as done bucket, set as default, delete (confirm dialog).
- Cards: title, labels, due date chip (red when overdue), priority badge, done check. Click opens TaskDetails.
- Drag cards within/between columns (@dnd-kit, pointer + keyboard sensors). Position = midpoint of neighbours (or +/-1024 at ends). Optimistic; on 409 revert and toast "Bucket limit reached".
- Drag columns to reorder (PATCH position).
- "Add task" at bottom of each column: inline input, POST `/v1/tasks` with project_id, then `/move` into that bucket.
- "Add bucket" column at the end.
- Loading skeleton, empty column hint, error state with retry.

## Out of scope (listed as follow-ups)

Saved filters, project "..." menu actions, header search and notification bell, per-view server-side settings, multi-project views.
