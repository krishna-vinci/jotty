# Jotty Go MCP

A separate Go service, patterned after Newsy's MCP server, calls Jotty's
[dedicated integration API](external-api.md). It supports stdio and Streamable
HTTP with 43 tools covering application features.

## Set up

1. Open Settings > External API, enable access, and create a named personal token.
2. Put it in the private repository `.env` as `JOTTY_API_TOKEN=jty_...`.
3. Set `JOTTY_MCP_HTTP_TOKEN` to a separate random secret of at least 32 characters.
4. Start the optional service:

```sh
docker compose --profile mcp up -d --build mcp
```

The default HTTP endpoint is `http://127.0.0.1:8923/mcp`, authenticated with
`Authorization: Bearer <JOTTY_MCP_HTTP_TOKEN>`. `GET /healthz` is unauthenticated
process liveness; `jotty_status` checks upstream token access. The Compose service
binds to loopback by default. Use an authenticated TLS reverse proxy or SSH tunnel
for another device. Configure host port explicitly if 8923 is occupied.

The deployment can provision its own named read-only token in `.env`. Other
accounts retain disabled access by default. The MCP transport secret and personal
API token are different credentials; neither should be committed or pasted into
shared client configuration.

## Client configuration

An HTTP client needs the endpoint above and the separate HTTP bearer header.
Clients with stdio support can use Docker directly:

```json
{
  "mcpServers": {
    "jotty": {
      "command": "docker",
      "args": ["compose", "--project-directory", "/home/krishna/jotty", "--profile", "mcp", "run", "--rm", "--no-deps", "-T", "-e", "JOTTY_MCP_TRANSPORT=stdio", "mcp"]
    }
  }
}
```

This uses credentials from the private Compose `.env`, has no host port
publication, and writes protocol output only to stdout. Backend must be running.

## Capability layers

`JOTTY_MCP_LAYERS=1` is the default: 15 read tools. `1,2` enables 17 additional
edit and AI tools. `1,2,3` enables all 43 tools including deletion, snapshot pruning,
and access management. Layer 3 can change permissions, membership, and assignees.
Disabled tools are absent from tools/list. Enabling layers alone does not grant
write access: the account must also enable Allow write operations.

Tool schemas match backend fields. PATCH tools preserve omitted versus null,
false, and zero. Dates should use an explicit offset such as
`2026-12-01T09:00:00+05:30`; the adapter normalizes database-bound times to UTC.
`update_notification_preferences` reads current preferences and preserves omitted
fields because the underlying endpoint expects the full preference group. A
concurrent preference change can be overwritten by this read/modify/write flow.

`list_tasks` returns `{items,total,next_offset}` with default limit 50, maximum
100, and stable task-ID order. Text/status filters and pagination run locally on
the backend result. They bound tool output, not database work. Upstream results
and MCP outputs are capped at 8 MiB. Voice parsing accepts base64 audio up to
5 MiB decoded; it cannot read files from the server or fetch arbitrary URLs.

## Configuration

| Variable | Purpose |
| --- | --- |
| `JOTTY_BASE_URL` | Required backend/frontend origin, without a path; Compose uses `http://backend:8000` |
| `JOTTY_API_TOKEN` | Required personal `jty_` token |
| `JOTTY_MCP_TRANSPORT` | `stdio` by default; Compose sets `http` |
| `JOTTY_MCP_HTTP_TOKEN` | Separate HTTP bearer secret, minimum 32 characters |
| `JOTTY_MCP_LAYERS` | Comma-separated layers; default `1` |
| `JOTTY_MCP_HOST` / `JOTTY_MCP_PORT` | Process listen address; Compose uses `0.0.0.0:8923` internally |
| `JOTTY_MCP_BIND_HOST` / `JOTTY_MCP_HOST_PORT` | Compose host publication; default `127.0.0.1:8923` |
| `JOTTY_MCP_TIMEOUT` | Per-upstream-request timeout in seconds; default 90, maximum 600 |

CLI flags `--transport`, `--host`, `--port`, `--base-url`, `--layers`, and
`--timeout` override the matching environment variables. Secrets are environment
only. Invalid configuration exits with code 2. Revoked or expired personal tokens
produce an actionable error; the adapter does not log in or renew tokens.

## Verification

Go tests exercise layer registration, JSON schemas, all operation mappings,
omitted/null/false/zero PATCH fields, task filters, voice multipart encoding,
error sanitization, response limits, redirect refusal, cancellation, HTTP auth,
and a real stdio process. They use fake backends and no personal data.

Backend PostgreSQL tests exercise personal token lifecycle and credential
boundaries, migration upgrade/downgrade, and owner/direct/team permissions with
unrelated accounts. Test database names are guarded to prevent personal-data
mutation. Build and run Go checks in Docker:

```sh
docker build --target test -t jotty-mcp-test mcp_server
docker run --rm jotty-mcp-test
docker run --rm --entrypoint go jotty-mcp-test vet ./...
```

Regenerate the catalogue after changing application schemas/routes, then rerun
tests (from repository root, in the backend Docker runtime):

The generator itself is `python mcp_server/generate_catalog.py`; run it in a
development/test backend container with the repository mounted at `/app` and
working directory `/app`. It only reads OpenAPI metadata and writes the checked-in
catalogue. The server uses that explicit catalogue rather than discovering or
forwarding arbitrary endpoints at runtime.

## Coverage

The table below maps application API operations into the dedicated API and MCP.
Dedicated API paths replace `/v1` with `/api/external`. Status, complete_task, and
voice parsing have custom adapters; voice remains `/ingest/voice` on the API.

| Layer | Tool | API operation |
| --- | --- | --- |
| 1 | `list_tasks` | `GET /api/external/tasks` |
| 1 | `get_task` | `GET /api/external/tasks/{task_id}` |
| 2 | `create_task` | `POST /api/external/tasks` |
| 2 | `update_task` | `PATCH /api/external/tasks/{task_id}` |
| 3 | `delete_task` | `DELETE /api/external/tasks/{task_id}` |
| 1 | `list_projects` | `GET /api/external/projects` |
| 1 | `get_project` | `GET /api/external/projects/{project_id}` |
| 2 | `create_project` | `POST /api/external/projects` |
| 2 | `update_project` | `PATCH /api/external/projects/{project_id}` |
| 1 | `list_labels` | `GET /api/external/labels` |
| 2 | `create_label` | `POST /api/external/labels` |
| 2 | `update_label` | `PATCH /api/external/labels/{label_id}` |
| 3 | `delete_label` | `DELETE /api/external/labels/{label_id}` |
| 2 | `add_task_label` | `POST /api/external/tasks/{task_id}/labels` |
| 2 | `remove_task_label` | `DELETE /api/external/tasks/{task_id}/labels/{label_id}` |
| 3 | `add_task_assignee` | `POST /api/external/tasks/{task_id}/assignees` |
| 3 | `remove_task_assignee` | `DELETE /api/external/tasks/{task_id}/assignees/{user_id}` |
| 1 | `list_reminders` | `GET /api/external/tasks/{task_id}/reminders` |
| 2 | `create_reminder` | `POST /api/external/tasks/{task_id}/reminders` |
| 2 | `update_reminder` | `PUT /api/external/reminders/{reminder_id}` |
| 3 | `delete_reminder` | `DELETE /api/external/reminders/{reminder_id}` |
| 2 | `subscribe_task` | `POST /api/external/tasks/{task_id}/subscription` |
| 2 | `unsubscribe_task` | `DELETE /api/external/tasks/{task_id}/subscription` |
| 1 | `list_teams` | `GET /api/external/teams` |
| 1 | `list_team_members` | `GET /api/external/teams/{team_id}/members` |
| 2 | `create_team` | `POST /api/external/teams` |
| 3 | `add_team_member` | `POST /api/external/teams/{team_id}/members` |
| 3 | `update_team_member` | `PATCH /api/external/teams/{team_id}/members/{member_id}` |
| 3 | `remove_team_member` | `DELETE /api/external/teams/{team_id}/members/{member_id}` |
| 1 | `get_project_shares` | `GET /api/external/projects/{project_id}/shares` |
| 3 | `share_project_user` | `POST /api/external/projects/{project_id}/shares/users` |
| 3 | `share_project_team` | `POST /api/external/projects/{project_id}/shares/teams` |
| 1 | `list_users` | `GET /api/external/users` |
| 2 | `parse_task_text` | `POST /api/external/ingest/text` |
| 1 | `export_data` | `GET /api/external/export/json` |
| 1 | `list_backups` | `GET /api/external/export/backups` |
| 1 | `get_backup` | `GET /api/external/export/backups/{snapshot_id}` |
| 3 | `create_backup` | `POST /api/external/export/backups` |
| 1 | `get_notification_preferences` | `GET /api/external/notifications/telegram` |
| 2 | `update_notification_preferences` | `PATCH /api/external/notifications/telegram` |
| 1 | `jotty_status` | `GET /api/external/status` |
| 2 | `complete_task` | `PATCH /api/external/tasks/{task_id}` |
| 2 | `parse_task_voice` | `POST /api/external/ingest/voice` |

Intentional exclusions: `/v1/auth/*`, `/v1/totp/*`, and
`/v1/integrations/*` remain browser-session-only. Telegram link/unlink, test
messages, webhook registration, and incoming webhook routes are setup/delivery
flows. `/health` and `/api/status` are application monitoring endpoints rather
than external account operations. There are no project/team delete endpoints,
share-delete endpoints, restore endpoints, SSE event stream, or OAuth flow in the
current dedicated API. Coverage does not imply those capabilities exist.
