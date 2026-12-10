"""Generic endpoints accept a table token instead of the file (M15a)."""

import io
import json

import pytest
from fastapi.testclient import TestClient
from openpyxl import Workbook

from app.core.config import Settings
from app.main import create_app
from tests.conftest import ALLOWED_ORIGIN
from tests.pack_helpers import SURVEY, SURVEY_XLSX
from tests.test_datasets_api import assert_error

BASE = "/api/v1/datasets"
XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
TOKEN_FIELDS = ("table_token", "table_expires_in")
SAMPLES = {
    "csv": (SURVEY, "text/csv"),
    "xlsx": (SURVEY_XLSX, XLSX_MIME),
}
EXTRA = {
    "profile": {},
    "explore": {"filters": json.dumps([{"column": "country", "op": "eq", "value": "Germany"}])},
    "dashboard": {},
    "query": {"text": "average satisfaction by country"},
}


class FakeClock:
    def __init__(self) -> None:
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now


def make_client(clock: FakeClock | None = None, **overrides) -> tuple[TestClient, object]:
    values = {"rate_limit_per_minute": 0, **overrides}
    settings = Settings(_env_file=None, environment="test", cors_origins=[ALLOWED_ORIGIN], **values)
    app = create_app(settings, clock=clock or FakeClock())
    return TestClient(app), app


@pytest.fixture
def clock() -> FakeClock:
    return FakeClock()


@pytest.fixture
def api(clock: FakeClock):
    return make_client(clock)


def upload(client: TestClient, endpoint: str, kind: str = "csv", **data: str):
    path, mime = SAMPLES[kind]
    return client.post(f"{BASE}/{endpoint}", files={"file": (path.name, path.read_bytes(), mime)}, data=data or None)


def multipart(**fields: str) -> dict:
    """Text fields sent as multipart/form-data, like the browser's FormData."""
    return {name: (None, value) for name, value in fields.items()}


def with_token(client: TestClient, endpoint: str, token: str, **data: str):
    return client.post(f"{BASE}/{endpoint}", files=multipart(table_token=token, **data))


def strip(body: dict) -> dict:
    return {k: v for k, v in body.items() if k not in TOKEN_FIELDS}


def token_of(client: TestClient, kind: str = "csv") -> str:
    response = upload(client, "profile", kind)
    assert response.status_code == 200, response.text
    return response.json()["table_token"]


def two_sheet_xlsx() -> bytes:
    wb = Workbook()
    wb.active.title = "A"
    wb.active.append(["city", "amount"])
    for i in range(30):
        wb.active.append([["Lyon", "Paris", "Nice"][i % 3], i + 1])
    ws = wb.create_sheet("B")
    ws.append(["team", "score", "hours"])
    for i in range(20):
        ws.append([["red", "blue"][i % 2], i * 2, i % 7])
    buffer = io.BytesIO()
    wb.save(buffer)
    return buffer.getvalue()


def test_upload_returns_token_and_expiry(api) -> None:
    client, _ = api
    body = upload(client, "profile").json()
    assert isinstance(body["table_token"], str) and len(body["table_token"]) == 22
    assert body["table_expires_in"] == 900


@pytest.mark.parametrize("kind", ["csv", "xlsx"])
@pytest.mark.parametrize("endpoint", ["profile", "explore", "dashboard", "query"])
def test_token_response_equals_upload_response(api, endpoint: str, kind: str) -> None:
    client, _ = api
    first = upload(client, endpoint, kind, **EXTRA[endpoint])
    assert first.status_code == 200, first.text
    token = first.json()["table_token"]
    assert token
    again = with_token(client, endpoint, token, **EXTRA[endpoint])
    assert again.status_code == 200, again.text
    assert again.json()["table_token"] == token
    assert strip(again.json()) == strip(first.json())
    if endpoint == "query":
        assert first.json()["status"] == "answered"


def test_cache_disabled_same_body(api) -> None:
    client, _ = api
    cached = upload(client, "explore", **EXTRA["explore"]).json()
    plain_client, _ = make_client(table_cache_max_mb=0)
    plain = upload(plain_client, "explore", **EXTRA["explore"]).json()
    assert plain["table_token"] is None and plain["table_expires_in"] is None
    assert strip(plain) == strip(cached)


@pytest.mark.parametrize("token", ["A" * 22, "bad token!", "x"])
def test_unknown_token_410(api, token: str) -> None:
    client, _ = api
    assert_error(with_token(client, "profile", token), 410, "table_expired")


def test_expired_after_idle(api, clock: FakeClock) -> None:
    client, _ = api
    token = token_of(client)
    clock.now += 901
    assert_error(with_token(client, "explore", token), 410, "table_expired")


def test_file_and_token_422(api) -> None:
    client, _ = api
    token = token_of(client)
    assert_error(upload(client, "profile", table_token=token), 422, "file_and_token")


def test_neither_422_missing_file(api) -> None:
    client, _ = api
    assert_error(client.post(f"{BASE}/profile", files=multipart(sheet="x")), 422, "missing_file")


def test_token_in_query_string_ignored(api) -> None:
    client, _ = api
    token = token_of(client)
    response = client.post(f"{BASE}/profile?table_token={token}", files=multipart(sheet=""))
    assert_error(response, 422, "missing_file")


def test_sheet_switch_with_token(api) -> None:
    client, _ = api
    files = {"file": ("book.xlsx", two_sheet_xlsx(), XLSX_MIME)}
    first = client.post(f"{BASE}/profile", files=files, data={"sheet": "A"})
    assert first.status_code == 200, first.text
    assert first.json()["sheet"] == "A"
    switched = with_token(client, "profile", first.json()["table_token"], sheet="B")
    assert switched.status_code == 200, switched.text
    assert switched.json()["sheet"] == "B"
    assert [c["name"] for c in switched.json()["columns"]] == ["team", "score", "hours"]


def test_error_keeps_entry(api) -> None:
    client, _ = api
    token = token_of(client)
    bad = with_token(client, "profile", token, overrides=json.dumps({"age": "spaceship"}))
    assert_error(bad, 422, "invalid_overrides")
    assert with_token(client, "profile", token).status_code == 200


def test_forget_always_204(api) -> None:
    client, _ = api
    token = token_of(client)
    url = f"{BASE}/table/forget"
    for response in (
        client.post(url, data={"table_token": "A" * 22}),
        client.post(url, data={"table_token": "not a token at all"}),
        client.post(url, data={}),
        client.post(url, content=b"\x00\xff garbage", headers={"content-type": "application/octet-stream"}),
        client.post(url, json={"table_token": token}),
        client.post(url, data={"table_token": token}),
    ):
        assert response.status_code == 204
        assert response.content == b""
    assert_error(with_token(client, "profile", token), 410, "table_expired")


def test_forget_multipart(api) -> None:
    client, _ = api
    token = token_of(client)
    response = client.post(f"{BASE}/table/forget", files=multipart(table_token=token))
    assert response.status_code == 204
    assert_error(with_token(client, "profile", token), 410, "table_expired")


def _csv_without_generated_line(content: bytes) -> list[str]:
    return [line for line in content.decode("utf-8-sig").splitlines() if not line.startswith("Generated at")]


def test_export_with_token_same_csv(api) -> None:
    client, _ = api
    token = token_of(client)
    by_file = upload(client, "explore/export", **EXTRA["explore"])
    by_token = with_token(client, "explore/export", token, **EXTRA["explore"])
    assert by_file.status_code == 200 and by_token.status_code == 200, by_token.text
    assert by_file.headers["content-disposition"] == by_token.headers["content-disposition"]
    assert _csv_without_generated_line(by_token.content) == _csv_without_generated_line(by_file.content)


def test_export_with_file_creates_no_entry(api) -> None:
    client, app = api
    before = app.state.table_cache.stats()
    assert upload(client, "explore/export").status_code == 200
    assert app.state.table_cache.stats() == before


def test_sales_endpoint_ignores_token(api) -> None:
    client, _ = api
    token = token_of(client)
    assert_error(client.post(f"{BASE}/analyze", files=multipart(table_token=token)), 422, "missing_file")


def test_cached_calls_count_for_rate_limit(clock: FakeClock) -> None:
    client, _ = make_client(clock, rate_limit_per_minute=2)
    token = token_of(client)
    assert with_token(client, "profile", token).status_code == 200
    assert_error(with_token(client, "profile", token), 429, "too_many_requests")


def test_failed_first_upload_keeps_no_entry(api) -> None:
    client, app = api
    response = upload(client, "explore", filters=json.dumps([{"column": "nope", "op": "eq", "value": "x"}]))
    assert_error(response, 422, "invalid_filter")
    assert app.state.table_cache.stats() == (0, 0)


# ---------------------------------------------------------------- typed-table cache (M15b)


def test_cached_typed_not_mutated(api) -> None:
    client, _ = api
    token = token_of(client)
    before = with_token(client, "explore", token)
    assert before.status_code == 200, before.text
    for endpoint in ("explore", "dashboard", "query"):
        response = with_token(client, endpoint, token, **EXTRA[endpoint])
        assert response.status_code == 200, response.text
    with_token(client, "query", token, text="count by gender", filters=EXTRA["explore"]["filters"])
    after = with_token(client, "explore", token)
    assert after.json() == before.json()


@pytest.mark.parametrize("endpoint", ["explore", "dashboard", "query"])
def test_typed_cache_same_body_with_overrides(api, endpoint: str) -> None:
    client, _ = api
    data = {**EXTRA[endpoint], "overrides": json.dumps({"satisfaction": "category"})}
    token = token_of(client)
    first = with_token(client, endpoint, token, **data)
    second = with_token(client, endpoint, token, **data)
    assert first.status_code == 200, first.text
    plain_client, _ = make_client(table_cache_max_mb=0)
    plain = upload(plain_client, endpoint, **data)
    assert plain.status_code == 200, plain.text
    assert strip(first.json()) == strip(second.json()) == strip(plain.json())
