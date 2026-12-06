# Replace ntfy with standard Web Push

Status: implemented and deployed on development, 2026-11-26. Isolated backend
and browser tests pass. Trusted HTTPS and actual user-device enrollment/receipt
remain pending; the current LAN frontend serves plain HTTP.

## Requested outcome

Replace Jotty's unused ntfy sender/configuration with browser Web Push for task
reminders. Keep Telegram as an independently available notification channel.
Users opt in per browser/device from Settings > Notifications. Agent scheduling,
agent questions, and conversations remain outside Jotty.

## Current evidence

- `backend/services/notification_service.py` defines an ntfy sender but nothing
  calls it. Automatic reminder deliveries currently target Telegram only.
- `backend/main.py` starts the reminder worker only when Telegram is configured;
  Web Push must work without a configured Telegram bot.
- `NotificationEvent` records reminder occurrences; `NotificationDelivery` has
  one row per event/channel and cannot represent separate browser deliveries.
- The frontend has no service worker, installable manifest, or push subscription
  flow. The existing `/tasks/{id}` page can be opened from a notification.
- On 2026-11-26, HTTP on port8922 responds307. HTTPS on that same port fails with
  `wrong version number`: the running production frontend serves plain HTTP.
  Although `.env` declares an HTTPS PUBLIC_URL, it does not establish TLS.

## Delivery approach

Use the standard Push API, a service worker, and server-generated VAPID keys.
The Python backend sends encrypted Web Push through the browser's push service.
No Firebase account or ntfy app/topic is required. Browser vendor push services
are part of this delivery path; the Jotty application stays self-hosted.

Alternatives considered: Firebase adds account/SDK configuration without a
requirement here; tab-only notifications cannot deliver genuine background push.

## Browser and settings flow

Add a Web Push section alongside Telegram with capability and permission status,
Enable on this device, Disable on this device, and Send test notification actions.
Ask browser permission only after an explicit user click. Explain unsupported,
blocked, insecure-origin, unconfigured-server, and failed-registration states.

Register a root-scoped service worker with no offline/API caching. Push events
display Jotty reminders; clicks focus/open the same-origin `/tasks/{id}` page.
Notification payloads do not contain credentials. Use an event identifier as the
notification tag to reduce duplicate display. Do not claim push acceptance proves
that the user saw the notification.

Add an app manifest and Jotty icons so supported mobile browsers can install it.
For iPhone/iPad, show Add to Home Screen guidance when needed. Feature-detect
capabilities instead of relying solely on browser names.

## Backend and ownership

Add browser-JWT-only endpoints under `/v1/notifications/push` for configuration,
subscription registration/removal, and a fixed test notification to the current
registered device. These are browser setup routes, excluded from external token
API and MCP exposure.

Store one subscription per endpoint with user ownership, encryption keys,
creation/update timestamps, and device metadata needed for management. Scope
every operation to the authenticated user; avoid listing endpoint/key secrets.
Validate endpoint protocol/destination and key sizes before accepting it. Push
registration must not become arbitrary HTTP access to internal server services.

Treat an endpoint as browser-specific, not an account-independent device ID.
Handle repeated subscription idempotently and account changes explicitly. On
logout, remove the current account's subscription and unsubscribe the browser.
Test account switching and denied cross-user deletion/registration.

Keep existing Telegram delivery rows intact. Add per-subscription Web Push
delivery rows with unique(event_id,subscription_id), attempts, retry timing,
terminal state, and sanitized failure information. Telegram and Web Push
outcomes are independent; retrying a failed browser must not resend to a browser
or Telegram recipient that already succeeded.

Enqueue reminder events independently of a particular channel. Run the worker
when a configured notification channel is available. Use bounded send timeouts
without blocking the async event loop. Apply bounded backoff to transient errors;
remove expired subscriptions on404/410. Authentication/configuration failures
must not delete otherwise valid subscriptions. Expired retries terminate rather
than looping forever. New subscriptions receive future reminders, not a flood
of reminders predating their enrollment.

## Configuration and removal

Remove the unused ntfy sender and NTFY_URL from active backend settings, Compose
files, `.env.example`, and current setup instructions. Remove only Jotty's ntfy
environment entry during deployment; do not alter a separately hosted ntfy
service or other applications.

Follow Newsy's configuration naming: add WEB_PUSH_VAPID_PUBLIC_KEY,
WEB_PUSH_VAPID_PRIVATE_KEY, and WEB_PUSH_SUBJECT to Jotty's private
configuration. Generate once and preserve across restarts; publish only the
public key. Document rotation as requiring browser re-enrollment. Pin the chosen
Web Push library after checking compatibility with the existing Python stack.

## Files and validation

Expected areas: backend models/migration, a push router and sender, reminder
worker/main startup, Python dependencies, notifications UI, service worker,
manifest/icons, root metadata, logout cleanup, Compose/env examples, and docs.
Preserve the existing uncommitted development-branch changes.

Use isolated PostgreSQL tests for ownership, repeat registration, logout/account
switching, reminder selection, independent channel delivery, retries, expired
subscriptions, missing configuration, and migration upgrade/downgrade. Fake
network sends rather than notifying real users in automated tests.

Use browser tests for permission/capability states, enable/disable, worker
registration, notification display/click handling, manifest availability,
desktop/mobile layout, and logout cleanup. Real OS permission and end-to-end
push receipt require a final user opt-in from a supported browser.

## Deployment prerequisite and open requirement

The user has been asked which URL they normally use and whether target devices
are desktop, phone, or both. A trusted HTTPS origin must be confirmed/provided
before production browser enrollment can work. Localhost is suitable for
same-machine development, but a plain LAN HTTP address is not a substitute.
Do not silently change DNS, certificates, reverse proxies, or network bindings.

## Acceptance

ntfy is removed from Jotty's active notification implementation. An opted-in
browser can receive a due task reminder and open the task; multiple devices are
tracked separately. Web Push works when Telegram is absent, and Telegram's
existing reminders remain available. Unsupported/denied/insecure states are
explained accurately. Production delivery is claimed only after HTTPS and an
actual enrolled-device receipt have been verified.

## Primary references

- https://developer.mozilla.org/en-US/docs/Web/API/Push_API
- https://developer.mozilla.org/en-US/docs/Web/API/ServiceWorkerContainer/register
- https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/
- https://github.com/web-push-libs/pywebpush
