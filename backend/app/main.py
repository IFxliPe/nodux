import threading
import time
from collections.abc import AsyncIterator, Callable
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.datasets import FORM_OVERHEAD_BYTES, _table_limits, warm_sample_answers
from app.api.datasets import router as datasets_router
from app.api.health import router as health_router
from app.core.config import Settings, get_settings
from app.core.errors import register_error_handlers
from app.core.security import BodySizeLimitMiddleware, RateLimitMiddleware, SecurityHeadersMiddleware
from app.services.samples import SampleStore
from app.services.table_cache import CacheLimits, TableCache


def create_app(settings: Settings | None = None, *, clock: Callable[[], float] = time.monotonic) -> FastAPI:
    settings = settings or get_settings()
    samples = SampleStore(_table_limits(settings))

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        # Parse the public samples once in a background thread, so the server
        # answers at once and the first "Try ..." click is fast. A request that
        # comes first loads its sample itself (the store is locked); a sample
        # that fails is loaded again on first use.
        # Then build their default answers (profile, explore, dashboard).
        def warm() -> None:
            samples.warm()
            warm_sample_answers(app.state.table_cache, samples, _table_limits(settings))

        threading.Thread(target=warm, name="nodux-samples-warm", daemon=True).start()
        yield

    app = FastAPI(
        lifespan=lifespan,
        title=settings.app_name,
        version=settings.app_version,
        # Interactive docs only outside production.
        docs_url=None if settings.environment == "production" else "/docs",
        redoc_url=None,
        openapi_url=None if settings.environment == "production" else "/openapi.json",
    )
    app.dependency_overrides[get_settings] = lambda: settings
    # Parsed uploads kept in memory for a while (docs/SECURITY.md, "Table cache").
    app.state.table_cache = TableCache(
        CacheLimits(
            max_bytes=settings.table_cache_max_mb * 1024 * 1024,
            idle_seconds=settings.table_cache_idle_seconds,
            max_age_seconds=settings.table_cache_max_age_seconds,
            max_entries=settings.table_cache_max_entries,
        ),
        clock=clock,
    )
    # Public synthetic samples, parsed once per process (docs/SECURITY.md).
    app.state.samples = samples

    datasets_prefix = f"{settings.api_prefix}/datasets"
    # Middleware added later wraps the earlier ones. Order, outermost first:
    # security headers, CORS, rate limit, body size limit. CORS sits outside
    # the limits so the browser can read a 429 or 413 answer.
    app.add_middleware(
        BodySizeLimitMiddleware,
        max_bytes=settings.upload_max_bytes + FORM_OVERHEAD_BYTES,
        path_prefix=datasets_prefix,
    )
    app.add_middleware(
        RateLimitMiddleware,
        limit=settings.rate_limit_per_minute,
        path_prefix=datasets_prefix,
        clock=clock,
        trusted_proxy_hops=settings.trusted_proxy_hops,
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=False,
        allow_methods=["GET", "POST"],
        allow_headers=["Content-Type"],
        # Lets the browser read the report file name from the export answer.
        expose_headers=["Content-Disposition"],
    )
    app.add_middleware(SecurityHeadersMiddleware, no_store_prefix=datasets_prefix)
    register_error_handlers(app)
    app.include_router(health_router, prefix=settings.api_prefix)
    app.include_router(datasets_router, prefix=settings.api_prefix)
    return app


app = create_app()
