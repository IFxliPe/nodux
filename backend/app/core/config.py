"""Application settings loaded from environment variables.

Settings are validated once at startup. An invalid value stops the app
before it serves any request, instead of failing later at runtime.
"""

from functools import lru_cache
from typing import Annotated, Literal
from urllib.parse import urlsplit

from pydantic import Field, field_validator, model_validator
from pydantic_settings import (
    BaseSettings,
    DotEnvSettingsSource,
    EnvSettingsSource,
    NoDecode,
    PydanticBaseSettingsSource,
    SettingsConfigDict,
)

# Prefix used before the rename to Nodux Studio. Still read so existing
# deployments (Render keys, local .env files) keep working; NODUX_ wins.
LEGACY_ENV_PREFIX = "NEXUS_"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_prefix="NODUX_",
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_name: str = "Nodux Studio API"
    app_version: str = "0.14.0"
    environment: Literal["development", "test", "production"] = "development"
    api_prefix: str = "/api/v1"
    # Comma-separated list in the environment, e.g.
    # NODUX_CORS_ORIGINS=http://localhost:3000,http://127.0.0.1:3000
    cors_origins: Annotated[list[str], NoDecode] = Field(
        default_factory=lambda: ["http://localhost:3000", "http://127.0.0.1:3000"]
    )

    # CSV upload limits. The size limit is also checked against Content-Length
    # before the request body is read.
    upload_max_bytes: int = Field(default=5 * 1024 * 1024, gt=0, le=50 * 1024 * 1024)
    upload_max_rows: int = Field(default=50_000, gt=0)
    upload_max_columns: int = Field(default=50, gt=1)
    # Generic explorer (any CSV/XLSX): wider tables are allowed, but the
    # total number of cells (rows x columns) is capped to bound memory.
    explore_max_columns: int = Field(default=200, gt=1, le=500)
    explore_max_cells: int = Field(default=1_000_000, gt=0)
    # XLSX cells become Python objects before text, hence a lower budget.
    explore_max_xlsx_cells: int = Field(default=300_000, gt=0)

    # In-memory table cache (RAM only, never disk): later requests send a
    # token instead of the file. 0 MB disables it. Render free has 512 MB.
    table_cache_max_mb: int = Field(default=150, ge=0, le=400)
    table_cache_idle_seconds: int = Field(default=900, gt=0, le=3600)
    table_cache_max_age_seconds: int = Field(default=7200, gt=0, le=86400)
    table_cache_max_entries: int = Field(default=8, ge=1, le=64)

    # Requests per client IP per minute on the dataset routes; 0 disables.
    rate_limit_per_minute: int = Field(default=30, ge=0)
    # Reverse proxies in front of the app that append to X-Forwarded-For.
    # 0: use the TCP peer address. 1 (e.g. Render): use the last entry, the
    # one written by the proxy; entries to its left are client-sent and could
    # be forged to dodge the rate limit.
    trusted_proxy_hops: int = Field(default=0, ge=0, le=5)

    @classmethod
    def settings_customise_sources(
        cls,
        settings_cls: type[BaseSettings],
        init_settings: PydanticBaseSettingsSource,
        env_settings: PydanticBaseSettingsSource,
        dotenv_settings: PydanticBaseSettingsSource,
        file_secret_settings: PydanticBaseSettingsSource,
    ) -> tuple[PydanticBaseSettingsSource, ...]:
        # Priority: init kwargs > NODUX_ (env, then .env) > NEXUS_ (env, then .env).
        legacy_env = EnvSettingsSource(settings_cls, env_prefix=LEGACY_ENV_PREFIX)
        env_file = dotenv_settings.env_file if isinstance(dotenv_settings, DotEnvSettingsSource) else None
        legacy_dotenv = DotEnvSettingsSource(
            settings_cls,
            env_file=env_file,
            env_file_encoding="utf-8",
            env_prefix=LEGACY_ENV_PREFIX,
        )
        return (init_settings, env_settings, dotenv_settings, legacy_env, legacy_dotenv, file_secret_settings)

    @field_validator("cors_origins", mode="before")
    @classmethod
    def split_origins(cls, value: object) -> object:
        if isinstance(value, str):
            return [item.strip() for item in value.split(",") if item.strip()]
        return value

    @field_validator("cors_origins")
    @classmethod
    def check_origins(cls, origins: list[str]) -> list[str]:
        for origin in origins:
            if origin == "*":
                raise ValueError("wildcard '*' is not allowed; list explicit origins")
            parts = urlsplit(origin)
            if parts.scheme not in ("http", "https") or not parts.netloc:
                raise ValueError(f"invalid origin {origin!r}; expected scheme://host[:port]")
            if parts.path or parts.query or parts.fragment:
                raise ValueError(f"origin {origin!r} must not contain a path, query or trailing slash")
        return origins

    @field_validator("api_prefix")
    @classmethod
    def check_api_prefix(cls, prefix: str) -> str:
        if not prefix.startswith("/") or prefix.endswith("/"):
            raise ValueError("api_prefix must start with '/' and must not end with '/'")
        return prefix

    @model_validator(mode="after")
    def check_production(self) -> "Settings":
        # In production the browser talks to the API over HTTPS only.
        if self.environment == "production":
            plain = [origin for origin in self.cors_origins if not origin.startswith("https://")]
            if plain:
                raise ValueError(f"production CORS origins must use https://, got {plain}")
        return self


@lru_cache
def get_settings() -> Settings:
    return Settings()
