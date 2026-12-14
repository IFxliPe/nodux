import pytest
from pydantic import ValidationError

from app.core.config import Settings


def test_defaults_are_valid() -> None:
    settings = Settings(_env_file=None)

    assert settings.environment == "development"
    assert settings.api_prefix == "/api/v1"
    assert settings.cors_origins == ["http://localhost:3000", "http://127.0.0.1:3000"]


def test_cors_origins_read_from_comma_separated_env(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("NODUX_CORS_ORIGINS", " https://app.example.com , http://localhost:3000 ")

    settings = Settings(_env_file=None)

    assert settings.cors_origins == ["https://app.example.com", "http://localhost:3000"]


@pytest.mark.parametrize(
    "origin",
    ["*", "localhost:3000", "ftp://example.com", "http://localhost:3000/", "https://example.com/app"],
)
def test_invalid_cors_origin_stops_startup(origin: str, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("NODUX_CORS_ORIGINS", origin)

    with pytest.raises(ValidationError):
        Settings(_env_file=None)


def test_invalid_environment_stops_startup(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("NODUX_ENVIRONMENT", "staging")

    with pytest.raises(ValidationError):
        Settings(_env_file=None)


@pytest.mark.parametrize("prefix", ["api/v1", "/api/v1/"])
def test_invalid_api_prefix_stops_startup(prefix: str) -> None:
    with pytest.raises(ValidationError):
        Settings(_env_file=None, api_prefix=prefix)


@pytest.mark.parametrize("origin", ["http://example.com", "http://localhost:3000"])
def test_production_refuses_plain_http_origins(origin: str) -> None:
    with pytest.raises(ValidationError, match="https"):
        Settings(_env_file=None, environment="production", cors_origins=[origin])


def test_production_accepts_https_origins() -> None:
    settings = Settings(_env_file=None, environment="production", cors_origins=["https://nodux.example.com"])
    assert settings.cors_origins == ["https://nodux.example.com"]


def test_development_accepts_local_http_origin() -> None:
    settings = Settings(_env_file=None, environment="development", cors_origins=["http://localhost:3000"])
    assert settings.cors_origins == ["http://localhost:3000"]


def test_trusted_proxy_hops_defaults_to_zero() -> None:
    assert Settings(_env_file=None).trusted_proxy_hops == 0


@pytest.mark.parametrize("hops", [-1, 6])
def test_invalid_trusted_proxy_hops_stops_startup(hops: int) -> None:
    with pytest.raises(ValidationError):
        Settings(_env_file=None, trusted_proxy_hops=hops)


def test_table_cache_defaults() -> None:
    settings = Settings(_env_file=None)

    assert settings.table_cache_max_mb == 150
    assert settings.table_cache_idle_seconds == 900
    assert settings.table_cache_max_age_seconds == 7200
    assert settings.table_cache_max_entries == 8


def test_table_cache_can_be_disabled(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("NEXUS_TABLE_CACHE_MAX_MB", "0")

    assert Settings(_env_file=None).table_cache_max_mb == 0


def test_table_cache_negative_size_rejected(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("NEXUS_TABLE_CACHE_MAX_MB", "-1")

    with pytest.raises(ValidationError):
        Settings(_env_file=None)


def test_legacy_nexus_prefix_still_read(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("NEXUS_RATE_LIMIT_PER_MINUTE", "7")

    assert Settings(_env_file=None).rate_limit_per_minute == 7


def test_nodux_prefix_wins_over_legacy(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("NEXUS_RATE_LIMIT_PER_MINUTE", "7")
    monkeypatch.setenv("NODUX_RATE_LIMIT_PER_MINUTE", "9")

    assert Settings(_env_file=None).rate_limit_per_minute == 9


def test_legacy_prefix_in_env_file(tmp_path, monkeypatch: pytest.MonkeyPatch) -> None:
    env_file = tmp_path / ".env"
    env_file.write_text("NEXUS_TRUSTED_PROXY_HOPS=1\nNODUX_RATE_LIMIT_PER_MINUTE=11\n", encoding="utf-8")

    settings = Settings(_env_file=env_file)

    assert settings.trusted_proxy_hops == 1
    assert settings.rate_limit_per_minute == 11


def test_init_kwargs_beat_both_prefixes(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("NEXUS_RATE_LIMIT_PER_MINUTE", "7")
    monkeypatch.setenv("NODUX_RATE_LIMIT_PER_MINUTE", "9")

    assert Settings(_env_file=None, rate_limit_per_minute=0).rate_limit_per_minute == 0
