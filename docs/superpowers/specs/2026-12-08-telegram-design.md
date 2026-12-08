# Telegram: setup in Settings, daily digest, two-way bot

Approved 2026-12-08. One release.

## Goals

- An admin connects a bot by pasting its BotFather token in Settings. No webhook, public URL or secret.
- A user connects a chat with one tap, or by pasting a chat ID and confirming in Telegram.
- The daily digest and quiet hours settings, which exist but do nothing, work.
- Reminders can be acted on from Telegram. Text and voice reach the existing Assistant.

Not included: group chats, subscribed task updates (hidden in the UI, API field kept), several bots, webhooks.

## Data (one migration after `f1a2b3c4d5e6`, additive)

- `telegram_bot`: single row, `id = 1`. `token` text null, `bot_id` bigint null, `username` null, `last_update_id` bigint null, `updated_at`.
- `users`: `telegram_digest_time` varchar(5) not null default `08:00`; `telegram_digest_sent_on` date null; `telegram_conversation_id` int null, FK `chat_conversations.id` on delete set null.
- `telegram_link_tokens.chat_id` varchar(64) null. Set only for tokens made by pasting a chat ID.
- `notification_deliveries.acted_at` timestamp null.

Existing links and preferences are unchanged.

## Bot token

- A saved token wins over `TELEGRAM_BOT_TOKEN`. Removing the saved token falls back to env.
- The token is write-only: it is never in a response, a log line, an exception message or an export. All Telegram calls go through one client that raises its own error type (status code, Telegram description, retry_after) and never chains or prints the request URL.
- New setting `TELEGRAM_API_URL`, default `https://api.telegram.org`, so tests can use a fake. File downloads use the same base.
- Saving calls `getMe`, then `getWebhookInfo`. If a webhook is set and its path does not start with Jotty's old `/api/v1/webhooks/telegram/`, refuse with 409: another app uses this bot.

## Receiving updates

- One background task started beside `notification_worker` long-polls `getUpdates` (timeout 25 s, `allowed_updates` message and callback_query). It picks up token changes without a restart, promptly (an asyncio event, not only the next poll).
- Before the first poll for a bot: apply the same foreign-webhook rule, `deleteWebhook` without dropping pending updates, `setMyCommands`.
- `last_update_id` is committed before an update is handled, so a crash never repeats an action. It resets when `bot_id` changes.
- One bad update never stops the loop. Errors back off (max 60 s) and honour retry_after. 401 and 409 show in the status.
- The old webhook route, register endpoint, `TELEGRAM_MODE`, `TELEGRAM_WEBHOOK_SECRET` and `TELEGRAM_BOT_USERNAME` are removed from code, compose files, `.env.example` and docs. `.env` itself is not touched. `WEBHOOK_PUBLIC_URL` stays: browser sign-in accepts it as a second origin, and Telegram links prefer it.
- Only private chats where `from.id == chat.id` are handled. Groups are ignored.
- The account is looked up by chat ID on every update, and must be active (`status == 0`).

## Linking

- One tap: `POST link-token` as today, link `https://t.me/<bot>?start=<code>`. Codes are used once, atomically.
- Paste: `POST chat-id`. The bot sends that chat "Connect this chat to Jotty account <username>?" with Connect and Cancel. If the chat is linked to another account the message says that connecting moves it. Linking happens only when Connect is pressed in that same chat with an unexpired, unused token. A new request cancels the user's earlier ones.
- `/start` without a code, and any message from an unlinked chat, reply with the chat ID and where to enter it.
- Linking a chat already linked elsewhere moves it, as today.

## Bot commands

| Input | Result |
|---|---|
| `/today` | Same content as the digest |
| `/add <text>` | Creates a task in the Inbox with exactly that text. No AI. Without text, replies with usage |
| `/new` | Next message starts a new Assistant conversation |
| `/help` | Short command list |
| Other text | Assistant turn |
| Voice note or audio | Transcribed, the heard text is sent back, then an Assistant turn. Max 5 minutes and 10 MB |
| Other content | Short "text or voice only" reply |

Commands accept a `@botname` suffix.

## Assistant in Telegram

- Uses `chat_service` and `chat_apply` as they are; same permissions, limits and proposals. Conversations show in the web Assistant, titled "Telegram".
- Continues `telegram_conversation_id` if it was updated in the last 12 hours, otherwise starts a new one.
- Turns run outside the polling loop. A second message during a turn gets "Still working on your last message." Show the typing action while working. On shutdown running turns are cancelled and marked stopped.
- If chat is not ready, reply that the Assistant is unavailable and `/add` still works.
- Answers: HTML parse mode with everything escaped. Bold, http(s) links and task citations become links (`WEBHOOK_PUBLIC_URL`, else `PUBLIC_URL`; plain title if unset). If Telegram rejects the formatting, send plain text. Split at 4096 characters without breaking markup.
- Proposals: every row is listed with its changes and warnings, in the user's time zone, split over messages if needed, with "Apply" ("Apply all N" for several) and "Dismiss" on the last one. Choosing some rows is done on the web. Never offer Apply for rows that were not shown.
- Pressing a button edits the message: buttons go, outcome is shown. Conflicts show the stored reason. Repeated presses do not repeat the change.

## Reminders

- Local times instead of UTC. Buttons: Done, Snooze 1 hour, Tomorrow.
- A button belongs to its `notification_deliveries` row. It works only for that row's user in their linked chat, needs write access, and works once (`acted_at`, row lock).
- Done sets status `completed` through the same path as the web app. Snooze adds a reminder one hour from now. Tomorrow adds one tomorrow at the reminder's local clock time. If the task is completed, deleted or no longer writable, say so.

## Quiet hours

- `start` inclusive, `end` exclusive, in the user's time zone, may cross midnight. Both or neither must be set, and they must differ (422).
- A reminder due in quiet hours is sent when they end, without using up an attempt. Other channels are unaffected. Replies to the user's own messages are never held.

## Daily digest

- Sent when: linked, notifications on, digest on, local time is between the digest time and 3 hours after it on the same local day, and `telegram_digest_sent_on` is not today. Not sent if the user has no open tasks, and still marked for the day.
- When the digest is on, its time may not be inside quiet hours (422).
- Open tasks the user owns or is assigned to and can read, not in archived projects.
  - Overdue: due before today, or due earlier today. Max 10.
  - Today: not overdue, and due later today or has a reminder today. Shows the reminder time if there is no due date. Max 10.
  - No date: no due date and not already listed. Max 5, highest priority first.
  - Each section says how many more there are. With nothing in any section: "Nothing due today. N open tasks later."
- A failed send is retried on later scans inside the window. A blocked bot (403) is marked for the day. One user's failure does not affect others.
- "Send now" ignores the time and the sent date and does not change it.

## HTTP API (`/v1/notifications/telegram`)

`GET` (and every endpoint below that says "returns status") returns:

```json
{"configured": true, "token_source": "settings", "bot_username": "my_bot",
 "bot_state": "ok", "bot_error": null, "can_manage_instance": true,
 "linked": true, "telegram_chat_id": "123", "telegram_username": "me", "telegram_linked_at": "...",
 "notifications_enabled": true, "reminder_notifications": true, "subscription_notifications": true,
 "daily_digest_enabled": true, "digest_time": "08:00",
 "quiet_hours_start": null, "quiet_hours_end": null, "timezone": "Asia/Kolkata"}
```

`token_source`: `settings`, `env` or null. `bot_state`: `off` (no token), `connecting`, `ok`, `error` (with `bot_error` a short safe sentence).

| Call | Body | Result |
|---|---|---|
| `PATCH ""` | existing preference fields plus optional `digest_time`; `subscription_notifications` becomes optional | status; 422 as above. Omitted optional fields keep their value |
| `PUT /bot` | `{"token"}` | admin only (403). Status. 400 bad token, 409 used by another app, 502 Telegram unreachable |
| `DELETE /bot` | | admin only. Status |
| `POST /link-token` | | as today: `link_code`, `expires_at`, `bot_username`, `link_url` |
| `POST /chat-id` | `{"chat_id"}` positive integer as string | `{"expires_at"}`. 400 "Open the bot in Telegram and press Start, then try again." if it cannot be messaged; 429 within 30 s of the last delivered request |
| `POST /test` | | as today |
| `POST /digest` | | `{"delivered": true, "detail"}`; 409 not linked; 502 not delivered |
| `DELETE /link` | | status |

All errors are `{"detail": "readable sentence"}`.
The external API keeps GET and PATCH only and never exposes bot setup.
