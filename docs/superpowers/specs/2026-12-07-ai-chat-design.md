# AI chat assistant and completed-task clutter - design

Grilled by Claude and Astra (gpt-6.2-astra) on 2026-12-07. The owner delegated the decisions to that session.

## Release test
On a workspace of about 75 tasks, mostly completed:
1. "What should I tackle today?" gives a short ranked list of real open tasks, with links and reasons.
2. "Move the two errands to Friday and leave the reminder alone" previews exactly those two date changes; Apply does it.
3. "Plan the kitchen repaint: buy paint, prep walls, paint" previews a new project or task with subtasks; Apply creates it.

## Architecture
- A1 Pi SDK is the model runtime only. `pi-draft` gains `POST /chat`: one streamed model call (`runtime.streamSimple`).
  The tool loop runs in FastAPI as the signed-in user. Pi gets no user token, database access or callback, and no Pi
  coding tools are loaded. The full SDK assistant message, including tool-call IDs, is passed back unchanged.
- A2 Same installation-wide model as AI Magic. States: `disabled`, `no_model`, `unavailable`, `ready`. Admins get a link
  to Settings > Models, others "Ask your administrator". No OpenAI fallback in chat. The page shows the model name.
- A3 Limits: 8 model calls and 120 s per turn, one running turn per conversation, 8000 characters per message.

### Pi contract
`POST /chat` `{provider, model, system, messages, tools, max_tokens}` -> `application/x-ndjson`, flushed per line:
zero or more `{"type":"text","delta":"..."}`, then exactly one `{"type":"done","provider":"...","message":<complete SDK AssistantMessage>}`
or `{"type":"error","detail":"..."}`. EOF before a terminal line fails the call. Tools run only from a successful complete
message and each result carries its original call id. The backend bounds the serialized request below the adapter body
limit (raised to 1 MB for /chat only) and the model's context window (reported by Pi), and drops whole oldest turns first, never parts of the current tool exchange.
FastAPI resolves the configured provider and model before building context and sends both in every call of that turn. Pi uses
that exact pair or rejects the request before contacting a provider.
`messages` are Pi SDK messages (user, assistant, toolResult). `tools` are `{name, description, parameters}` with JSON Schema.
Client disconnect aborts the model call. Errors before the first byte use normal HTTP status and `{detail}`.

## Model tools
Each turn's system prompt has the user's time zone, local now, the user's labels, and all readable active projects (id, name,
owner, can_write), including empty ones. A `project_id` from the page is validated and named as the current project.
Ambiguous project or task names must be clarified before proposing. Answers cite tasks as `[title](/tasks/ID)`; the server
keeps only ids that the user can read and stores them in first-mention order.
Reads (run at once, existing visibility rules):
- `find_tasks`: text, project_id, status (default open), due (`overdue|today|this_week|none|range` with local from/to),
  priority, label_id, limit up to 50, offset. Returns total, stable order (overdue, due date, priority, id) and
  id, title, project, status, due in local time, priority, labels, reminders, blocked_by_count, parent_id. Archived projects excluded.
- `get_task`: adds notes (truncated at 4000 characters) and visible relations.
Writes: the model cannot write. `propose_changes {summary, new_project?, actions[1..20]}`:
- `create_task`: title, notes, project_id or in_new_project or neither (Inbox), due, priority, label_ids, reminders,
  repeat_rule, parent_task_id, subtasks[] (titles, at most 15, one level).
- `update_task`: task_id and any of title, due (null clears), priority, project_id, status (pending or completed).
- `delete_task`: task_id, to Trash (recoverable for 30 days).
No cross-action refs. New project and parent/subtasks are the only dependencies and render nested: unchecking the parent
unchecks the children; the project is created only if a selected task uses it.
Invalid proposals return errors to the model for repair. The first valid proposal ends the turn, with no extra model call.

## Proposals
- P1 The server resolves targets and stores before/after values and the full-precision `updated_at` per row.
  At most 20 task rows after expanding subtasks, plus one optional project. Each existing task appears in at most one
  action. Children inherit the parent's project. Every create resolves to exactly one destination. A new-project name
  that the user already owns is a validation error.
- P2 Apply takes a nonempty set of unique stored row keys; unknown keys, or a child without its selected new parent, give
  422. The project is created only if a selected row needs it. The button states real effects ("Create 1 project and
  4 tasks"). Apply is one explicit button bound to that card ("Apply 2 changes"). Typing "yes" never applies.
- P3 One transaction: lock the conversation, then the proposal, then projects and tasks in id order, recheck permissions and versions, reuse the
  existing helpers (board placement, events, relations). Any failure applies nothing. A stale row gives 409 naming it
  and status `needs_review`. A retry after success returns the stored result.
- P4 Status: `pending`, `applied`, `dismissed`, `needs_review`, `superseded` (a newer proposal in the same conversation).
  Apply, dismiss and superseding use that same lock order. Only `pending` can apply. Reminders used
  in warnings are rechecked too. On conflict: roll back domain writes under a savepoint, persist `needs_review` while still holding the locks, and return 409 with
  `{detail, proposal}`. Success stores selected keys and result ids in the same commit; the same keys again return that
  receipt, different keys give 409.
- P5 A delete affects only the named task; its receipt links to Trash. No batch undo. The card becomes a receipt with links; "move those back" makes a new proposal.

## Dates
The server computes local day boundaries in the user's time zone. A date-only reschedule keeps the existing local due time
(else 09:00). Explicit reminders are never moved; the card warns when one would fire on the old day.

## Persistence and privacy
- `chat_conversations`, `chat_messages`, `chat_proposals`; every lookup is scoped to the user. Deleting cascades.
- Raw tool results are not stored or replayed across turns. Each assistant message stores the ordered task ids it used;
  the next turn gets those tasks re-read under current permissions. A task no longer readable keeps its position as
  "unavailable", so "the second one" never shifts to another task.
- Prior prose stays visible to its author. It is replayed only to the provider that produced it: history sent to the model
  is the contiguous suffix of turns answered by the current provider. The model is pinned for a turn.
- Proposal rows and receipts are reauthorized on every read; rows the user can no longer read show "Unavailable task" with
  no values, and errors never name them.
- Assistant prose renders without raw HTML, remote images or non-http links.
- Task and project text is untrusted data in the prompt. It can at worst shape a proposal the user still reviews.

## API (`/v1/chat`)
- `GET /status` -> `{state, model, is_admin}`
- `GET /conversations` -> `[{id, title, updated_at}]` newest first; `POST /conversations` -> conversation; `DELETE /conversations/{id}`
- `GET /conversations/{id}` -> `{id, title, updated_at, running, messages:[{id, turn_id, role, text, status, error, tasks, proposal, created_at}]}`
  role `user|assistant`, status `running|done|stopped|error`, proposal or null. `tasks` keeps first-citation order: `{id, content}`, or
  `{id: null, content: "Unavailable task"}` for a revoked slot; slots are never compacted.
- `POST /conversations/{id}/messages` `{turn_id: uuid, text, project_id?}` -> SSE. Each event is one `data:` JSON object
  with `type`: `start {user_message, assistant_message}`, `text {delta}`, `tool {name, label}`, and last exactly one
  `message {message}`: the persisted assistant record, including status and error. There is no separate error event.
  A finished turn_id again returns only `message`, without a model call. A running turn gives 409 `{detail, turn_id}`; the
  client then polls the conversation. Same turn_id with different text or project_id gives 409. Stop = client abort; text so far is kept as
  `stopped`. Running turns older than 150 s are marked `error` on next access. Final message and proposal commit together
  before `message` is sent.
- `POST /proposals/{id}/apply` `{selected: [row key]}` and `POST /proposals/{id}/dismiss` -> proposal
- `POST /transcribe` (multipart `file`) -> `{text}`; text lands in the composer, never sent automatically.
Proposal: `{id, status, summary, new_project: {name}|null, rows: [{key, parent_key, kind: create|update|delete, task_id, title,
project_name, in_new_project, available, changes: [{field, before, after}], warning}], result: {project_id, tasks: [{key, id, content, deleted}]}|null, error}`.
An unavailable row keeps key and parent_key, with `available: false`, title "Unavailable task", null task_id, project_name and
warning, and no changes. Unauthorized receipt entries are omitted. A deleted entry links to Trash.
Exact shapes: `2026-12-07-ai-chat-fixtures.json`.
Dates in `changes` are UTC ISO strings. SSE responses carry `Cache-Control: no-cache, no-transform`.

## UI
- Sidebar "Assistant", palette "Ask assistant", "Ask about this project" in the project menu (`/chat?project=ID`).
- Opens the latest conversation with its pending card. New chat, history menu with delete. No rename.
- Starters: Plan today, What is overdue?, Break down a project. Streaming text, tool status line, Stop, mic, Enter to send.
- Online only: chat never enters the offline queue and no chat data or HTML is cached by the service worker.

## Completed tasks
Done tasks must not fill working views, and must stay one click away. Nothing is deleted or archived automatically.
- Overview, Favorites and project List: open rows first, then "Completed (N)", collapsed initially, 20 at a time, ordered by
  `updated_at` descending (nulls last), then id descending. Open/closed is remembered per browser. The Overview count shows open tasks.
- Projects page (five active tasks each) and Upcoming (open only) stay as they are.
- Saved-filter List and Table honour the saved `show_done`, including right after a status change; List uses the same section.
- Project Table and Gantt: done hidden by default, one visible "Show completed (N)" control shared with the filters popover
  (no second independent toggle), N counted after the other filters. Table filters before pagination. Gantt counts only
  rows eligible for its date window and undated setting. A view with only completed results still shows the control.
- Hierarchy: every open task shows even if its parent is collapsed under Completed. A completed child of a visible open parent
  stays under it, once, and is not counted in the section.
- Hiding rows removes them from bulk selection at once. Shift-selection follows displayed order.
- Kanban: columns with `bucket.is_done` show the last 10 matching cards in `kanban_position, id` order plus "Show N more".
  Counts and limits use the full column. Drops are computed against the full ordered column; a drop on the column
  background appends after the real last card.

## Testing
No live model calls in automated tests. The Pi adapter is tested with a scripted provider below it (tool round trip,
fragmented arguments, abort, error). The backend round-trip fixture is generated from the pinned SDK's scripted provider and keeps
`api`, `provider`, `model`, `usage` and every content block. Backend and Playwright use a fake Pi HTTP service.
