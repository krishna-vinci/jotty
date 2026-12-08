# Jotty notifications

Web Push is the primary reminder channel. Telegram remains independently
available. Each browser/device enrolls separately and receives reminders for its
signed-in account. The retired ntfy integration is no longer used or configured.

## Enable browser reminders

1. Open Jotty through a trusted HTTPS origin. On the server itself,
   `http://localhost:<FRONTEND_PORT>` also provides a development secure context.
   An HTTP LAN IP is not a secure origin. PUBLIC_URL alone does not enable TLS.
2. On iPhone/iPad, add Jotty to the Home Screen and open the installed app.
3. Sign in and open Settings > Notifications > Web Push reminders.
4. Select Enable on this device and accept the browser permission prompt.
5. Select Send test notification to test that device. A successful API response
   means the push service accepted it, not proof that the OS displayed it.

Add a reminder time to a task to receive an alert. A due date without a reminder
does not schedule a notification. Tapping an alert opens `/tasks/<task_id>`.
The device must be able to reach Jotty to open the task. Browser/OS background,
network, and notification settings can affect when an alert is displayed.

Disable on this device removes its subscription. Logging out also attempts to
remove enrollment and unsubscribes the browser. A switch to another account
reconciles the browser binding before reuse. Blocked OS/browser permission must
be changed in the browser/site settings; Jotty cannot silently grant permission.

## Server configuration

The backend needs these private environment settings, passed through Compose:

```dotenv
WEB_PUSH_VAPID_PUBLIC_KEY=
WEB_PUSH_VAPID_PRIVATE_KEY=
WEB_PUSH_SUBJECT=mailto:admin@example.com
```

Use one matching P-256 key pair, generated once and persisted in `.env`. Only the
public key is returned to browsers. The private key may be base64url DER PKCS8
or a supported EC private key encoding. The subject is a contact email or HTTPS
URL. Do not commit private keys. Changing the pair requires browser reenrollment;
the frontend detects a mismatched applicationServerKey and replaces the binding.

Jotty uses native encrypted Web Push with pywebpush, following the Newsy and
Weather implementation patterns. No additional Firebase account is required.
Delivery uses the browser vendor's push service; the app/backend stays
self-hosted. Push setup endpoints accept standard HTTPS browser-vendor endpoints
and valid browser-generated keys, not arbitrary HTTP destinations.

## Delivery behavior

- The worker starts with Web Push configured even if Telegram is absent.
- One reminder event can have independent Telegram and per-browser deliveries.
- Successful destinations are not resent just because another destination fails.
- New browser enrollments receive reminders at/after enrollment, not old backlog.
- Transient failures retry with bounded delay, up to three attempts. Expired
  subscriptions (404/410) are removed; rejected configuration is not retried in
  a tight loop. The sender has a 10-second timeout and refuses redirects.
- Completed tasks and disabled accounts are excluded before delivery. A database
  advisory lock prevents simultaneous worker batches from dispatching duplicates.
- Push acceptance records are delivery attempts, not user read receipts. A lost
  provider response can leave the outcome uncertain; notification tags reduce
  duplicate display but do not guarantee exactly-once receipt.

## Connect Telegram

1. Create a private bot using BotFather in Telegram and copy its token.
2. As a Jotty admin, paste the token in Settings > Notifications > Telegram.
   Jotty receives Telegram messages by polling. An optional
   `TELEGRAM_BOT_TOKEN` environment variable provides a fallback if you remove
   the token saved in Settings.
3. Select **Connect Telegram** and press **Start**. If you prefer to paste
   your chat ID, open the bot and press **Start** to see the ID. Enter it in
   Settings, then select **Connect** on the confirmation message in Telegram.
4. Enable reminder notifications or set a daily digest time in Settings. Quiet
   hours postpone Telegram reminders until the quiet period ends. Digest and
   quiet-hour times use your Jotty account time zone.

In Telegram, use **Done**, **Snooze 1 hour**, or **Tomorrow** on reminders.
Use `/today` for the digest, `/add <text>` to add an Inbox task, and `/new`
to start a fresh Assistant conversation. Where the Assistant is available,
send text or a voice note and use **Apply** or **Dismiss** to review its
proposals. `WEBHOOK_PUBLIC_URL`, or else `PUBLIC_URL`, makes task citations clickable.

## Browser-session API

These endpoints require normal browser JWT authentication. Integration personal
tokens and MCP tools cannot enroll devices or send test pushes.

| Method | Path under `/v1/notifications/push` | Purpose |
| --- | --- | --- |
| GET | `/config` | Availability, public VAPID key, own subscription count |
| POST | `/status` | Check ownership/enrollment of the current browser endpoint |
| POST | `/subscriptions` | Register/update own `{endpoint, keys, expirationTime?}` |
| DELETE | `/subscriptions` | Remove own `{endpoint}` enrollment |
| POST | `/test` | Fixed test notification to owned `{subscription_id}` |

Subscriptions cannot be reassigned to another account. Repeated own enrollment
is idempotent. Stored endpoints and encryption keys are not listed in responses.

## Verification

Automated tests use disposable PostgreSQL databases and fake push transports.
They cover encryption/decryption, JWT/PAT boundaries, owner isolation, migrations,
multiple devices/channels, retries, expiry, locks, browser capability states,
permission timing, registration failures, click navigation, and logout cleanup.
The tests never enroll real devices or notify existing users. Actual end-to-end
device receipt requires trusted HTTPS and a user-granted browser permission.

Frontend helper/service-worker tests can run in the frontend Docker build image:
`node --test tests/web-push.test.cjs`. Mocked desktop/mobile UI tests are in
`frontend-next/tests/web-push.browser.cjs` and require a private test session JWT.
