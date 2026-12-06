"""Dedicated, opt-in integration API with personal-token authentication.

The mounted application has its own dependency overrides. A personal token
never becomes a browser session, and browser JWTs never authenticate here.
"""

from datetime import datetime
import hashlib
import re

from fastapi import APIRouter, Depends, FastAPI, HTTPException, Request
from fastapi.routing import APIRoute
from fastapi.responses import JSONResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from starlette.exceptions import HTTPException as StarletteHTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from backend.api import router as application_router
from backend.db import get_db
from backend.models import IntegrationToken, User
from backend.routers.export import router as export_router
from backend.routers.notifications import (
    get_telegram_settings,
    update_telegram_preferences,
)
from backend.schemas import TelegramPreferencesUpdate
from backend.services.auth_service import get_current_user

personal_bearer = HTTPBearer(auto_error=False)
TOKEN_FORMAT = re.compile(r"jty_[A-Za-z0-9_-]{43}\Z")


async def get_external_user(
    request: Request,
    credentials: HTTPAuthorizationCredentials | None = Depends(personal_bearer),
    db: AsyncSession = Depends(get_db),
) -> User:
    unauthorized = HTTPException(
        status_code=401,
        detail="Invalid or expired integration token",
        headers={"WWW-Authenticate": "Bearer"},
    )
    if credentials is None or not TOKEN_FORMAT.fullmatch(credentials.credentials):
        raise unauthorized
    digest = hashlib.sha256(credentials.credentials.encode()).hexdigest()
    result = await db.execute(
        select(IntegrationToken, User)
        .join(User, User.id == IntegrationToken.user_id)
        .where(IntegrationToken.token_hash == digest)
    )
    row = result.first()
    now = datetime.utcnow()
    if row is None:
        raise unauthorized
    token, user = row
    if token.revoked_at is not None or (
        token.expires_at is not None and token.expires_at <= now
    ):
        raise unauthorized
    if user.status != 0:
        raise HTTPException(status_code=403, detail="Account is disabled")
    if not user.integration_api_enabled:
        raise HTTPException(status_code=403, detail="External API is disabled")
    if request.method not in {"GET", "HEAD"} and not user.integration_write_enabled:
        raise HTTPException(status_code=403, detail="External API writes are disabled")
    token.last_used_at = now
    await db.commit()
    return user


# Explicitly allow reviewed application routes. New routes must be deliberately
# added here rather than silently gaining access through the integration API.
APPLICATION_ROUTES = {
    "/tasks": {"GET", "POST"},
    "/tasks/{task_id}": {"GET", "PATCH", "DELETE"},
    "/labels": {"GET", "POST"},
    "/labels/{label_id}": {"PATCH", "DELETE"},
    "/tasks/{task_id}/labels": {"POST"},
    "/tasks/{task_id}/labels/{label_id}": {"DELETE"},
    "/tasks/{task_id}/assignees": {"POST"},
    "/tasks/{task_id}/assignees/{user_id}": {"DELETE"},
    "/tasks/{task_id}/reminders": {"GET", "POST"},
    "/reminders/{reminder_id}": {"PUT", "DELETE"},
    "/tasks/{task_id}/subscription": {"POST", "DELETE"},
    "/projects": {"GET", "POST"},
    "/projects/{project_id}": {"GET", "PATCH"},
    "/teams": {"GET", "POST"},
    "/teams/{team_id}/members": {"GET", "POST"},
    "/teams/{team_id}/members/{member_id}": {"PATCH", "DELETE"},
    "/projects/{project_id}/shares/users": {"POST"},
    "/projects/{project_id}/shares/teams": {"POST"},
    "/projects/{project_id}/shares": {"GET"},
    "/users": {"GET"},
    "/ingest/text": {"POST"},
    "/ingest/voice": {"POST"},
}
EXPORT_ROUTES = {
    "/export/json": {"GET"},
    "/export/backups": {"GET", "POST"},
    "/export/backups/{snapshot_id}": {"GET"},
}


def _selected_routes(source: APIRouter, allowed: dict[str, set[str]]) -> APIRouter:
    router = APIRouter()
    for route in source.routes:
        if isinstance(route, APIRoute) and route.methods <= allowed.get(route.path, set()):
            router.routes.append(route)
    return router


def _safe_notification_status(status) -> dict:
    # The Telegram webhook URL embeds an instance secret. It is setup-only.
    return status.model_dump(exclude={"webhook_url"})


def create_external_app() -> FastAPI:
    app = FastAPI(
        title="Jotty External API",
        docs_url=None,
        redoc_url=None,
        openapi_url=None,
        dependencies=[Depends(get_current_user)],
    )
    app.dependency_overrides[get_current_user] = get_external_user

    @app.exception_handler(StarletteHTTPException)
    async def sanitized_http_error(request: Request, exc: StarletteHTTPException):
        detail = (
            "Jotty could not complete this request"
            if exc.status_code >= 500
            else exc.detail
        )
        return JSONResponse(
            status_code=exc.status_code,
            content={"detail": detail},
            headers=exc.headers,
        )

    app.include_router(_selected_routes(application_router, APPLICATION_ROUTES))
    app.include_router(_selected_routes(export_router, EXPORT_ROUTES))

    @app.get("/status")
    async def status(current_user: User = Depends(get_current_user)):
        return {
            "status": "ok",
            "username": current_user.username,
            "write_enabled": current_user.integration_write_enabled,
        }

    @app.get("/notifications/telegram")
    async def notification_settings(current_user: User = Depends(get_current_user)):
        return _safe_notification_status(await get_telegram_settings(current_user))

    @app.patch("/notifications/telegram")
    async def notification_preferences(
        payload: TelegramPreferencesUpdate,
        current_user: User = Depends(get_current_user),
        db: AsyncSession = Depends(get_db),
    ):
        return _safe_notification_status(
            await update_telegram_preferences(payload, current_user, db)
        )

    return app


external_app = create_external_app()
