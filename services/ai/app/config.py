"""Validated configuration for the AI service.

Secrets are read from the environment (or a local ``.env``) and are never
returned by :func:`describe_settings`.
"""

from __future__ import annotations

from functools import lru_cache

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Runtime settings for the AI service."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    ai_service_host: str = Field(default="127.0.0.1")
    ai_service_port: int = Field(default=8000)
    log_level: str = Field(default="info")

    # Provider details. No provider is wired up in Phase 1B.
    ai_provider: str | None = Field(default=None)
    ai_model: str | None = Field(default=None)
    ai_api_key: str | None = Field(default=None)


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Return the cached settings instance."""

    return Settings()


def describe_settings(settings: Settings) -> dict[str, str]:
    """Return a log-safe view of the settings, with secrets masked."""

    return {
        "ai_service_host": settings.ai_service_host,
        "ai_service_port": str(settings.ai_service_port),
        "log_level": settings.log_level,
        "ai_provider": settings.ai_provider or "(unset)",
        "ai_model": settings.ai_model or "(unset)",
        "ai_api_key": "[redacted]" if settings.ai_api_key else "(unset)",
    }
