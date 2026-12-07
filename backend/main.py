from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from contextlib import asynccontextmanager
import asyncio
import asyncpg
import os
import time
from sqlalchemy.future import select

from backend.config import settings
from backend.db import engine, async_session
from backend.models import Base, Project, User
from backend.services.auth_service import hash_password, verify_password
from backend.services.notification_service import notification_worker


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Startup
    print("FastAPI starting...")
    if os.getenv("DEV_CREATE_ALL", "false").lower() == "true":
        async with engine.begin() as conn:
            # Note: Use Alembic for production migrations. create_all is used here for convenience.
            await conn.run_sync(Base.metadata.create_all)
        print("Database tables ensured.")

    print("Database tables ensured.")

    async with async_session() as session:
        # Ensure default admin account exists
        admin_result = await session.execute(
            select(User).where(User.username == settings.ADMIN_USERNAME)
        )
        admin = admin_result.scalars().first()

        if not admin:
            admin = User(
                username=settings.ADMIN_USERNAME,
                email=settings.ADMIN_EMAIL,
                password_hash=hash_password(settings.ADMIN_PASSWORD),
                is_admin=True,
            )
            session.add(admin)
            await session.commit()
            await session.refresh(admin)
            print(f"Admin user '{settings.ADMIN_USERNAME}' created.")
        else:
            updated = False

            if admin.email != settings.ADMIN_EMAIL:
                admin.email = settings.ADMIN_EMAIL
                updated = True

            if not admin.is_admin:
                admin.is_admin = True
                updated = True

            if not verify_password(settings.ADMIN_PASSWORD, admin.password_hash):
                admin.password_hash = hash_password(settings.ADMIN_PASSWORD)
                updated = True

            if updated:
                await session.commit()
                print(f"Admin user '{settings.ADMIN_USERNAME}' synchronized from .env.")

        # Ensure the admin Inbox project exists.
        admin_result = await session.execute(
            select(User).where(User.username == settings.ADMIN_USERNAME)
        )
        admin_user = admin_result.scalars().first()

        result = await session.execute(
            select(Project).where(
                Project.name == "Inbox",
                Project.owner_id == (admin_user.id if admin_user else None),
            )
        )
        inbox_project = result.scalars().first()
        if not inbox_project:
            inbox_project = Project(
                name="Inbox",
                description="Default project for unassigned tasks",
                is_persistent=True,
                owner_id=admin_user.id if admin_user else None,
            )
            session.add(inbox_project)
            await session.commit()
            print("Inbox project ensured.")

    worker_task = asyncio.create_task(notification_worker(async_session))

    try:
        yield
    finally:
        worker_task.cancel()
        try:
            await worker_task
        except asyncio.CancelledError:
            pass
        print("FastAPI shutting down...")


app = FastAPI(
    title="Jotty API",
    description="Jotty FastAPI backend for the Next.js app",
    version="2.0.0",
    lifespan=lifespan,
)

# CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# ---------------------------------------------------------------------------
# Routers
# ---------------------------------------------------------------------------
from backend.api import router as api_router
from backend.routers.auth import router as auth_router
from backend.routers.chat import router as chat_router
from backend.routers.draft_models import router as draft_models_router
from backend.routers.filters import router as filters_router
from backend.routers.notifications import router as notifications_router
from backend.routers.notifications import webhook_router as notifications_webhook_router
from backend.routers.notifications_feed import router as notifications_feed_router
from backend.routers.totp import router as totp_router
from backend.routers.export import router as export_router
from backend.routers.integrations import router as integrations_router
from backend.routers.kanban import router as kanban_router
from backend.routers.push import router as push_router
from backend.routers.relations import router as relations_router
from backend.routers.search import router as search_router
from backend.routers.trash import router as trash_router
from backend.external_api import external_app

app.include_router(api_router, prefix="/v1")
app.include_router(auth_router, prefix="/v1")
app.include_router(chat_router, prefix="/v1")
app.include_router(draft_models_router, prefix="/v1")
app.include_router(filters_router, prefix="/v1")
app.include_router(notifications_router, prefix="/v1")
app.include_router(notifications_feed_router, prefix="/v1")
app.include_router(notifications_webhook_router, prefix="/v1")
app.include_router(totp_router, prefix="/v1")
app.include_router(export_router, prefix="/v1")
app.include_router(integrations_router, prefix="/v1")
app.include_router(kanban_router, prefix="/v1")
app.include_router(push_router, prefix="/v1")
app.include_router(relations_router, prefix="/v1")
app.include_router(search_router, prefix="/v1")
app.include_router(trash_router, prefix="/v1")
app.mount("/api/external", external_app)


# ---------------------------------------------------------------------------
# Health / status
# ---------------------------------------------------------------------------


@app.get("/health")
async def health_check():
    return {"status": "ok", "message": "Jotty backend is running"}


async def check_database_connection() -> dict:
    database_url = os.getenv(
        "DATABASE_URL", "postgresql://postgres:1122@db:5432/postgres"
    ).replace("postgresql+asyncpg://", "postgresql://")
    start_time = time.perf_counter()
    try:
        conn = await asyncpg.connect(database_url)
        await conn.execute("SELECT 1;")
        await conn.close()
        latency_ms = round((time.perf_counter() - start_time) * 1000, 2)
        return {"status": "ok", "latency_ms": latency_ms}
    except Exception as exc:
        return {"status": "error", "message": str(exc)}


@app.get("/api/status")
async def service_status():
    db_status = await check_database_connection()
    overall = "ok" if db_status["status"] == "ok" else "degraded"
    return {"backend": overall, "database": db_status}


if __name__ == "__main__":
    import uvicorn

    port = int(os.getenv("PORT", 8000))
    uvicorn.run(app, host="0.0.0.0", port=port)
