"""Browser sign-in regressions; only run against jotty_browser_sessions_test."""
from datetime import datetime, timedelta
from hashlib import sha256
import unittest

import httpx
import pyotp
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from backend.config import settings
from backend.db import get_db
from backend.main import app
from backend.models import Base, BrowserSession, User, UserTOTP
from backend.services.auth_service import hash_password
from backend.services.browser_sessions import COOKIE_NAME

BASE = "https://jotty.example"
SAME_ORIGIN = {"Sec-Fetch-Site": "same-origin"}
CROSS_SITE = {"Sec-Fetch-Site": "same-site", "Origin": "https://other.jotty.example"}
PASSWORD = "test-browser-session-password"


class BrowserSessionTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        url = make_url(settings.DATABASE_URL)
        if url.database != "jotty_browser_sessions_test":
            self.skipTest("Dedicated jotty_browser_sessions_test database required")
        self.engine = create_async_engine(url)
        async with self.engine.begin() as conn:
            await conn.run_sync(Base.metadata.drop_all)
            await conn.run_sync(Base.metadata.create_all)
        self.sessions = async_sessionmaker(self.engine, expire_on_commit=False)
        async with self.sessions() as db:
            self.user = User(username="browser-user", email="test@example.com", password_hash=hash_password(PASSWORD))
            db.add(self.user)
            await db.commit()

        async def database():
            async with self.sessions() as db:
                yield db

        app.dependency_overrides[get_db] = database
        self.client = httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url=BASE, headers=SAME_ORIGIN,
        )
        self.addAsyncCleanup(self.engine.dispose)
        self.addAsyncCleanup(self.client.aclose)
        self.addCleanup(app.dependency_overrides.pop, get_db, None)

    async def sign_in(self, remembered=True, client=None):
        return await (client or self.client).post("/v1/auth/browser/login", json={
            "username": self.user.username, "password": PASSWORD, "remember_device": remembered,
        })

    async def session(self, token=None, **attributes):
        token = token or self.client.cookies.get(COOKIE_NAME)
        async with self.sessions() as db:
            row = await db.get(BrowserSession, sha256(token.encode()).hexdigest())
            if attributes:
                for field, value in attributes.items():
                    setattr(row, field, value)
                await db.commit()
            return row

    async def test_remembered_cookie_is_secure_and_browser_requests_work(self):
        result = await self.sign_in()
        self.assertEqual(result.status_code, 200, result.text)
        self.assertEqual(result.json(), {"signed_in": True, "totp_required": False})
        cookie = next(value.lower() for value in result.headers.get_list("set-cookie")
                      if value.startswith(COOKIE_NAME))
        for attribute in ("httponly", "secure", "samesite=lax", "path=/", "max-age=7776000"):
            self.assertIn(attribute, cookie)
        row = await self.session()
        self.assertEqual(row.user_id, self.user.id)
        self.assertEqual(row.absolute_expires_at - row.idle_expires_at, timedelta(days=60))
        result = await self.client.get("/v1/auth/me")
        self.assertEqual(result.status_code, 200, result.text)

    async def test_plain_sign_in_uses_a_session_cookie_and_original_deadline(self):
        result = await self.sign_in(remembered=False)
        cookie = next(value.lower() for value in result.headers.get_list("set-cookie")
                      if value.startswith(COOKIE_NAME))
        self.assertNotIn("max-age", cookie)
        row = await self.session()
        self.assertEqual(row.idle_expires_at, row.absolute_expires_at)
        self.assertLessEqual(row.absolute_expires_at - datetime.utcnow(),
                             timedelta(minutes=settings.JWT_EXPIRE_MINUTES))

    async def test_use_renews_idle_deadline_up_to_cap_and_push_poll_does_not(self):
        await self.sign_in()
        idle = datetime.utcnow() + timedelta(days=1)
        absolute = datetime.utcnow() + timedelta(days=2)
        await self.session(idle_expires_at=idle, absolute_expires_at=absolute)
        self.assertEqual((await self.client.get("/v1/notifications/push/config")).status_code, 200)
        self.assertEqual((await self.session()).idle_expires_at, idle)
        self.assertEqual((await self.client.get("/v1/auth/me")).status_code, 200)
        self.assertEqual((await self.session()).idle_expires_at, absolute)

    async def test_inactive_and_absolute_expiry_are_enforced(self):
        for expiry in ("idle_expires_at", "absolute_expires_at"):
            await self.sign_in()
            await self.session(**{expiry: datetime.utcnow() - timedelta(seconds=1)})
            self.assertEqual((await self.client.get("/v1/auth/me")).status_code, 401)

    async def test_logout_revokes_this_device_and_preserves_other_device(self):
        await self.sign_in()
        old = self.client.cookies.get(COOKIE_NAME)
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url=BASE, headers=SAME_ORIGIN,
        ) as other:
            await self.sign_in(client=other)
            self.assertEqual((await self.client.post("/v1/auth/browser/logout")).status_code, 204)
            self.assertIsNone(self.client.cookies.get(COOKIE_NAME))
            self.assertIsNone(await self.session(token=old))
            self.assertEqual((await self.client.get(
                "/v1/auth/me", headers={"Authorization": f"Bearer {old}"},
            )).status_code, 401)
            self.assertEqual((await other.get("/v1/auth/me")).status_code, 200)

    async def test_only_same_origin_may_use_cookie_and_legacy_api_still_works(self):
        await self.sign_in()
        self.assertEqual((await self.client.get("/v1/auth/me", headers=CROSS_SITE)).status_code, 403)
        self.assertEqual((await self.client.post(
            "/v1/auth/browser/logout", headers=CROSS_SITE,
        )).status_code, 403)
        self.assertEqual((await self.client.get("/v1/auth/me")).status_code, 200)

        result = await self.client.post("/v1/auth/login", json={
            "username": self.user.username, "password": PASSWORD,
        })
        self.assertEqual(result.status_code, 200, result.text)
        self.assertNotIn("set-cookie", result.headers)
        self.assertEqual((await self.client.get(
            "/v1/auth/me", headers={"Authorization": f"Bearer {result.json()['token']}"},
        )).status_code, 200)

    async def test_two_factor_login_issues_cookie_only_after_verification(self):
        secret = pyotp.random_base32()
        async with self.sessions() as db:
            db.add(UserTOTP(user_id=self.user.id, secret=secret, enabled=True))
            await db.commit()
        challenge = await self.sign_in()
        self.assertTrue(challenge.json()["totp_required"])
        self.assertNotIn("set-cookie", challenge.headers)
        partial = challenge.json()["partial_token"]
        valid = pyotp.TOTP(secret).now()
        response = await self.client.post("/v1/auth/login/totp", json={
            "partial_token": partial, "passcode": valid,
        })
        self.assertEqual(response.status_code, 400)
        response = await self.client.post("/v1/auth/browser/login/totp", json={
            "partial_token": partial, "passcode": valid,
        })
        self.assertTrue(response.json()["signed_in"])
        self.assertIn(COOKIE_NAME, self.client.cookies)
        row = await self.session()
        self.assertEqual(row.absolute_expires_at - row.idle_expires_at, timedelta(days=60))


if __name__ == "__main__":
    unittest.main()
