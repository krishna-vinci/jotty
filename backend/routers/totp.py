import io

import pyotp
import qrcode
from fastapi import APIRouter, Depends, HTTPException, Response, status
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.future import select

from backend.db import get_db
from backend.models import User, UserTOTP
from backend.services.auth_service import get_current_user

router = APIRouter(prefix="/totp", tags=["totp"])


# ---------------------------------------------------------------------------
# Schemas
# ---------------------------------------------------------------------------


class TOTPEnrollResponse(BaseModel):
    url: str
    secret: str


class TOTPEnableRequest(BaseModel):
    passcode: str


class TOTPStatusResponse(BaseModel):
    enabled: bool
    enrolled: bool


# ---------------------------------------------------------------------------
# Endpoints
# ---------------------------------------------------------------------------


@router.get("", response_model=TOTPStatusResponse)
async def get_totp_status(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    result = await db.execute(
        select(UserTOTP).where(UserTOTP.user_id == current_user.id)
    )
    record = result.scalars().first()
    if not record:
        return TOTPStatusResponse(enabled=False, enrolled=False)
    return TOTPStatusResponse(enabled=record.enabled, enrolled=True)


@router.post("/enroll", response_model=TOTPEnrollResponse)
async def enroll_totp(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    existing = await db.execute(
        select(UserTOTP).where(UserTOTP.user_id == current_user.id)
    )
    record = existing.scalars().first()
    if record and record.enabled:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="TOTP already enrolled. Disable it first to re-enroll.",
        )

    if record:
        return TOTPEnrollResponse(url=record.url, secret=record.secret)

    secret = pyotp.random_base32()
    totp = pyotp.TOTP(secret)
    url = totp.provisioning_uri(name=current_user.email, issuer_name="Jotty")

    record = UserTOTP(
        user_id=current_user.id,
        secret=secret,
        enabled=False,
        url=url,
    )
    db.add(record)
    await db.commit()
    await db.refresh(record)

    return TOTPEnrollResponse(url=url, secret=secret)


@router.get("/qrcode")
async def get_totp_qrcode(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    result = await db.execute(
        select(UserTOTP).where(UserTOTP.user_id == current_user.id)
    )
    record = result.scalars().first()
    if not record:
        raise HTTPException(status_code=404, detail="TOTP not enrolled")

    img = qrcode.make(record.url)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    buf.seek(0)
    return Response(content=buf.read(), media_type="image/png")


@router.post("/enable", status_code=204)
async def enable_totp(
    payload: TOTPEnableRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    result = await db.execute(
        select(UserTOTP).where(UserTOTP.user_id == current_user.id)
    )
    record = result.scalars().first()
    if not record:
        raise HTTPException(status_code=404, detail="TOTP not enrolled")
    if record.enabled:
        raise HTTPException(status_code=409, detail="TOTP is already enabled")

    totp = pyotp.TOTP(record.secret)
    if not totp.verify(payload.passcode, valid_window=1):
        raise HTTPException(
            status_code=401,
            detail="Invalid TOTP passcode — check your authenticator app",
        )

    record.enabled = True
    await db.commit()


@router.delete("/disable", status_code=204)
async def disable_totp(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    result = await db.execute(
        select(UserTOTP).where(UserTOTP.user_id == current_user.id)
    )
    record = result.scalars().first()
    if not record:
        raise HTTPException(status_code=404, detail="TOTP not enrolled")

    await db.delete(record)
    await db.commit()
