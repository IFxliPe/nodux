"""HTTP hardening for the API: security headers and a request rate limit.

The middleware is pure ASGI (no BaseHTTPMiddleware) so it adds headers to
streamed and error answers alike, without buffering bodies.
"""

import math
import os
import time
from collections.abc import Callable

from starlette.datastructures import MutableHeaders
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.schemas.errors import ErrorBody, ErrorResponse

# The API only answers JSON and CSV downloads: nothing may be framed, run as
# a script, or sniffed into another content type.
SECURITY_HEADERS: dict[str, str] = {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "X-Frame-Options": "DENY",
    "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
}


class SecurityHeadersMiddleware:
    """Add SECURITY_HEADERS to every HTTP answer.

    Answers under `no_store_prefix` (uploaded data and results computed from
    it) also get `Cache-Control: no-store`, so no browser or proxy keeps them.
    """

    def __init__(self, app: ASGIApp, *, no_store_prefix: str) -> None:
        self.app = app
        self.no_store_prefix = no_store_prefix

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        no_store = scope["path"].startswith(self.no_store_prefix)

        async def send_with_headers(message: Message) -> None:
            if message["type"] == "http.response.start":
                headers = MutableHeaders(scope=message)
                for name, value in SECURITY_HEADERS.items():
                    if name not in headers:
                        headers[name] = value
                if no_store:
                    headers["Cache-Control"] = "no-store"
            await send(message)

        await self.app(scope, receive, send_with_headers)


class RateLimitMiddleware:
    """Fixed-window request limit per client IP for paths under `path_prefix`.

    State lives in this process only: with several workers or servers each
    one counts on its own. CORS preflights (OPTIONS) are never counted.
    A `limit` of 0 disables the check.
    """

    MAX_TRACKED_CLIENTS = 10_000

    def __init__(
        self,
        app: ASGIApp,
        *,
        limit: int,
        path_prefix: str,
        window_seconds: int = 60,
        clock: Callable[[], float] = time.monotonic,
        trusted_proxy_hops: int = 0,
    ) -> None:
        self.app = app
        self.limit = limit
        self.trusted_proxy_hops = trusted_proxy_hops
        self.path_prefix = path_prefix
        self.window_seconds = window_seconds
        self.clock = clock
        # client ip -> (window start, requests counted in that window)
        self._windows: dict[str, tuple[float, int]] = {}

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if (
            self.limit <= 0
            or scope["type"] != "http"
            or scope["method"] == "OPTIONS"
            or not scope["path"].startswith(self.path_prefix)
        ):
            await self.app(scope, receive, send)
            return

        retry_after = self._hit(_client_ip(scope, self.trusted_proxy_hops))
        if retry_after is None:
            await self.app(scope, receive, send)
            return
        body = ErrorResponse(error=ErrorBody(
            code="too_many_requests",
            message="Too many requests. Wait a moment and try again.",
            details=None,
        ))
        response = JSONResponse(
            status_code=429, content=body.model_dump(), headers={"Retry-After": str(retry_after)},
        )
        await response(scope, receive, send)

    def _hit(self, client: str) -> int | None:
        """Count one request; return seconds to wait when over the limit, else None."""
        now = self.clock()
        start, count = self._windows.get(client, (now, 0))
        if now - start >= self.window_seconds:
            start, count = now, 0
        if count >= self.limit:
            return max(1, math.ceil(start + self.window_seconds - now))
        if client not in self._windows and len(self._windows) >= self.MAX_TRACKED_CLIENTS:
            self._prune(now)
        self._windows[client] = (start, count + 1)
        return None

    def _prune(self, now: float) -> None:
        expired = [ip for ip, (start, _) in self._windows.items() if now - start >= self.window_seconds]
        for ip in expired:
            del self._windows[ip]
        if len(self._windows) >= self.MAX_TRACKED_CLIENTS:
            # Still full of active clients: forget the oldest windows.
            for ip, _ in sorted(self._windows.items(), key=lambda item: item[1][0])[: self.MAX_TRACKED_CLIENTS // 10]:
                del self._windows[ip]


def _log_proxy_chain(scope: Scope) -> None:
    """TEMP: log the shape of the proxy chain without logging any IP."""
    headers = {name.decode("latin-1"): value.decode("latin-1") for name, value in scope["headers"]}
    xff = [item.strip() for item in headers.get("x-forwarded-for", "").split(",") if item.strip()]
    cf = headers.get("cf-connecting-ip")
    ip_headers = sorted(h for h in headers if "ip" in h or "forward" in h or h.startswith("cf-"))
    print(
        "proxy-chain:",
        f"xff_len={len(xff)}",
        f"cf_ip_index={xff.index(cf) if cf in xff else None}",
        f"last_is_private={xff[-1].startswith(('10.', '172.', '192.168.')) if xff else None}",
        f"headers={ip_headers}",
        flush=True,
    )


def _client_ip(scope: Scope, trusted_proxy_hops: int = 0) -> str:
    """Client IP for rate limiting.

    Behind `trusted_proxy_hops` proxies, the entry that many places from the
    right of X-Forwarded-For was written by our outermost proxy. Entries
    further left come from the client and are never trusted.
    """
    if os.environ.get("NEXUS_DEBUG_PROXY_CHAIN") == "1":  # TEMP diagnostic, remove
        _log_proxy_chain(scope)
    if trusted_proxy_hops > 0:
        forwarded = [
            value.decode("latin-1")
            for name, value in scope.get("headers", [])
            if name == b"x-forwarded-for"
        ]
        hops = [item.strip() for item in ",".join(forwarded).split(",") if item.strip()]
        if len(hops) >= trusted_proxy_hops:
            return hops[-trusted_proxy_hops]
    client = scope.get("client")
    return client[0] if client else "unknown"


class _BodyTooLarge(Exception):
    pass


class BodySizeLimitMiddleware:
    """Stop reading a request body under `path_prefix` once it passes `max_bytes`.

    The Content-Length check in the route cannot see a chunked body, and
    Starlette writes uploaded files to a temporary file without a size cap.
    Counting bytes as they arrive bounds memory and disk for every request.
    """

    def __init__(self, app: ASGIApp, *, max_bytes: int, path_prefix: str) -> None:
        self.app = app
        self.max_bytes = max_bytes
        self.path_prefix = path_prefix

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http" or not scope["path"].startswith(self.path_prefix):
            await self.app(scope, receive, send)
            return

        received = 0
        started = False

        async def limited_receive() -> Message:
            nonlocal received
            message = await receive()
            if message["type"] == "http.request":
                received += len(message.get("body", b""))
                if received > self.max_bytes:
                    raise _BodyTooLarge
            return message

        async def tracking_send(message: Message) -> None:
            nonlocal started
            if message["type"] == "http.response.start":
                started = True
            await send(message)

        try:
            await self.app(scope, limited_receive, tracking_send)
        except _BodyTooLarge:
            if started:
                raise
            body = ErrorResponse(error=ErrorBody(
                code="file_too_large",
                message="The request is larger than the upload limit.",
                details=None,
            ))
            await JSONResponse(status_code=413, content=body.model_dump())(scope, receive, send)
