"""Revocable browser sessions with a fixed maximum age and sliding inactivity."""
from datetime import datetime, timedelta
from hashlib import sha256
from secrets import token_urlsafe
from urllib.parse import urlsplit

from fastapi import HTTPException, Request, Response
from sqlalchemy import delete, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from backend.config import settings
from backend.models import BrowserSession, User

COOKIE_NAME = "__Host-jotty_session"
TOKEN_PREFIX = "jbs_"
REMEMBERED_IDLE = timedelta(days=30)
REMEMBERED_MAX_AGE = timedelta(days=90)
RENEWAL_INTERVAL = timedelta(hours=1)


def require_same_origin(request: Request) -> None:
    site = request.headers.get("sec-fetch-site")
    if site == "same-origin":
        return
    if site is None:
        origin = request.headers.get("origin")
        for url in (settings.PUBLIC_URL, settings.WEBHOOK_PUBLIC_URL):
            if url:
                parsed = urlsplit(url)
                if origin == f"{parsed.scheme}://{parsed.netloc}":
                    return
    raise HTTPException(status_code=403, detail="Browser session requires a same-origin request")


def _digest(token: str) -> str:
    return sha256(token.encode()).hexdigest()


async def issue_browser_session(
    db: AsyncSession, user: User, request: Request, response: Response, remembered: bool,
) -> None:
    now = datetime.utcnow()
    previous = request.cookies.get(COOKIE_NAME)
    if previous:
        await revoke_browser_session(db, previous)
    await db.execute(delete(BrowserSession).where(
        BrowserSession.user_id == user.id, BrowserSession.idle_expires_at <= now,
    ))
    lifetime = REMEMBERED_MAX_AGE if remembered else timedelta(minutes=settings.JWT_EXPIRE_MINUTES)
    token = TOKEN_PREFIX + token_urlsafe(32)
    db.add(BrowserSession(
        token_hash=_digest(token),
        user_id=user.id,
        absolute_expires_at=now + lifetime,
        idle_expires_at=now + (REMEMBERED_IDLE if remembered else lifetime),
    ))
    await db.commit()
    response.set_cookie(
        COOKIE_NAME, token, max_age=int(lifetime.total_seconds()) if remembered else None,
        path="/", secure=True, httponly=True, samesite="lax",
    )
    response.delete_cookie("jotty_token", path="/", samesite="lax")


async def browser_session_user(db: AsyncSession, token: str, *, renew: bool) -> User | None:
    digest = _digest(token)
    now = datetime.utcnow()
    result = await db.execute(
        select(User, BrowserSession.idle_expires_at, BrowserSession.absolute_expires_at)
        .join(BrowserSession, BrowserSession.user_id == User.id)
        .where(
            BrowserSession.token_hash == digest,
            BrowserSession.idle_expires_at > now,
            BrowserSession.absolute_expires_at > now,
        )
    )
    row = result.one_or_none()
    if row is None:
        return None
    user, idle_expires_at, absolute_expires_at = row
    next_expiry = min(now + REMEMBERED_IDLE, absolute_expires_at)
    if renew and user.status == 0 and next_expiry >= idle_expires_at + RENEWAL_INTERVAL:
        await db.execute(update(BrowserSession).where(
            BrowserSession.token_hash == digest,
            BrowserSession.idle_expires_at > now,
            BrowserSession.idle_expires_at <= next_expiry - RENEWAL_INTERVAL,
            BrowserSession.absolute_expires_at >= next_expiry,
        ).values(idle_expires_at=next_expiry))
        await db.commit()
    return user


async def revoke_browser_session(db: AsyncSession, token: str) -> None:
    await db.execute(delete(BrowserSession).where(BrowserSession.token_hash == _digest(token)))
