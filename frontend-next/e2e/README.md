# End-to-end tests

Playwright suite that drives the production build of Jotty against a throwaway stack.

## Run

From `frontend-next/`:

```bash
npm run e2e:stack   # build and start the isolated stack (db, backend, frontend) and wait until healthy
npm run e2e         # run the suite (desktop and mobile projects)
npm run e2e:down    # stop the stack and delete its volumes
```

Useful variants: `npx playwright test views --project=desktop`, `npx playwright show-report`.
Chromium must be installed (`npx playwright install chromium`).

The global setup re-seeds the database and logs in once per seeded user, storing the
sessions in `e2e/.auth/` (git-ignored). Specs run serially because they share one database;
each file (or test, for mutating specs) re-seeds through `e2e/support/seed.ts`.

## Isolation guarantees

- Own compose project `jotty-e2e` (`docker-compose.e2e.yml`) and network `jotty-e2e-net`.
  The live `jotty` project, its ports (8911, 8922) and its database are never touched.
- Own database on tmpfs, throwaway credentials written in the compose file and
  `e2e/.env.e2e.example`. No `.env` file is read.
- Ports default to 8941 (backend) and 8942 (frontend); override with `E2E_BACKEND_PORT` and
  `E2E_FRONTEND_PORT`. The suite refuses to run against 8911 or 8922.
- The seed refuses to run unless the backend sees the `jotty_e2e` database and `E2E_STACK=1`.
- Telegram talks to `e2e/fake-telegram.mjs` (service `fake-telegram`, `TELEGRAM_API_URL`), never the real API. Its test controls are published on `127.0.0.1:8943` only (`E2E_TELEGRAM_PORT`). The one valid token is `123456:E2E-valid-token`; the bot is `@jotty_e2e_bot`.
- No LLM, speech-to-text or Web Push configuration: AI Magic and brain dump are only
  checked for presence and disabled state.

## Seeded data

| User | Password | Notes |
| --- | --- | --- |
| `e2e-owner` | `e2e-owner-pass-1` | projects "E2E Project" (12 mixed tasks), "Archive Me", "Bulk Pages" (55 tasks), Inbox, 3 unread notifications |
| `e2e-other` | `e2e-other-pass-1` | project "Other Private Project", used by the account isolation spec |

2FA is off for both. The seed prints a JSON line with all created ids.

## Specs

`ui-basics`, `views`, `filters`, `completed`, `task-delete`, `bulk-undo-trash`, `activity`, `palette-bell`, `project-menu`,
`offline` (needs the production service worker), `isolation`, `mobile` (mobile project only, 375x812),
and `relations`, `chat` (needs the fake Pi service), and `telegram` (needs the fake Telegram and Pi services; the administrator `e2e-admin` / `e2e-admin-pass-1` connects the bot, and each test removes it again).
