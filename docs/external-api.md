# Jotty dedicated integration API

This API is intended for scripts, integrations, and the Go MCP service. It uses
personal tokens independently of browser login sessions.

## Enable access

Open Settings > External API. Enable external API access and save. Access and
write operations are disabled by default for every account. Enable Allow write
operations only when the integration needs to make changes or use AI ingestion.

Create a named personal token, optionally with an expiry. Copy it immediately:
the full `jty_` token is shown only once. Jotty stores its SHA-256 hash, not the
secret. The settings page lists token prefixes and creation, expiry, last-used,
and revocation timestamps. Revocation and disabling API access affect subsequent
requests; they do not cancel requests that have already passed authentication.

## Use it

The backend base path is `/api/external`, for example
`http://192.168.0.128:8911/api/external`. The frontend origin also proxies the
same path, for example `http://192.168.0.128:8922/api/external`.

```sh
curl -H "Authorization: Bearer $JOTTY_API_TOKEN" \
  http://127.0.0.1:8911/api/external/status

curl -H "Authorization: Bearer $JOTTY_API_TOKEN" \
  http://127.0.0.1:8911/api/external/tasks

curl -X POST -H "Authorization: Bearer $JOTTY_API_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"content":"Review weekly plan"}' \
  http://127.0.0.1:8911/api/external/tasks
```

Set the actual host and port from your deployment. The create example needs
write operations enabled. `GET /status` verifies the token and returns account
username and write setting. Application endpoint request/response shapes match
the corresponding `/v1` endpoints documented in the backend's `/docs`.

## Access rules

- Personal tokens authenticate only dedicated `/api/external/*` routes. They
  cannot change account credentials or manage tokens and integration settings.
- Browser JWTs authenticate `/v1` routes and cannot authenticate this API.
- Every external request checks token expiry/revocation, active account state,
  API enablement, and write enablement for non-GET/HEAD operations.
- Project owners and direct/team shares determine read/write/admin access.
  Team owners and team administrators manage membership. Task assignment by
  itself does not grant access. Personal labels remain private to their owner.
- Registration, password/TOTP setup, Telegram linking and test messages,
  webhook administration, and inbound webhooks are deliberately excluded.
- Telegram preference responses omit the webhook URL, which contains a setup
  secret. API tokens may read and change preferences, but cannot link accounts.
- Ingestion returns drafts without saving them; it can invoke configured paid
  AI services and requires write operations enabled.
- Task lists currently return all matching tasks. Native filters are project_id
  and favorite. MCP adds bounded local text/status filtering and pagination.
- Exports and stored snapshots contain owned projects/tasks, not every table.
  Creating a snapshot prunes snapshots beyond the most recent seven.

## Token management endpoints

These require a browser-session JWT, not a personal token:

| Method | Path | Purpose |
| --- | --- | --- |
| GET/PATCH | `/v1/integrations/settings` | Read/change `is_enabled` and `write_enabled` |
| GET | `/v1/integrations/tokens` | List metadata without token secrets/hashes |
| POST | `/v1/integrations/tokens` | Create `{name, expires_at?}`; returns token once |
| DELETE | `/v1/integrations/tokens/{token_id}` | Revoke an owned token; idempotent |

An invalid/expired/revoked token returns 401. Disabled API/account, disabled
writes, and insufficient permissions return 403. Invisible resources return 404.
Invalid field values return 422. Server failures omit internal exception details.

Use HTTPS when credentials travel beyond a trusted local connection. The Go
adapter refuses redirects so tokens cannot be forwarded to another origin.

For the full application route coverage matrix and MCP setup, see [mcp.md](mcp.md).
