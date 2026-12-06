---
name: codex-orchestrate
description: Plan and execute work in this repo with Claude as orchestrator and other models as implementers (Codex CLI for backend, Sonnet subagents for frontend). Use when the user says "delegate to codex", "plan and execute with codex", "orchestrate", or asks to build a multi-part feature with implementer agents.
---

# codex-orchestrate

Claude (main session) is the **orchestrator**: reads code, plans, writes briefs, dispatches, reviews the real diff, runs tests itself, commits, releases, reports. Other models implement. The user approves the plan before work starts and approves every release.

## Roles

| Role | Who | Does |
|---|---|---|
| Orchestrator | Claude (main session) | Reads code, plans, writes briefs, reviews real diff, runs tests, commits, releases, reports |
| Backend implementer | Codex CLI (`dispatch.sh run <id> sol62 ...`), gpt-6.2-sol high | Backend, data formats, concurrency, guarded writes, tests |
| Frontend implementer | Claude Sonnet subagent (Agent tool, `model: sonnet`, background) | UI work against a precise brief; reuse one Sonnet agent per milestone via SendMessage |
| Fast helper | `fast` alias (DeepSeek flash) with `--read-only` | Maps files/lines before a frontend brief, small bounded edits |
| Narrow fixer | `precise` alias (gpt-6.1-terra high) | Tight fixes with exact files and changes named |

Implementers never decide scope, never commit, never stash/reset/checkout/switch branches, never spawn sub-agents.

## Skills used, in order

1. **brainstorming**: classify the change as spike, bounded or architectural, and say which.
   - Bounded: short design in chat, wait for the user's yes.
   - Architectural: ask questions, compare approaches, write spec to `docs/superpowers/specs/YYYY-MM-DD-<topic>-design.md`.
2. **grill-me**: stress-test the design one question at a time, each with a recommended answer. For big designs get a second model's view (Codex read-only or zen) and settle disagreements before asking the user.
3. **writing-plans**: implementation plan with file maps, interfaces between tasks, test commands, split into releases (Release A, Release B, ...). Save to `docs/superpowers/plans/`.
4. **codex-orchestrate**: this skill runs the plan.

## Ground rules

- Read AGENTS.md, recent PROJECT-HISTORY.md entries and relevant READMEs before planning.
- Show the plan before dispatching: tasks, model per task, isolation, order. Wait for approval.
- One writer per working tree (dispatch.sh locks each). Read-only tasks may run in parallel.
- Codex runs with `danger-full-access`; the brief's Scope section is the only fence. Make it explicit.
- Never touch, in any task: `.env`, `.env.*` (except `.env.example` when asked), `_local/`, `vikunja/` (read-only reference), Docker volumes / database data, PROJECT-HISTORY.md, `docker-compose*.yml` unless the task is about them. No live model or network calls in tests. No service/container restarts by implementers.
- Tests use throwaway fixtures only and never touch real user data.
- Ports: read `BACKEND_PORT` / `FRONTEND_PORT` from `.env`; never assume defaults.

## Isolation

Each release gets its own worktree:

```
.claude/skills/codex-orchestrate/dispatch.sh worktree <id>
```

Creates `~/jotty-worktrees/<id>` on branch `codex/<id>`, with `frontend-next/node_modules` symlinked from the main tree.

Backend (Codex) and frontend (Sonnet) may share a release worktree only if their files do not overlap. The brief names the other agent's files.

## Brief template

Save to the scratchpad as `<id>-brief.md`. Implementers have none of this conversation's context.

```
# Task <id>: <title>
You are the IMPLEMENTER in <workdir> on branch <branch>. Do not load orchestrator or workflow skills and do not spawn sub-agents. Do not commit, stash, reset, checkout, clean or switch branches. <Other agent> is changing <files> in this tree: do not edit those.

## Spec
Read <spec path> fully. This task implements <sections>.

## Current code to read first
<files with line refs and what each does>

## Required behaviour
<numbered, exact: endpoints with JSON shapes, data shapes, rules, error codes>

## Scope
Change: <files>. Never touch: <list>.

## Acceptance
<observable behaviour, as test cases>

## Tests
<exact commands>

If a step does not fit the real code, stop and report the mismatch (file:line) instead of improvising.
End with a short report: files changed, endpoints/data shapes, tests with counts, open items.
```

Frontend briefs also state: exact components and API contracts (file:line); loading, empty and error states; keyboard and mobile requirements; which Playwright specs to add/update and to restore tracked screenshot evidence after runs; where to leave a slot for later work. Reuse `frontend-next/src/components/ui/*` (shadcn) primitives.

## Dispatch

Run as tracked background Bash (`run_in_background: true`), wait for the completion notice, do not poll.

```
dispatch.sh run <id> <alias> <workdir> <brief>
dispatch.sh run --read-only <id> fast <workdir> <brief>
dispatch.sh resume <id> <workdir> <fix-brief>
```

Frontend: Agent tool, `model: sonnet`, background, brief file path in the prompt.

Run logs: `~/.local/state/codex-orchestrate/jotty/<task-id>/` (`turn-N.md`, `last.md`, `events.jsonl`, `stderr.log`, `thread_id`, `changes.diff`).

## Review every task

1. Read `last.md`, then the real diff (`changes.diff` / `git diff` + `git status`). Do not trust the report alone.
2. Check acceptance, scope, style (no emojis in comments), and that nothing protected was touched.
3. Run tests yourself: backend pytest, `npm run build`, `npm run lint` in frontend-next, browser checks against a preview server. Kill previews by PID, never `pkill -f`.
4. Verdict:
   - Accept: commit on the branch.
   - Fix: resume with a numbered problem list (file:line, what's wrong, what to do). After 2 failed rounds, fix it yourself.
   - Reject: remove worktree and branch, re-plan.
5. Check against real data **read-only** (GET requests only). Never write.

## Commit

- Stage by path, never `git add -A` in the main tree.
- Add a dated PROJECT-HISTORY.md entry in the same commit: what changed, files, what was verified, what's open.
- `git -c commit.gpgsign=false commit` with the attribution line.
- Never push or add remotes unless asked.
- If the user has uncommitted edits in a file you must commit: save their text, commit your change alone, restore their edit uncommitted.

## Release (only after the user says yes)

1. Check no scheduled job is running and when the next fires.
2. Back up to `~/.local/state/codex-orchestrate/jotty/rollback-<date>/`: built frontend, main HEAD hash, copies of user-edited files.
3. `git merge --ff-only codex/<id>` from the target branch.
4. Rebuild frontend. Rerun all suites.
5. Restart app containers. Check key pages/endpoints return 200 and logs are clean.
6. GET-only browser smoke of each live view on desktop and phone widths: no console errors, no API >= 400.
7. Compare real-data health snapshots before and after; must be identical.
8. Remove worktree and branch; stop stray previews.
9. Report: what's live, what was verified and against what (fixtures vs real), what wasn't, rollback location, known gaps, one recommended next step.

## Real-model checks

When a feature calls an LLM, run it once with the real model on a throwaway copy of real content (GET-only read, temp state, delete afterwards). Report pass/fail per case, model and route, timing, false positives/negatives.
