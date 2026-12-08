import os
from typing import Literal
from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    # App
    PROJECT_NAME: str = "Jotify"
    API_V1_STR: str = "/v1"

    # Database
    DATABASE_URL: str = os.getenv(
        "DATABASE_URL", "postgresql+asyncpg://postgres:1122@db:5432/postgres"
    )

    @model_validator(mode="after")
    def fix_database_url(self) -> "Settings":
        if self.DATABASE_URL and self.DATABASE_URL.startswith("postgresql://"):
            self.DATABASE_URL = self.DATABASE_URL.replace(
                "postgresql://", "postgresql+asyncpg://", 1
            )
        return self

    # OpenAI / AI Configuration
    OPENAI_API_KEY: str | None = None
    OPENAI_BASE_URL: str = "https://api.openai.com/v1"
    OPENAI_MODEL: str = "gpt-4o-mini"
    OPENAI_MAX_TOKENS: int = 1500
    OPENAI_TEMPERATURE: float = 0.3
    PI_DRAFT_URL: str = ""

    # Independent OpenAI-compatible speech-to-text provider.
    STT_BASE_URL: str = "http://speaches:8000/v1"
    STT_API_KEY: str | None = None
    STT_MODEL: str = "Systran/faster-whisper-tiny.en"
    STT_PROVIDER: Literal["whisper", "parakeet"] = "whisper"
    VLM_RUN_API_KEY: str | None = None

    # Notifications
    PUBLIC_URL: str | None = None
    # Second address of this instance, reachable from outside the LAN. Allowed for
    # browser sign-in and preferred for links sent to Telegram.
    WEBHOOK_PUBLIC_URL: str | None = None
    TELEGRAM_BOT_TOKEN: str | None = None
    TELEGRAM_API_URL: str = "https://api.telegram.org"
    TELEGRAM_LINK_TOKEN_TTL_MINUTES: int = 15
    NOTIFICATION_SCAN_INTERVAL_SECONDS: int = 60
    NOTIFICATION_DELIVERY_BATCH_SIZE: int = 50
    WEB_PUSH_VAPID_PUBLIC_KEY: str | None = None
    WEB_PUSH_VAPID_PRIVATE_KEY: str | None = None
    WEB_PUSH_SUBJECT: str | None = None

    # Auth / JWT
    AUTH_PROVIDER: str = "local"
    JWT_SECRET: str = "change-me-in-production-use-a-long-random-string"
    JWT_ALGORITHM: str = "HS256"
    JWT_EXPIRE_MINUTES: int = 1440  # 24 hours (full token)
    JWT_TOTP_EXPIRE_MINUTES: int = 5  # short-lived partial token while TOTP is pending

    # Bootstrap admin account (created on first startup if no users exist)
    ADMIN_USERNAME: str = "admin"
    ADMIN_EMAIL: str = "admin@jotty.local"
    ADMIN_PASSWORD: str = "changeme"

    model_config = SettingsConfigDict(
        env_file=".env", env_file_encoding="utf-8", extra="ignore"
    )


settings = Settings()
