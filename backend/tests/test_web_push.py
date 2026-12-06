"""Web Push enrollment/sender regressions; only use the disposable web_push_test DB."""
import base64
from datetime import datetime, timedelta, timezone
from email.utils import format_datetime
import importlib
import json
import os
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock, patch

from alembic.migration import MigrationContext
from alembic.operations import Operations
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec
import httpx
from sqlalchemy import select, text
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from backend.config import settings
from backend.db import get_db
from backend.main import app
from backend.models import (
    Base, NotificationDelivery, NotificationEvent, User,
    WebPushDelivery, WebPushSubscription,
)
from backend.services.auth_service import create_jwt
from backend.services import web_push_service as push


def b64(data):
    return base64.urlsafe_b64encode(data).decode().rstrip("=")


def keys():
    private = ec.generate_private_key(ec.SECP256R1())
    public = private.public_key().public_bytes(
        serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint,
    )
    der = private.private_bytes(
        serialization.Encoding.DER, serialization.PrivateFormat.PKCS8,
        serialization.NoEncryption(),
    )
    return private, b64(public), b64(der)


class WebPushAPITests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        url = os.environ.get("DATABASE_URL", "")
        if not url or make_url(url).database != "web_push_test":
            self.skipTest("Dedicated web_push_test database required")
        self.engine = create_async_engine(url)
        async with self.engine.begin() as connection:
            await connection.run_sync(Base.metadata.drop_all)
            await connection.run_sync(Base.metadata.create_all)
        self.sessions = async_sessionmaker(self.engine, expire_on_commit=False)
        async with self.sessions() as db:
            self.owner = User(username="owner", email="owner@example.com", password_hash="unused")
            self.other = User(username="other", email="other@example.com", password_hash="unused")
            db.add_all([self.owner, self.other])
            await db.commit()
        async def database():
            async with self.sessions() as db:
                yield db
        app.dependency_overrides[get_db] = database
        self.client = httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test")
        self.headers = {"Authorization": "Bearer " + create_jwt(self.owner.id, self.owner.username)}
        self.other_headers = {"Authorization": "Bearer " + create_jwt(self.other.id, self.other.username)}
        _, self.vapid_public, self.vapid_private = keys()
        _, browser_public, _ = keys()
        self.payload = {"endpoint": "https://fcm.googleapis.com/fcm/send/browser-secret",
                        "keys": {"p256dh": browser_public, "auth": b64(b"0123456789abcdef")}}
        for key, value in {
            "WEB_PUSH_VAPID_PUBLIC_KEY": self.vapid_public,
            "WEB_PUSH_VAPID_PRIVATE_KEY": self.vapid_private,
            "WEB_PUSH_SUBJECT": "mailto:admin@example.com",
        }.items():
            active = patch.object(settings, key, value)
            active.start()
            self.addCleanup(active.stop)

    async def asyncTearDown(self):
        if hasattr(self, "client"):
            await self.client.aclose()
            app.dependency_overrides.pop(get_db, None)
            await self.engine.dispose()

    async def subscribe(self, payload=None, headers=None):
        response = await self.client.post("/v1/notifications/push/subscriptions",
                                          headers=headers or self.headers,
                                          json=payload or self.payload)
        self.assertEqual(response.status_code, 201, response.text)
        return response.json()["subscription_id"]

    async def test_config_key_matching_and_no_private_material(self):
        response = await self.client.get("/v1/notifications/push/config", headers=self.headers)
        self.assertEqual(response.json(), {"configured": True, "public_key": self.vapid_public, "subscription_count": 0})
        self.assertNotIn(self.vapid_private, response.text)
        with patch.object(settings, "WEB_PUSH_VAPID_PRIVATE_KEY", keys()[2]):
            response = await self.client.get("/v1/notifications/push/config", headers=self.headers)
            self.assertEqual(response.json(), {"configured": False, "public_key": None, "subscription_count": 0})
        for subject in ("", "https://user:password@example.com", "mailto:not-an-email"):
            with patch.object(settings, "WEB_PUSH_SUBJECT", subject):
                self.assertFalse(push.web_push_configured())

    async def test_idempotent_enrollment_preserves_timestamp(self):
        sid = await self.subscribe()
        async with self.sessions() as db:
            row = await db.get(WebPushSubscription, sid)
            enrolled = row.created_at
        self.assertEqual(await self.subscribe(), sid)
        async with self.sessions() as db:
            row = await db.get(WebPushSubscription, sid)
            self.assertEqual(row.created_at, enrolled)
            self.assertEqual(row.user_id, self.owner.id)
            self.assertEqual(row.auth_key, self.payload["keys"]["auth"])
        response = await self.client.post("/v1/notifications/push/status", headers=self.headers,
                                          json={"endpoint": self.payload["endpoint"]})
        self.assertEqual(response.json(), {"subscribed": True, "subscription_id": sid})
        response = await self.client.get("/v1/notifications/push/config", headers=self.headers)
        self.assertEqual(response.json()["subscription_count"], 1)
        self.assertNotIn("browser-secret", response.text)

    async def test_recovery_refuses_a_stale_browser_session_account(self):
        payload = {**self.payload, "expected_account": self.owner.username}
        for path, body in (
            ("status", {"endpoint": payload["endpoint"], "expected_account": self.owner.username}),
            ("subscriptions", payload),
        ):
            response = await self.client.post(
                f"/v1/notifications/push/{path}", headers=self.other_headers, json=body,
            )
            self.assertEqual(response.status_code, 403)
        await self.subscribe(payload)

    async def test_foreign_endpoint_is_not_reassigned_or_disclosed(self):
        sid = await self.subscribe()
        response = await self.client.post("/v1/notifications/push/subscriptions", headers=self.other_headers, json=self.payload)
        self.assertEqual(response.status_code, 409)
        response = await self.client.post("/v1/notifications/push/status", headers=self.other_headers,
                                          json={"endpoint": self.payload["endpoint"]})
        self.assertEqual(response.json(), {"subscribed": False, "subscription_id": None})
        response = await self.client.request("DELETE", "/v1/notifications/push/subscriptions", headers=self.other_headers,
                                             json={"endpoint": self.payload["endpoint"]})
        self.assertEqual(response.status_code, 404)
        response = await self.client.post("/v1/notifications/push/test", headers=self.other_headers,
                                          json={"subscription_id": sid})
        self.assertEqual(response.status_code, 404)
        async with self.sessions() as db:
            self.assertEqual((await db.get(WebPushSubscription, sid)).user_id, self.owner.id)

    async def test_disable_is_idempotent_and_preserves_delivery_history(self):
        sid = await self.subscribe()
        async with self.sessions() as db:
            event = NotificationEvent(kind="fixture", user_id=self.owner.id)
            db.add(event)
            await db.flush()
            delivery = WebPushDelivery(event_id=event.id, user_id=self.owner.id,
                                       subscription_id=sid, status="sent", attempts=1)
            db.add(delivery)
            await db.commit()
            delivery_id = delivery.id
        for _ in range(2):
            response = await self.client.request("DELETE", "/v1/notifications/push/subscriptions", headers=self.headers,
                                                 json={"endpoint": self.payload["endpoint"]})
            self.assertEqual(response.status_code, 204)
        async with self.sessions() as db:
            self.assertIsNone(await db.get(WebPushSubscription, sid))
            old = await db.get(WebPushDelivery, delivery_id)
            self.assertIsNotNone(old)
            self.assertIsNone(old.subscription_id)

    async def test_known_vendor_endpoints_only(self):
        for endpoint in (
            "http://fcm.googleapis.com/push", "https://localhost/push", "https://127.0.0.1/push",
            "https://169.254.169.254/latest", "https://fcm.googleapis.com.evil.example/push",
            "https://u:p@fcm.googleapis.com/push", "https://fcm.googleapis.com:8443/push",
            "https://fcm.googleapis.com/push#fragment", "https://example.com/push",
            "https://fcm.googleapis.com/push\r\nHeader:value",
            "https://fcm.googleapis.com/push/" + "x" * 2100,
        ):
            payload = {**self.payload, "endpoint": endpoint}
            response = await self.client.post("/v1/notifications/push/subscriptions", headers=self.headers, json=payload)
            self.assertEqual(response.status_code, 422, endpoint)
        for endpoint in ("https://web.push.apple.com/browser", "https://updates.push.services.mozilla.com/wpush/v2/browser",
                         "https://wns2.notify.windows.com/w/?token=fixture"):
            self.assertEqual(push.validate_push_endpoint(endpoint), endpoint)

    async def test_invalid_curve_and_auth_keys_are_rejected(self):
        for public, auth in (("invalid", self.payload["keys"]["auth"]),
                             (b64(b"\x04" + b"x" * 64), self.payload["keys"]["auth"]),
                             (self.payload["keys"]["p256dh"], b64(b"short"))):
            response = await self.client.post("/v1/notifications/push/subscriptions", headers=self.headers,
                                              json={**self.payload, "keys": {"p256dh": public, "auth": auth}})
            self.assertEqual(response.status_code, 422)

    async def test_registration_requires_configuration_but_disable_does_not(self):
        sid = await self.subscribe()
        with patch.object(settings, "WEB_PUSH_VAPID_PRIVATE_KEY", None):
            response = await self.client.post("/v1/notifications/push/subscriptions", headers=self.headers, json=self.payload)
            self.assertEqual(response.status_code, 503)
            response = await self.client.post("/v1/notifications/push/test", headers=self.headers, json={"subscription_id": sid})
            self.assertEqual(response.status_code, 503)
            response = await self.client.request("DELETE", "/v1/notifications/push/subscriptions", headers=self.headers,
                                                 json={"endpoint": self.payload["endpoint"]})
            self.assertEqual(response.status_code, 204)

    async def test_authentication_boundaries_and_disabled_account(self):
        response = await self.client.get("/v1/notifications/push/config")
        self.assertIn(response.status_code, (401, 403))
        token = await self.client.post("/v1/integrations/tokens", headers=self.headers, json={"name": "fixture"})
        response = await self.client.get("/v1/notifications/push/config", headers={"Authorization": "Bearer " + token.json()["token"]})
        self.assertEqual(response.status_code, 401)
        response = await self.client.get("/api/external/notifications/push/config", headers=self.headers)
        self.assertEqual(response.status_code, 404)
        for jwt in (create_jwt(self.owner.id, "owner", expires_delta=timedelta(seconds=-1)),
                    create_jwt(self.owner.id, "owner", extra_claims={"totp_pending": True})):
            response = await self.client.get("/v1/notifications/push/config", headers={"Authorization": "Bearer " + jwt})
            self.assertEqual(response.status_code, 401)
        async with self.sessions() as db:
            (await db.get(User, self.owner.id)).status = 1
            await db.commit()
        response = await self.client.get("/v1/notifications/push/config", headers=self.headers)
        self.assertEqual(response.status_code, 403)

    async def test_test_push_is_current_device_only_and_fixed_content(self):
        sid = await self.subscribe()
        with patch("backend.routers.push.send_web_push", new_callable=AsyncMock) as sender:
            response = await self.client.post("/v1/notifications/push/test", headers=self.headers, json={"subscription_id": sid})
            self.assertEqual(response.status_code, 200)
            self.assertTrue(response.json()["accepted"])
            self.assertEqual(sender.await_count, 1)
            subscription, payload = sender.await_args.args
            self.assertEqual(subscription.id, sid)
            self.assertEqual(subscription.user_id, self.owner.id)
            self.assertEqual(payload["url"], "/settings/notifications")
        response = await self.client.post("/v1/notifications/push/test", headers=self.headers,
                                          json={"subscription_id": sid, "body": "arbitrary"})
        self.assertEqual(response.status_code, 422)

    async def test_expired_endpoint_cleanup_and_sanitized_transient_error(self):
        sid = await self.subscribe()
        for code in (401, 429, 503):
            with patch("backend.routers.push.send_web_push", new_callable=AsyncMock,
                       side_effect=push.WebPushSendError("private-token-secret", status_code=code)):
                response = await self.client.post("/v1/notifications/push/test", headers=self.headers, json={"subscription_id": sid})
                self.assertEqual(response.status_code, 502)
                self.assertNotIn("private-token-secret", response.text)
            async with self.sessions() as db:
                self.assertIsNotNone(await db.get(WebPushSubscription, sid))
        with patch("backend.routers.push.send_web_push", new_callable=AsyncMock,
                   side_effect=push.WebPushSendError("expired", status_code=410)):
            response = await self.client.post("/v1/notifications/push/test", headers=self.headers, json={"subscription_id": sid})
            self.assertEqual(response.status_code, 410)
        async with self.sessions() as db:
            self.assertIsNone(await db.get(WebPushSubscription, sid))

    async def test_migration_round_trip_preserves_existing_telegram_delivery(self):
        async with self.sessions() as db:
            event = NotificationEvent(kind="fixture", user_id=self.owner.id)
            db.add(event)
            await db.flush()
            db.add(NotificationDelivery(event_id=event.id, user_id=self.owner.id, channel="telegram", status="sent", attempts=1))
            await db.commit()
        migration = importlib.import_module("backend.alembic.versions.8b92a3c4d5e6_add_web_push")
        async with self.engine.begin() as connection:
            def exercise(sync_connection):
                with Operations.context(MigrationContext.configure(sync_connection)):
                    migration.downgrade()
                    migration.upgrade()
            await connection.run_sync(exercise)
        async with self.sessions() as db:
            rows = (await db.execute(select(NotificationDelivery))).scalars().all()
            self.assertEqual(len(rows), 1)
            self.assertEqual(rows[0].status, "sent")
            self.assertIsNone(rows[0].next_attempt_at)


class WebPushSenderTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        _, public, private = keys()
        self.config = {"WEB_PUSH_VAPID_PUBLIC_KEY": public,
                       "WEB_PUSH_VAPID_PRIVATE_KEY": private,
                       "WEB_PUSH_SUBJECT": "mailto:admin@example.com"}
        for key, value in self.config.items():
            active = patch.object(settings, key, value)
            active.start()
            self.addCleanup(active.stop)
        self.browser_private, self.browser_public, _ = keys()
        self.auth = b"0123456789abcdef"
        self.subscription = SimpleNamespace(endpoint="https://fcm.googleapis.com/fcm/send/secret",
                                             p256dh_key=self.browser_public, auth_key=b64(self.auth))

    async def test_real_encryption_timeout_and_redirect_refusal(self):
        import http_ece
        import requests
        captured = {}
        def response(session, method, url, **kwargs):
            captured.update(kwargs)
            self.assertFalse(session.trust_env)
            r = requests.Response()
            r.status_code = 201
            r._content = b""
            return r
        payload = {"title": "Jotty", "body": "Fixture", "url": "/tasks/42", "tag": "reminder-42"}
        with patch("requests.Session.request", new=response):
            await push.send_web_push(self.subscription, payload)
        self.assertEqual(captured["timeout"], 10)
        self.assertFalse(captured["allow_redirects"])
        self.assertEqual(str(captured["headers"]["ttl"]), "3600")
        decoded = http_ece.decrypt(captured["data"], private_key=self.browser_private,
                                   auth_secret=self.auth, version="aes128gcm")
        self.assertEqual(json.loads(decoded), payload)

    async def test_provider_errors_never_expose_endpoint_or_response_body(self):
        import requests
        from pywebpush import WebPushException
        response = requests.Response()
        response.status_code = 429
        response._content = b"private-provider-secret"
        response.headers["Retry-After"] = "120"
        with patch.object(push, "webpush", side_effect=WebPushException("secret endpoint", response=response)):
            with self.assertRaises(push.WebPushSendError) as result:
                await push.send_web_push(self.subscription, {"url": "/"})
        self.assertEqual(result.exception.status_code, 429)
        self.assertEqual(result.exception.retry_after, 120)
        self.assertNotIn("secret", str(result.exception))
        self.assertNotIn(self.subscription.endpoint, str(result.exception))

    async def test_invalid_network_destination_and_large_payload_do_not_send(self):
        with patch.object(push, "webpush") as sender:
            self.subscription.endpoint = "https://127.0.0.1/admin"
            with self.assertRaises(push.WebPushSendError):
                await push.send_web_push(self.subscription, {"url": "/"})
            sender.assert_not_called()
            self.subscription.endpoint = "https://fcm.googleapis.com/fcm/send/secret"
            for payload in ({"url": "https://evil.example"}, {"url": "/", "body": "x" * 4000}):
                with self.assertRaises(push.WebPushSendError):
                    await push.send_web_push(self.subscription, payload)
            sender.assert_not_called()

    async def test_retry_after_normalization_and_invalid_config(self):
        future = format_datetime(datetime.now(timezone.utc) + timedelta(seconds=120))
        self.assertGreaterEqual(push._retry_seconds(future), 119)
        self.assertEqual(push._retry_seconds("999999"), 3600)
        self.assertIsNone(push._retry_seconds("NaN"))
        self.assertIsNone(push._retry_seconds("bad"))
        with patch.object(settings, "WEB_PUSH_VAPID_PRIVATE_KEY", "invalid"):
            self.assertFalse(push.web_push_configured())
            with self.assertRaises(push.WebPushSendError) as result:
                await push.send_web_push(self.subscription, {"url": "/"})
            self.assertEqual(result.exception.status_code, 503)
