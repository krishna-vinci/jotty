"""Browser-session-only enrollment and testing of per-device Web Push."""
from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from backend.config import settings
from backend.db import get_db
from backend.models import User, WebPushSubscription
from backend.services.auth_service import get_current_user
from backend.services.web_push_service import (
    WebPushSendError, send_web_push, validate_push_endpoint,
    validate_subscription_keys, web_push_configured,
)

router = APIRouter(prefix="/notifications/push", tags=["web-push"])


class EndpointPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")
    endpoint: str = Field(min_length=1, max_length=2048)

    @field_validator("endpoint")
    @classmethod
    def valid_endpoint(cls, value):
        return validate_push_endpoint(value)


class AccountEndpointPayload(EndpointPayload):
    expected_account: str | None = Field(default=None, min_length=1, max_length=250)


class SubscriptionKeys(BaseModel):
    model_config = ConfigDict(extra="forbid")
    p256dh: str = Field(min_length=1, max_length=128)
    auth: str = Field(min_length=1, max_length=64)


class SubscriptionPayload(AccountEndpointPayload):
    keys: SubscriptionKeys
    expirationTime: float | None = Field(default=None, ge=0)

    @model_validator(mode="after")
    def valid_keys(self):
        validate_subscription_keys(self.keys.p256dh, self.keys.auth)
        return self


class TestPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")
    subscription_id: int = Field(gt=0)


@router.get("/config")
async def push_config(
    current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db),
):
    count = await db.scalar(select(func.count()).select_from(WebPushSubscription).where(
        WebPushSubscription.user_id == current_user.id,
    ))
    configured = web_push_configured()
    return {
        "configured": configured,
        "public_key": settings.WEB_PUSH_VAPID_PUBLIC_KEY if configured else None,
        "subscription_count": count,
    }


def check_expected_account(payload: AccountEndpointPayload, user: User) -> None:
    if payload.expected_account is not None and payload.expected_account != user.username:
        raise HTTPException(status_code=403, detail="The active Jotty account changed")


@router.post("/status")
async def subscription_status(
    payload: AccountEndpointPayload, current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    check_expected_account(payload, current_user)
    subscription = await db.scalar(select(WebPushSubscription).where(
        WebPushSubscription.endpoint == payload.endpoint,
        WebPushSubscription.user_id == current_user.id,
    ))
    return {"subscribed": subscription is not None, "subscription_id": subscription.id if subscription else None}


@router.post("/subscriptions", status_code=201)
async def subscribe(
    payload: SubscriptionPayload, request: Request,
    current_user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db),
):
    check_expected_account(payload, current_user)
    if not web_push_configured():
        raise HTTPException(status_code=503, detail="Browser push is not configured on this server")
    subscription = await db.scalar(select(WebPushSubscription).where(
        WebPushSubscription.endpoint == payload.endpoint,
    ).with_for_update())
    if subscription is not None and subscription.user_id != current_user.id:
        raise HTTPException(status_code=409, detail="This browser subscription belongs to another account; reconnect this browser")
    if subscription is None:
        subscription = WebPushSubscription(user_id=current_user.id, endpoint=payload.endpoint)
        db.add(subscription)
    subscription.p256dh_key = payload.keys.p256dh
    subscription.auth_key = payload.keys.auth
    subscription.user_agent = request.headers.get("user-agent", "")[:500]
    subscription.updated_at = datetime.utcnow()
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        # A concurrent enrollment may have created this endpoint after lookup.
        subscription = await db.scalar(select(WebPushSubscription).where(
            WebPushSubscription.endpoint == payload.endpoint,
        ).with_for_update())
        if subscription is None or subscription.user_id != current_user.id:
            raise HTTPException(status_code=409, detail="Browser subscription is already registered") from None
        subscription.p256dh_key = payload.keys.p256dh
        subscription.auth_key = payload.keys.auth
        subscription.user_agent = request.headers.get("user-agent", "")[:500]
        subscription.updated_at = datetime.utcnow()
        await db.commit()
    await db.refresh(subscription)
    return {"subscription_id": subscription.id}


@router.delete("/subscriptions", status_code=204)
async def unsubscribe(
    payload: EndpointPayload, current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    subscription = await db.scalar(select(WebPushSubscription).where(
        WebPushSubscription.endpoint == payload.endpoint,
    ))
    if subscription is not None:
        if subscription.user_id != current_user.id:
            raise HTTPException(status_code=404, detail="Browser subscription not found")
        await db.delete(subscription)
        await db.commit()
    return Response(status_code=204)


@router.post("/test")
async def test_notification(
    payload: TestPayload, current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    subscription = await db.scalar(select(WebPushSubscription).where(
        WebPushSubscription.id == payload.subscription_id,
        WebPushSubscription.user_id == current_user.id,
    ))
    if subscription is None:
        raise HTTPException(status_code=404, detail="Browser subscription not found")
    if not web_push_configured():
        raise HTTPException(status_code=503, detail="Browser push is not configured on this server")
    try:
        await send_web_push(subscription, {
            "title": "Jotty notifications are enabled",
            "body": "This browser can receive your Jotty task reminders.",
            "url": "/settings/notifications", "tag": "jotty-push-test",
        })
    except WebPushSendError as exc:
        if exc.status_code in (404, 410):
            await db.delete(subscription)
            await db.commit()
            raise HTTPException(status_code=410, detail="This browser subscription expired; enable notifications again") from None
        raise HTTPException(status_code=502, detail="Push service could not accept the test notification; try again later") from None
    return {"accepted": True, "detail": "Push service accepted the test notification"}
