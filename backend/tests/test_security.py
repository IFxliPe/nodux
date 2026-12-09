from fastapi.testclient import TestClient

from app.core.config import Settings
from app.main import create_app
from tests.conftest import ALLOWED_ORIGIN

HEALTH = "/api/v1/health"
VALIDATE = "/api/v1/datasets/validate"

EXPECTED_HEADERS = {
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    "x-frame-options": "DENY",
    "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
}


def assert_security_headers(response) -> None:
    for name, value in EXPECTED_HEADERS.items():
        assert response.headers.get(name) == value, name


def test_headers_on_success(client: TestClient) -> None:
    response = client.get(HEALTH)
    assert response.status_code == 200
    assert_security_headers(response)


def test_headers_on_error(client: TestClient) -> None:
    response = client.get("/api/v1/nope")
    assert response.status_code == 404
    assert_security_headers(response)


def test_headers_on_unexpected_error(settings: Settings) -> None:
    app = create_app(settings)

    @app.get("/api/v1/boom")
    def boom() -> None:
        raise RuntimeError("secret detail")

    response = TestClient(app, raise_server_exceptions=False).get("/api/v1/boom")
    assert response.status_code == 500
    assert "secret detail" not in response.text
    assert_security_headers(response)


def test_datasets_answers_are_not_cached(client: TestClient) -> None:
    response = client.post(VALIDATE, data={"x": "1"})
    assert response.status_code >= 400
    assert response.headers.get("cache-control") == "no-store"
    assert_security_headers(response)


def test_health_is_not_marked_no_store(client: TestClient) -> None:
    assert client.get(HEALTH).headers.get("cache-control") != "no-store"


# --- rate limit -------------------------------------------------------------

VALID_CSV = b"order_id,order_date,category,quantity,unit_price,unit_cost\nA-1,2025-01-02,Home,1,2.50,1.00\n"


class FakeClock:
    def __init__(self) -> None:
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now


def limited_client(limit: int, clock: FakeClock | None = None, *, proxy_hops: int = 0) -> TestClient:
    settings = Settings(
        _env_file=None, environment="test", cors_origins=[ALLOWED_ORIGIN], rate_limit_per_minute=limit,
        trusted_proxy_hops=proxy_hops,
    )
    app = create_app(settings, clock=clock) if clock else create_app(settings)
    return TestClient(app)


def post_csv(client: TestClient, forwarded_for: str | None = None):
    headers = {"X-Forwarded-For": forwarded_for} if forwarded_for else None
    return client.post(VALIDATE, files={"file": ("data.csv", VALID_CSV, "text/csv")}, headers=headers)


def test_rate_limit_behind_proxy_ignores_spoofed_left_entries() -> None:
    # The proxy appends the real client IP; anything to its left is client-sent.
    client = limited_client(1, proxy_hops=1)
    assert post_csv(client, "1.1.1.1, 203.0.113.7").status_code == 200
    assert post_csv(client, "2.2.2.2, 203.0.113.7").status_code == 429


def test_rate_limit_behind_proxy_counts_each_client() -> None:
    client = limited_client(1, proxy_hops=1)
    assert post_csv(client, "203.0.113.7").status_code == 200
    assert post_csv(client, "203.0.113.8").status_code == 200


def test_rate_limit_without_proxy_ignores_forwarded_for() -> None:
    client = limited_client(1)
    assert post_csv(client, "203.0.113.7").status_code == 200
    assert post_csv(client, "203.0.113.8").status_code == 429


def test_rate_limit_blocks_after_limit() -> None:
    client = limited_client(2)
    assert post_csv(client).status_code == 200
    assert post_csv(client).status_code == 200
    response = post_csv(client)
    assert response.status_code == 429
    assert response.json()["error"]["code"] == "too_many_requests"
    retry_after = response.headers.get("retry-after", "")
    assert retry_after.isdigit() and int(retry_after) > 0
    assert response.headers.get("cache-control") == "no-store"
    assert_security_headers(response)


def test_rate_limit_ignores_health() -> None:
    client = limited_client(2)
    for _ in range(5):
        assert client.get(HEALTH).status_code == 200


def test_rate_limit_ignores_preflight() -> None:
    client = limited_client(1)
    preflight_headers = {"Origin": ALLOWED_ORIGIN, "Access-Control-Request-Method": "POST"}
    for _ in range(3):
        assert client.options(VALIDATE, headers=preflight_headers).status_code == 200
    assert post_csv(client).status_code == 200


def test_rate_limit_zero_disables() -> None:
    client = limited_client(0)
    for _ in range(5):
        assert post_csv(client).status_code == 200


def test_rate_limit_window_resets() -> None:
    clock = FakeClock()
    client = limited_client(1, clock)
    assert post_csv(client).status_code == 200
    assert post_csv(client).status_code == 429
    clock.now += 61
    assert post_csv(client).status_code == 200


def test_rate_limited_answer_keeps_cors_header() -> None:
    client = limited_client(1)
    post_csv(client)
    response = client.post(
        VALIDATE, files={"file": ("data.csv", VALID_CSV, "text/csv")}, headers={"Origin": ALLOWED_ORIGIN},
    )
    assert response.status_code == 429
    assert response.headers.get("access-control-allow-origin") == ALLOWED_ORIGIN


# --- body size limit ----------------------------------------------------------

import asyncio  # noqa: E402

from app.core.security import BodySizeLimitMiddleware  # noqa: E402


def run_streamed(limit: int, chunks: int, chunk_size: int = 1024, path: str = VALIDATE):
    """Stream `chunks` body messages (no Content-Length) through the middleware."""
    consumed = 0
    sent: list[dict] = []

    async def receive() -> dict:
        nonlocal consumed
        consumed += 1
        return {"type": "http.request", "body": b"x" * chunk_size, "more_body": consumed < chunks}

    async def send(message: dict) -> None:
        sent.append(message)

    async def app(scope, receive, send) -> None:
        while (await receive()).get("more_body"):
            pass
        await send({"type": "http.response.start", "status": 200, "headers": []})
        await send({"type": "http.response.body", "body": b"ok"})

    middleware = BodySizeLimitMiddleware(app, max_bytes=limit, path_prefix="/api/v1/datasets")
    scope = {"type": "http", "method": "POST", "path": path, "headers": []}
    asyncio.run(middleware(scope, receive, send))
    return consumed, sent


def test_body_limit_stops_reading_a_chunked_body() -> None:
    consumed, sent = run_streamed(limit=10 * 1024, chunks=1000)
    assert consumed <= 11
    assert sent[0]["status"] == 413
    assert b"file_too_large" in sent[1]["body"]


def test_body_limit_lets_small_bodies_through() -> None:
    consumed, sent = run_streamed(limit=10 * 1024, chunks=5)
    assert consumed == 5
    assert sent[0]["status"] == 200


def test_body_limit_ignores_other_paths() -> None:
    consumed, sent = run_streamed(limit=1024, chunks=50, path="/api/v1/health")
    assert consumed == 50
    assert sent[0]["status"] == 200


def test_chunked_upload_is_cut_by_the_app() -> None:
    settings = Settings(
        _env_file=None, environment="test", cors_origins=[ALLOWED_ORIGIN],
        rate_limit_per_minute=0, upload_max_bytes=100,
    )
    head = b'--B\r\nContent-Disposition: form-data; name="file"; filename="a.csv"\r\nContent-Type: text/csv\r\n\r\n'

    def body():
        yield head
        for _ in range(40):
            yield b"a,b\n" * 1024
        yield b"\r\n--B--\r\n"

    response = TestClient(create_app(settings)).post(
        VALIDATE, content=body(), headers={"Content-Type": "multipart/form-data; boundary=B", "Origin": ALLOWED_ORIGIN},
    )
    assert response.status_code == 413
    assert response.json()["error"]["message"] == "The request is larger than the upload limit."
    assert response.headers.get("access-control-allow-origin") == ALLOWED_ORIGIN
    assert_security_headers(response)
