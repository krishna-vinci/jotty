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

## 2026-12-06 - Project views Release B2: Kanban board UI

What changed:
- Kanban view on the project page: columns from `/v1/projects/{id}/buckets`, drag cards within/across columns and reorder columns (@dnd-kit, pointer/touch/keyboard), inline add task and add bucket, column menu (rename, limit, done bucket, default, delete with confirm), limit pre-check, skeleton/error/empty states. Search/priority/label filters apply.
- Dependencies: @dnd-kit/core 6.3.1, @dnd-kit/sortable 10.0.0, @dnd-kit/utilities 3.2.2.

Files: `frontend-next/src/components/project-views/kanban-{view,column,card,utils}.ts(x)`, `project-client.tsx`, `lib/types.ts`, `package.json`, `package-lock.json`.

Verified: `tsc --noEmit`, `eslint src`, `next build` pass.
Not verified: browser interaction and drag-and-drop (Chrome extension unavailable); live migration not applied yet.

## 2026-12-06 - Robustness Release C (backend): trash, activity history, bulk actions, backups

What changed:
- Soft delete: `tasks.deleted_at`; `DELETE /v1/tasks/{id}` moves to trash. `GET /v1/trash`, `POST /v1/tasks/{id}/restore`, `DELETE /v1/trash/{id}`, `DELETE /v1/trash`. Hourly purge of trash older than 30 days in the notification worker loop (worker now always runs; delivery still skips when no channel is configured).
- Activity: `task_events` table; events on create/update/move/delete/restore/bulk; `GET /v1/tasks/{id}/events`.
- `POST /v1/tasks/bulk` (complete, reopen, delete, move_project, add_label, remove_label, set_priority, set_due) with per-task savepoints.
- `PATCH /v1/tasks/{id}` honours `If-Unmodified-Since` (412 with current task).
- Backups: `backup` service in docker-compose.yml, `scripts/backup/*`, `scripts/restore-backup.sh`, `docs/backups.md`.
- Migration `c1d2e3f4a5b6`.

Verified: test_robustness_c 15, test_kanban 15, test_permissions 14, test_integrations 19 on throwaway DBs; migration up/down/up on empty DB; upgrade on throwaway copy of real DB kept 73/73 tasks; backup scripts tested against a throwaway postgres container (by implementer), compose config valid.
Open: frontend for trash/undo/activity/bulk (C3); not live.

## 2026-12-06 - Robustness Release C (frontend): undo, trash page, activity tab, bulk actions

What changed:
- `lib/undo.ts`: sonner toast with Undo (6 s). Wired for complete/reopen (project views, overview, upcoming, favorites, task sheet), delete from task sheet (restore), kanban drag (move back), gantt drag (PATCH back), all bulk actions.
- Settings > Trash page: restore, delete forever, empty trash, days-until-purge.
- Task sheet: Details / Activity tabs with humanized event timeline.
- Bulk selection in List and Table (shift-click range, select-all-visible, Esc), sticky action bar calling `/v1/tasks/bulk`.

Files: `frontend-next/src/lib/{undo,relative-time,types}.ts`, `components/{bulk-action-bar,task-activity,task-details,task-row}.tsx`, `components/ui/checkbox.tsx`, `project-views/{list,table,kanban}-view.tsx`, `project-client.tsx`, overview/upcoming/favorites clients, `settings/trash/*`, `settings/layout.tsx`.

Verified: `tsc --noEmit`, `eslint src`, `next build`.
Not verified: browser interaction (no browser available; Playwright arrives in Release F).
Notes: task editor page has no delete and task sheet has no project selector, so those undo cases do not exist yet.
## 2026-12-06 - Robustness Release D (backend): search, notification feed, project management, saved filters

What changed:
- `GET /v1/search` (tasks, projects, labels; escaped ILIKE, access checked, trash excluded).
- `GET /v1/notifications`, `POST /v1/notifications/seen` (`users.notifications_seen_at`).
- Projects: `color`, `archived_at`; `GET /v1/projects?include_archived=true`; archive via PATCH (admin; Inbox protected); `POST /v1/projects/{id}/duplicate` (buckets + tasks + own labels); `DELETE /v1/projects/{id}` (archived or empty only; tasks go to trash in each owner's Inbox).
- Saved filters: `saved_filters` table, CRUD under `/v1/filters`, `GET /v1/filters/{id}/tasks` server-side evaluation.
- `_get_or_create_inbox_project` uses a savepoint instead of a session rollback.
- Migration `d1e2f3a4b5c6`.

Verified: robustness_d 12, robustness_c 15, kanban 15, permissions 14, integrations 19, notification_delivery, web_push, browser_sessions all pass on throwaway DBs; migration up/down/up on empty DB; upgrade on throwaway real-data copy kept all tasks and projects.
Open: frontend (D2); not live.

## 2026-12-06 - Robustness Release D (frontend): command palette, notification bell, project menu, saved filters

What changed:
- Cmd/Ctrl+K command palette (header search icon too): tasks, projects, labels, navigation and view actions.
- Notification bell: unread badge, feed popover, mark-seen, 60 s polling while visible.
- Project "..." menu (title row, sidebar, project cards): rename, color, favorite, duplicate, archive with undo, delete with typed confirmation and "Archive instead".
- Sidebar: project color dots, Show archived toggle, Filters section. Saved filters: "Save as filter" in Filters popover, `/filters/new` and `/filters/[id]` pages with editor and List/Table views.

Files: `frontend-next/src/components/{command-palette,notification-bell,project-menu,filter-editor}.tsx`, `app/(dashboard)/filters/*`, `lib/{api-errors,app-events,project-api,saved-filters,types}.ts`, header, sidebar, dashboard layout, project-client, project-card, filters-popover, view-switcher, task-input, overview and projects clients.

Verified: `tsc --noEmit`, `eslint src`, `next build`.
Not verified: browser interaction (Playwright in Release F).
## 2026-12-06 - Robustness Release E (backend): task relations

What changed:
- `task_relations` table (subtask, blocks, related) with `GET/POST /v1/tasks/{id}/relations` and `DELETE /v1/tasks/{id}/relations/{relation_id}`; inverse kinds (parent, blocked_by) normalized; self, duplicate, second-parent and cycle checks; row locks against concurrent cycles.
- `POST /v1/tasks` accepts `parent_id`. TaskResponse adds `parent_id`, `subtask_count`, `subtask_done_count`, `blocked_by_count` (batched).
- Relations survive soft delete and project delete; removed by FK cascade on permanent delete. Events `relation_added` / `relation_removed` on both tasks.
- Migration `e1f2a3b4c5d6`.

Verified: robustness_e 10, robustness_d 12, robustness_c 15, kanban 15, permissions 14, integrations 19, web_push, notification_delivery, browser_sessions all pass on throwaway DBs; migration up/down/up on empty DB; upgrade chain on throwaway real-data copy kept 73 tasks / 10 projects.
Open: relations UI (E2).

## 2026-12-06 - Robustness Release E (frontend): relations UI, subtask nesting, Gantt dependency arrows

What changed:
- Task relations section (task sheet and task editor page): parent breadcrumb, subtask checklist with progress, add new or link existing subtask, blocks / blocked by / related groups with search picker; server error details shown.
- List view nests subtasks under visible parents (collapsible); progress chip and Blocked badge in list rows, table (Subtasks column) and kanban cards.
- Gantt: SVG dependency arrows from blocker end to blocked start, red when violated, follow drag preview.
- Activity timeline humanizes relation events.

Files: `frontend-next/src/components/{task-relations,task-badges,task-details,task-row,task-activity}.tsx`, `lib/{relations-api,types}.ts`, `project-views/{list,table,gantt,kanban-card}*`, `project-client.tsx`, `tasks/[id]/*`.

Verified: `tsc --noEmit`, `eslint src`, `next build`.
Not verified: browser interaction (Playwright relations spec pending merge).

## 2026-12-06 - Robustness Release F1: offline app shell and task mutation queue

What changed:
- Service worker: versioned shell cache with `/offline.html`; cache-first static assets; network-first (4 s) cached pages and GET task/project/label/filter data, scoped per signed-in user (SHA-256 of username) and wiped on user change or logout; no caching without a user key, for non-GET, or auth routes. Push handlers unchanged.
- `lib/offline-queue*.ts`: IndexedDB queue for task mutations when offline or on network errors, temp ids for offline-created tasks, ordered replay with backoff, `If-Unmodified-Since` on queued PATCH (412 dropped with toast), queue cleared when the account changes.
- Offline banner; `jotty:task-synced` reconciliation on project, overview and upcoming pages; middleware lets `/offline.html` through.
- `tests/web-push.test.cjs`: the "no fetch handler" assertion replaced with per-user cache isolation tests.

Verified: `tsc --noEmit`, `eslint src`, `next build`, `node --test tests/offline-queue.test.cjs` (11), `tests/web-push.test.cjs` (28).
Not verified: real browser offline behaviour (covered by Release F2 Playwright).

## 2026-12-06 - Robustness Release F2: Playwright e2e suite and fixes

What changed:
- Isolated e2e stack `docker-compose.e2e.yml` (project jotty-e2e, ports 8941/8942, tmpfs postgres, dummy creds), guarded `e2e/seed.py`, Playwright config (desktop + mobile), 11 spec files (38 tests) incl. relations, offline and cache isolation.
- Fixes: project-page "Inbox" badge on every task; deterministic inline project rename; offline snapshots seeded from server-rendered tasks; parent progress refresh after subtask completion; eslint override for tests/*.cjs (full lint 0 errors).

Verified (implementer runs): 38/38 e2e twice with no flakes, tsc, lint, build, node tests 39/39; e2e stack torn down.
Open: orchestrator has not re-run e2e independently; not live.

## 2026-12-07 - AI assistant chat, completed-task folding, delete button fixes

What changed:
- Design grilled by Claude and Astra: `docs/superpowers/specs/2026-12-07-ai-chat-design.md`, wire shapes in `2026-12-07-ai-chat-fixtures.json`.
- `pi-draft` `POST /chat` streams one model call through the Pi SDK (`pi-draft/chat.mjs`). The tool loop runs in the backend as the signed-in user; Pi has no database access or user token.
- Backend `routers/chat.py`, `services/chat_{service,tools,apply}.py`, migration `f1a2b3c4d5e6` (chat tables only). The model reads tasks and proposes changes; only the Apply endpoint writes, in one transaction with permission and staleness checks.
- Frontend `/chat` (Assistant), sidebar, palette and project menu entries, review cards, voice to text in the composer.
- Completed tasks fold into "Completed (N)" in lists, are hidden by default in Table and Gantt, and Kanban done columns show the last 10.
- Task dialog delete button no longer overlaps the close button; the full task editor has Delete with Undo.
- E2E stack gains `e2e/fake-pi.mjs`, a scripted model.

Verified: chat backend tests 27, existing kanban, robustness and permissions suites 66, Pi adapter tests 4, full Playwright suite, migration up/down/up on a throwaway copy of real data with identical task data.
Released 2026-12-08 at `181b2d3`, migration `f1a2b3c4d5e6`; all existing tables identical before and after. One read-only question to the real model answered correctly in 8 seconds.
Open: proposals with the real model and voice dictation in chat not yet tried. The paragraph break between model calls was fixed after this release and went live with the Telegram release.

## 2026-12-08 - Telegram setup in Settings, daily digest, two-way bot

What changed:
- Design: `docs/superpowers/specs/2026-12-08-telegram-design.md`.
- An admin pastes the BotFather token in Settings. It is stored in `telegram_bot` and wins over `TELEGRAM_BOT_TOKEN`. Jotty polls Telegram; the webhook route and its setup variables are gone. `WEBHOOK_PUBLIC_URL` stays as a second sign-in origin and is preferred for links sent to Telegram.
- Chats connect by link, or by pasting a chat ID and pressing Connect in that chat.
- Bot: `/today`, `/add`, `/new`, `/help`; other text and voice go to the Assistant, with Apply and Dismiss buttons on proposals. Reminders have Done, Snooze 1 hour and Tomorrow, with times in the account time zone.
- Daily digest (default 08:00 account time) and quiet hours work. They were saved but unused before.
- Backend `services/telegram_{client,bot,digest}.py`, migration `a2b3c4d5e6f7` (additive). Frontend `components/telegram/`.
- E2E stack gains `e2e/fake-telegram.mjs`.

Verified: all backend suites (183 tests), MCP Go tests, Playwright suite, Telegram specs repeated 3 times, migration up/down/up on a throwaway copy of real data with identical tasks, reminders, projects and links.
Released 2026-12-08 at `3b32eb1`. Existing data identical before and after; the bot connected with the env token and its old webhook was removed.
Open: two-way messages and voice notes not yet tried with real Telegram. First start removes the bot's old webhook, so a rollback must register it again in the old settings page.

## 2026-12-08 - README refresh with screenshots

What changed: README covers the project views, Assistant, Telegram, backups and MCP, with five screenshots in `docs/screenshots/`. `.gitignore` allows that folder.

Verified: screenshots come from the isolated e2e stack with demo data and a scripted assistant reply. No real user data.
Open: on narrow phones, long project and label names squeeze task titles and a label can overlap the edit button. The old OpenAI key is still in git history.
