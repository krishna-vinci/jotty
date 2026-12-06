# Jotty Go MCP server — proposed design

Status: implemented and deployed on 2026-11-07 after user approval, including the dedicated personal-token API.

## Goal

Allow MCP clients to read and manage Jotty through a Go service patterned
after the existing Newsy MCP server. Operate on the same data and permissions as
the Jotty web application.

## Evidence

- `backend/main.py` mounts authenticated application routes under `/v1`.
- `backend/api.py` implements tasks, projects, labels, reminders, subscriptions,
  teams, assignees, sharing, and text ingestion.
- `backend/routers/auth.py` implements username/email and password login,
  including a separate TOTP step when enabled.
- `backend/services/auth_service.py` verifies bearer JWTs, rejects partial TOTP
  tokens, and checks account existence and status on each request.
- `backend/mcp_server.py` is an unrelated Markdown/Git prototype and is not the
  application's deployed MCP interface.
- `/home/krishna/newsy-selfhost/mcp_server` uses the official Go MCP SDK v1.7.0,
  stdio and stateless Streamable HTTP, capability layers, and a separate image.

## Decision updated after user clarification

The user clarified that API means Newsy's dedicated integration API with
personal tokens, enable/disable settings, and control over writes. Implement
this API and settings UI before the Go adapter. Authentication uses personal
`jty_` tokens rather than browser JWTs or account passwords.

## Architecture and files

Flow: MCP client -> Go adapter -> authenticated Jotty `/v1` routes -> database.

Create a separate module under `mcp_server/`, following Newsy's layout:

- `cmd/jotty-mcp`: process lifecycle, flags, transport selection, graceful shutdown.
- `internal/config`: environment parsing, defaults, configuration validation.
- `internal/jotty`: bounded HTTP client, personal token authentication, error handling.
- `internal/tools`: typed MCP inputs, tool descriptions, capability registration.
- `internal/server`: MCP assembly, authenticated HTTP handler, health endpoint.
- `Dockerfile`, `go.mod`, `go.sum`, and tests alongside each package.
- `docs/mcp.md`: tool reference and client connection examples.

Extend `docker-compose.yml`, `.env.example`, and README with an optional `mcp`
profile. Keep existing local edits and services intact. Production service runs
inside Docker, consistent with AGENTS.md; stdio examples use Docker execution.
Use the same Go SDK version as Newsy initially. Do not run or repurpose the old
Python prototype.

## Transports and authentication

- Go supports stdio and Streamable HTTP at `/mcp`, with a liveness `/healthz`.
- HTTP requires a separate random bearer secret of at least 32 characters.
- Go requires `JOTTY_API_TOKEN` from Settings > External API. It calls only
  `/api/external/*`; browser JWT/password login is not part of the adapter.
- Token management lives under JWT-only `/v1/integrations/{settings,tokens}`.
  Tokens are named, optionally expiring, revocable, and shown only at creation;
  storage contains SHA-256 hashes and metadata. Account/API/write state is
  checked on every call. API access and writes default to disabled.
- External tokens cannot authenticate browser/account setup endpoints, and
  browser JWTs cannot authenticate the dedicated integration API.
- The adapter acts as the configured token owner and never accesses the database.
- JOTTY_BASE_URL is an origin; redirects are refused. Internal Docker origin
  is `http://backend:8000`. Host MCP publication defaults to loopback port 8923.
- Credentials are never printed in logs or examples. No mutations are retried.
- Deployment provisions a named token for the approved MCP connection with
  read-only access; other accounts retain disabled API/write defaults.

## Core tools

Layer selection uses `JOTTY_MCP_LAYERS`; default is `1` (reads). Tool annotations
describe read, mutation, and deletion behavior. Disabled tools are not registered.

| Layer | Tools | Existing API mapping |
| --- | --- | --- |
| 1: reads | `jotty_status` | `/health` and `/v1/auth/me` |
| 1: reads | `list_tasks`, `get_task` | `/v1/tasks`, `/v1/tasks/{id}` |
| 1: reads | `list_projects`, `get_project` | `/v1/projects`, `/v1/projects/{id}` |
| 1: reads | `list_labels`, `list_reminders` | `/v1/labels`, `/v1/tasks/{id}/reminders` |
| 2: edits | `create_task`, `update_task`, `complete_task` | task POST/PATCH routes |
| 2: edits | `create_project`, `update_project` | project POST/PATCH routes |
| 2: edits | `create_label`, `update_label`, `add_task_label`, `remove_task_label` | label routes |
| 2: edits | `create_reminder`, `update_reminder` | reminder POST/PUT routes |
| 2: edits | `subscribe_task`, `unsubscribe_task` | task subscription routes |
| 2: AI parsing | `parse_task_text` | `/v1/ingest/text`, returns drafts without saving tasks |
| 3: deletion | `delete_task`, `delete_label`, `delete_reminder` | corresponding DELETE routes |

Expose native project/favorite filters for task lists. Add local case-insensitive
text and exact status filtering plus offset/limit with a maximum of 100 returned
items; describe these as adapter filters rather than backend search. The backend
currently returns unpaginated task lists, so this bounds MCP output, not database
work. Return total matches and the next offset. Bound upstream response bytes
and report a clear limit error for oversized responses.

Use typed inputs matching current API schemas, including due dates, recurrence,
tags, descriptions, and priority. Preserve omitted versus explicit-null PATCH
fields, and false/zero values. Use timezone-aware ISO 8601 examples and retain
the backend's date normalization behavior. Confirm the backend's exact status
enum before implementing `complete_task`.

## Broader feature coverage proposed after the user's scope question

The desired scope is application feature coverage rather than a tasks-only
adapter. Extend the core tool inventory with:

| Area | Proposed tools and behavior |
| --- | --- |
| Collaboration | List users/teams, create teams, add/update/remove members, add/remove task assignees, inspect project shares, share projects with users/teams |
| Exports/backups | Export current user data, list/download snapshots, create snapshots; creation can prune old snapshots, so classify it as destructive |
| Voice ingestion | Parse bounded base64 audio into drafts via multipart `/v1/ingest/voice`; no arbitrary server filesystem paths or fetched URLs |
| Notification preferences | Read Telegram link status and update enabled/quiet-hour preferences; return only required status fields, not link secrets |

Collaboration exposure has a prerequisite: several existing team/member/share
handlers check authentication and object existence without an evident owner or
membership permission check. Treat these as unverified authorization gaps, not
as safe routes merely because they already exist. Confirm intended permissions,
test with separate accounts, and fix confirmed gaps before registering these MCP
tools. Owner scoping currently used for task reads must also be assessed against
the intended shared-project behavior. Backend fixes belong in this scope only
where needed to make these exposed features enforce their permissions.

Document an endpoint-to-tool coverage matrix and explain intentional exclusions:
registration, password changes, TOTP enrollment/recovery, Telegram link-token
creation, webhook administration and webhook receiver routes. These are account
or infrastructure setup flows; they are not required to manage Jotty through MCP.
Do not send Telegram messages during smoke tests. Personal tokens and their settings UI are included in this scope. There is no arbitrary API-request tool.

Full feature coverage means the mapped operations work within the API's actual
capabilities. It does not imply missing project/team deletion endpoints exist,
that backups include all application tables, or that everything in the existing
application has been audited. Claims of readiness require test evidence.

## Errors and verification

- Surface API validation and permission errors as MCP tool errors with useful,
  sanitized messages. Do not include credentials or raw internal tracebacks.
- Enforce HTTP timeouts, context cancellation, bounded bodies, positive IDs,
  valid task status values, and graceful shutdown. Keep stdout protocol-only
  in stdio mode; diagnostics go to stderr.
- Use Go `httptest` for personal-token auth, failure handling, exact API
  request mapping, PATCH null/omission, filtering, output limits, and layers.
- Exercise initialize, tools/list, and tools/call through in-memory MCP and
  HTTP transports, including unauthorized requests and deletion annotations.
- Test newly exposed collaboration routes against an isolated PostgreSQL
  database with separate owner, member, unrelated user, and disabled accounts.
  Prove denied mutations do not change data and permitted shared access works.
- Test bounded multipart voice mapping, export size handling, snapshot pruning,
  and notification preferences without real AI calls or outbound messages.
- Build and run tests in Docker. Run a real stdio initialization/tool listing.
- Start only the optional MCP service and smoke-test authenticated reads against
  the running Jotty backend. Test mutation flows with a disposable fake backend;
  do not change existing personal tasks during live verification.

## Acceptance

The endpoint coverage matrix accounts for every route, with explicit reasons for
excluded setup flows. The new container starts, rejects unauthorized HTTP clients, lists only enabled
tools, and reads the configured account's tasks. Automated tests cover mutations
and authentication failures. Documentation includes Docker stdio configuration,
HTTP endpoint/header configuration, token separation, expiry, and layer
selection. Existing Jotty services remain healthy after the MCP service starts.
