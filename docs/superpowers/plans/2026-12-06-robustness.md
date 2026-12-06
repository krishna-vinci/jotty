# Plan: robustness features

Spec: `docs/superpowers/specs/2026-12-06-robustness-design.md`
Base: `development` @ a47ba06.

Migrations are linear, so backend tasks run one after another. Each release gets its own worktree branched from the previous release's tip so later work builds on earlier merges.

| Release | Task | Implementer | Worktree / branch | Runs with |
|---|---|---|---|---|
| C | C1 soft delete, trash, activity, bulk, If-Unmodified-Since | Codex sol62 | `rob-c` / `codex/rob-c` | C2 (separate worktree) |
| C | C2 backup service + restore script + docs | Codex precise | `rob-backup` / `codex/rob-backup` | C1 |
| C | C3 undo, trash page, activity tab, bulk selection | Sonnet | `rob-c` after C1 accepted | - |
| D | D1 search, notifications feed, project menu API, saved filters | Codex sol62 | `rob-d` from `codex/rob-c` | C3 (backend vs frontend files in different worktrees) |
| D | D2 palette, bell, project menu, saved filters UI | Sonnet | `rob-d` after D1 | - |
| E | E1 relations API | Codex sol62 | `rob-e` from `codex/rob-d` | D2 |
| E | E2 relations UI, nesting, Gantt arrows | Sonnet | `rob-e` after E1 | - |
| F | F1 offline queue | Sonnet | `rob-f` from `codex/rob-e` | - |
| F | F2 Playwright + e2e stack + specs | Sonnet (second agent) | `rob-f` after F1 | - |

Migration chain: ab12c3d4e5f6 -> C (`b1c2...` soft delete + events) -> D (projects color/archive, saved_filters, notifications_seen_at) -> E (task_relations).

Tests per backend task: new HTTP-level test module on a throwaway DB (pattern `backend/tests/test_kanban.py`), plus full existing suites (kanban, permissions, integrations, notification_delivery, web_push, browser_sessions) on throwaway DBs, migration up/down/up on empty DB and upgrade on a throwaway copy of the real DB.
Tests per frontend task: `tsc --noEmit`, `eslint src`, `next build`; from F2 onward the Playwright suite against the e2e stack.

Release to live: one combined release after F (or after each release if the user prefers), same procedure as 2026-12-06 project views: pg_dump + image tags, ff-merge, rebuild, migration, smoke, snapshot diff, cleanup.
