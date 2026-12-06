# Plan: project views + UI cleanup

Spec: `docs/superpowers/specs/2026-12-06-project-views-design.md`

## Precondition

Worktrees branch from a commit. `development` has ~59 uncommitted paths (user WIP: permissions, web push, integrations...). Worktrees need that code, so the WIP is checkpointed first (see "WIP" below).

## Release A - UI fixes + view shell + Table + Gantt (frontend only)

Worktree: `~/jotty-worktrees/views-a`, branch `codex/views-a`.

| Task | Implementer | Files |
|---|---|---|
| A1 quick fixes | Sonnet | `src/app/(dashboard)/overview/overview-client.tsx`, `src/components/task-input.tsx`, `src/components/header.tsx` |
| A2 view shell + filters | Sonnet (same agent) | `src/app/(dashboard)/projects/[id]/project-client.tsx`, new `src/components/project-views/view-switcher.tsx`, `filters-popover.tsx`, `use-project-view.ts` |
| A3 table | Sonnet (same agent) | new `src/components/project-views/table-view.tsx`, `src/components/ui/table.tsx` (shadcn add) |
| A4 gantt | Sonnet (same agent) | new `src/components/project-views/gantt-view.tsx` |

Kanban tab in A renders a "Kanban" slot component (`kanban-view.tsx` stub) filled in Release B.

Tests: `cd frontend-next && npx tsc --noEmit && npm run lint && npm run build`. Browser smoke against a preview `next start` on a free port pointed at the running backend, GET-only.

## Release B - Kanban

Worktree: `~/jotty-worktrees/views-b`, branch `codex/views-b`, cut from `codex/views-a` after A is committed.

| Task | Implementer | Files |
|---|---|---|
| B1 buckets backend | Codex sol62 | `backend/models.py`, `backend/schemas.py`, `backend/api.py` (task create/patch hooks + TaskResponse), new `backend/routers/kanban.py`, `backend/main.py` (router include), new `backend/alembic/versions/ab12c3d4e5f6_add_kanban_buckets.py`, new `backend/tests/test_kanban.py` |
| B2 kanban UI | Sonnet (after B1 accepted) | `src/components/project-views/kanban-view.tsx`, `kanban-column.tsx`, `kanban-card.tsx`, `src/lib/types.ts` (Bucket type, Task.bucket_id), `package.json` (+@dnd-kit/core, @dnd-kit/sortable, @dnd-kit/utilities) |

B1 and B2 touch disjoint files; B2 starts after B1 so it codes against the real API.

Tests: backend `test_kanban.py` against an isolated `kanban_test` database (pattern of `test_permissions.py`), run inside the backend container with `DATABASE_URL` pointing to the throwaway DB; Alembic upgrade/downgrade on a throwaway DB; frontend tsc/lint/build; browser smoke.

## Release (each, after user yes)

ff-merge into `development`, rebuild frontend container, `alembic upgrade head` (B only, after DB backup with `pg_dump`), GET smoke on desktop + phone width, compare `GET /v1/projects` and `GET /v1/tasks` counts before/after.
