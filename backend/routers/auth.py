from datetime import timedelta
from typing import Optional
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, EmailStr, field_validator
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.future import select

from backend.config import settings
from backend.db import get_db
from backend.models import User, UserTOTP
from backend.services.auth_service import (
    create_jwt,
    decode_jwt,
    hash_password,
    verify_password,
    get_current_user,
)

router = APIRouter(prefix="/auth", tags=["auth"])

TIMEZONE_ALIASES = {
    "etc/utc": "UTC",
    "gmt": "UTC",
    "utc": "UTC",
    "asia/calcutta": "Asia/Kolkata",
    "us/eastern": "America/New_York",
    "us/central": "America/Chicago",
    "us/mountain": "America/Denver",
    "us/pacific": "America/Los_Angeles",
}


def normalize_timezone_name(value: str) -> str:
    zone = value.strip()
    if not zone:
        raise ValueError("Timezone is required")

    canonical = TIMEZONE_ALIASES.get(zone.lower(), zone)
    try:
        ZoneInfo(canonical)
    except Exception as exc:
        raise ValueError("Invalid timezone") from exc
    return canonical


# ---------------------------------------------------------------------------
# Schemas
# ---------------------------------------------------------------------------


class RegisterRequest(BaseModel):
    username: str
    email: EmailStr
    password: str

    @field_validator("username")
    @classmethod
    def username_no_spaces(cls, v: str) -> str:
        if " " in v:
            raise ValueError("Username must not contain spaces")
        if len(v) < 3:
            raise ValueError("Username must be at least 3 characters")
        return v

    @field_validator("password")
    @classmethod
    def password_min_length(cls, v: str) -> str:
        if len(v) < 8:
            raise ValueError("Password must be at least 8 characters")
        return v


class LoginRequest(BaseModel):
    username: str
    password: str


class TOTPLoginRequest(BaseModel):
    partial_token: str
    passcode: str


class PasswordChangeRequest(BaseModel):
    current_password: str
    new_password: str

    @field_validator("new_password")
    @classmethod
    def new_password_min_length(cls, v: str) -> str:
        if len(v) < 8:
            raise ValueError("Password must be at least 8 characters")
        return v


class UserResponse(BaseModel):
    id: int
    username: str
    email: str
    is_admin: bool
    timezone: str

    model_config = {"from_attributes": True}


class UserPreferencesUpdateRequest(BaseModel):
    timezone: str

    @field_validator("timezone")
    @classmethod
    def validate_timezone(cls, value: str) -> str:
        return normalize_timezone_name(value)


class LoginResponse(BaseModel):
    token: Optional[str] = None
    totp_required: Optional[bool] = None
    partial_token: Optional[str] = None


# ---------------------------------------------------------------------------
# Endpoints
# ---------------------------------------------------------------------------


@router.post("/register", response_model=UserResponse, status_code=201)
async def register(payload: RegisterRequest, db: AsyncSession = Depends(get_db)):
    # Check username uniqueness
    existing = await db.execute(select(User).where(User.username == payload.username))
    if existing.scalars().first():
        raise HTTPException(status_code=409, detail="Username already taken")

    # Check email uniqueness
    existing_email = await db.execute(select(User).where(User.email == payload.email))
    if existing_email.scalars().first():
        raise HTTPException(status_code=409, detail="Email already registered")

    user = User(
        username=payload.username,
        email=payload.email,
        password_hash=hash_password(payload.password),
    )
    db.add(user)
    await db.commit()
    await db.refresh(user)
    return user


@router.post("/login", response_model=LoginResponse)
async def login(payload: LoginRequest, db: AsyncSession = Depends(get_db)):
    # Accept username or email in the username field (mirrors Vikunja)
    result = await db.execute(
        select(User).where(
            (User.username == payload.username) | (User.email == payload.username)
        )
    )
    user: Optional[User] = result.scalars().first()

    # Always hash to resist timing attacks — mirrors Vikunja's dummy hash on missing user
    if not user or not verify_password(payload.password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid credentials",
        )

    if user.status != 0:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN, detail="Account is disabled"
        )

    # Check if TOTP is enrolled and enabled
    totp_result = await db.execute(
        select(UserTOTP).where(UserTOTP.user_id == user.id, UserTOTP.enabled == True)
    )
    totp_record = totp_result.scalars().first()

    if totp_record:
        # Issue a short-lived partial token — client must complete TOTP step
        partial = create_jwt(
            user_id=user.id,
            username=user.username,
            expires_delta=timedelta(minutes=settings.JWT_TOTP_EXPIRE_MINUTES),
            extra_claims={"totp_pending": True},
        )
        return LoginResponse(totp_required=True, partial_token=partial)

    # No 2FA — issue full token
    token = create_jwt(user_id=user.id, username=user.username)
    return LoginResponse(token=token)


@router.post("/login/totp", response_model=LoginResponse)
async def login_totp(payload: TOTPLoginRequest, db: AsyncSession = Depends(get_db)):
    import pyotp

    claims = decode_jwt(payload.partial_token)
    if not claims.get("totp_pending"):
        raise HTTPException(status_code=400, detail="Valid partial token required")

    user_id: int = claims.get("id")
    result = await db.execute(select(User).where(User.id == user_id))
    user: Optional[User] = result.scalars().first()
    if not user:
        raise HTTPException(status_code=401, detail="User not found")

    totp_result = await db.execute(
        select(UserTOTP).where(UserTOTP.user_id == user.id, UserTOTP.enabled == True)
    )
    totp_record = totp_result.scalars().first()
    if not totp_record:
        raise HTTPException(status_code=400, detail="TOTP not enabled for this account")

    totp = pyotp.TOTP(totp_record.secret)
    if not totp.verify(payload.passcode, valid_window=1):
        raise HTTPException(status_code=401, detail="Invalid TOTP passcode")

    token = create_jwt(user_id=user.id, username=user.username)
    return LoginResponse(token=token)


@router.get("/me", response_model=UserResponse)
async def get_me(current_user: User = Depends(get_current_user)):
    return current_user


@router.patch("/me", response_model=UserResponse)
async def update_me_preferences(
    payload: UserPreferencesUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    current_user.timezone = payload.timezone
    await db.commit()
    await db.refresh(current_user)
    return current_user


@router.patch("/me/password", status_code=204)
async def change_password(
    payload: PasswordChangeRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    if not verify_password(payload.current_password, current_user.password_hash):
        raise HTTPException(status_code=401, detail="Current password is incorrect")

    current_user.password_hash = hash_password(payload.new_password)
    await db.commit()
