"""Browser-session management of personal external API access."""

from datetime import datetime, timezone
import hashlib
import secrets

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, ConfigDict, Field, field_serializer, field_validator
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from backend.db import get_db
from backend.models import IntegrationToken, User
from backend.services.auth_service import get_current_user

router = APIRouter(prefix="/integrations", tags=["integrations"])


class IntegrationSettings(BaseModel):
    is_enabled: bool
    write_enabled: bool


class IntegrationSettingsUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    is_enabled: bool | None = None
    write_enabled: bool | None = None


class IntegrationTokenCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(min_length=1, max_length=100)
    expires_at: datetime | None = None

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Token name must not be blank")
        return value

    @field_validator("expires_at")
    @classmethod
    def validate_expiry(cls, value: datetime | None) -> datetime | None:
        if value is None:
            return None
        if value.tzinfo is None:
            value = value.replace(tzinfo=timezone.utc)
        value = value.astimezone(timezone.utc).replace(tzinfo=None)
        if value <= datetime.utcnow():
            raise ValueError("Expiry must be in the future")
        return value


class IntegrationTokenMetadata(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    name: str
    prefix: str
    created_at: datetime
    expires_at: datetime | None
    last_used_at: datetime | None
    revoked_at: datetime | None

    @field_serializer("created_at", "expires_at", "last_used_at", "revoked_at")
    def utc_date(self, value: datetime | None) -> str | None:
        if value is None:
            return None
        return value.replace(tzinfo=timezone.utc).isoformat().replace("+00:00", "Z")


class IntegrationTokenCreated(IntegrationTokenMetadata):
    token: str


def integration_settings(user: User) -> IntegrationSettings:
    return IntegrationSettings(
        is_enabled=user.integration_api_enabled,
        write_enabled=user.integration_write_enabled,
    )


@router.get("/settings", response_model=IntegrationSettings)
async def get_integration_settings(current_user: User = Depends(get_current_user)):
    return integration_settings(current_user)


@router.patch("/settings", response_model=IntegrationSettings)
async def update_integration_settings(
    payload: IntegrationSettingsUpdate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    if payload.is_enabled is not None:
        current_user.integration_api_enabled = payload.is_enabled
    if payload.write_enabled is not None:
        current_user.integration_write_enabled = payload.write_enabled
    await db.commit()
    return integration_settings(current_user)


@router.get("/tokens", response_model=list[IntegrationTokenMetadata])
async def list_integration_tokens(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    result = await db.execute(
        select(IntegrationToken)
        .where(IntegrationToken.user_id == current_user.id)
        .order_by(IntegrationToken.created_at.desc(), IntegrationToken.id.desc())
    )
    return result.scalars().all()


@router.post("/tokens", response_model=IntegrationTokenCreated, status_code=201)
async def create_integration_token(
    payload: IntegrationTokenCreate,
    response: Response,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    secret = "jty_" + secrets.token_urlsafe(32)
    token = IntegrationToken(
        user_id=current_user.id,
        name=payload.name,
        prefix=secret[:12],
        token_hash=hashlib.sha256(secret.encode()).hexdigest(),
        expires_at=payload.expires_at,
    )
    db.add(token)
    await db.commit()
    await db.refresh(token)
    response.headers["Cache-Control"] = "no-store"
    return IntegrationTokenCreated(
        **IntegrationTokenMetadata.model_validate(token).model_dump(), token=secret
    )


@router.delete("/tokens/{token_id}", status_code=204)
async def revoke_integration_token(
    token_id: int,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    result = await db.execute(
        select(IntegrationToken).where(
            IntegrationToken.id == token_id,
            IntegrationToken.user_id == current_user.id,
        )
    )
    token = result.scalars().first()
    if token is None:
        raise HTTPException(status_code=404, detail="Integration token not found")
    if token.revoked_at is None:
        token.revoked_at = datetime.utcnow()
        await db.commit()
    return Response(status_code=204)
