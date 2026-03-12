from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from contextlib import asynccontextmanager
import asyncpg
import os
import time
from sqlalchemy.future import select

from backend.db import engine, async_session
from backend.models import Base, Project

# Lifecycle events
@asynccontextmanager
async def lifespan(app: FastAPI):
    # Startup
    print("🚀 FastAPI starting...")
    async with engine.begin() as conn:
        # Note: In production you should use alembic instead of create_all
        await conn.run_sync(Base.metadata.create_all)
    print("✅ Database tables ensured.")

    # Ensure Inbox project exists
    async with async_session() as session:
        result = await session.execute(select(Project).where(Project.name == "Inbox"))
        inbox_project = result.scalars().first()
        if not inbox_project:
            inbox_project = Project(
                name="Inbox",
                description="Default project for unassigned tasks",
                is_persistent=True
            )
            session.add(inbox_project)
            await session.commit()
            print("✅ Inbox project ensured.")

    yield
    # Shutdown
    print("🛑 FastAPI shutting down...")

# Initialize FastAPI app
app = FastAPI(
    title="FastAPI Backend",
    description="FastAPI + Svelte + shadcn/ui Backend",
    version="1.0.0",
    lifespan=lifespan
)

# CORS configuration
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Health check endpoint
from backend.api import router as api_router

app.include_router(api_router, prefix="/v1")

@app.get("/health")
async def health_check():
    return {
        "status": "ok",
        "message": "FastAPI backend is running"
    }

# Database health helper
async def check_database_connection() -> dict:
    database_url = os.getenv("DATABASE_URL", "postgresql://postgres:1122@db:5432/postgres").replace("postgresql+asyncpg://", "postgresql://")
    start_time = time.perf_counter()
    try:
        conn = await asyncpg.connect(database_url)
        await conn.execute("SELECT 1;")
        await conn.close()
        latency_ms = round((time.perf_counter() - start_time) * 1000, 2)
        return {
            "status": "ok",
            "latency_ms": latency_ms
        }
    except Exception as exc:  # pragma: no cover - simple diagnostic path
        return {
            "status": "error",
            "message": str(exc)
        }


@app.get("/api/status")
async def service_status():
    db_status = await check_database_connection()
    overall = "ok" if db_status["status"] == "ok" else "degraded"
    return {
        "backend": overall,
        "database": db_status
    }

if __name__ == "__main__":
    import uvicorn
    # In Docker, we always listen on 8000 internally.
    # BACKEND_PORT is used for external port mapping.
    port = int(os.getenv("PORT", 8000))
    uvicorn.run(app, host="0.0.0.0", port=port)
