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
