"""The `calculated` form field on the generic endpoints (M20)."""

import csv
import io
import json

import pytest
from fastapi.testclient import TestClient

from app.services import table_cache
from tests.pack_helpers import RETAIL
from tests.test_table_cache_api import BASE, XLSX_MIME, FakeClock, make_client, multipart

TWO_SHEETS = RETAIL.parents[2] / "e2e" / "fixtures" / "two-sheets.xlsx"
REVENUE = {"type": "formula", "name": "revenue", "formula": "[quantity]*[unit_price]"}
WEEKDAY = {"type": "date_part", "name": "weekday", "column": "order_date", "part": "weekday", "locale": "en"}
BOTH = json.dumps([REVENUE, WEEKDAY])


@pytest.fixture
def clock() -> FakeClock:
    return FakeClock()


@pytest.fixture
def client(clock: FakeClock) -> TestClient:
    return make_client(clock)[0]


def post(client: TestClient, endpoint: str, **fields: str):
    return client.post(f"{BASE}/{endpoint}", files=multipart(**fields))


def ok(response) -> dict:
    assert response.status_code == 200, response.text
    return response.json()


def upload(client: TestClient, endpoint: str = "profile", path=RETAIL, mime: str = "text/csv", **data: str):
    return client.post(f"{BASE}/{endpoint}", files={"file": (path.name, path.read_bytes(), mime)}, data=data)


@pytest.fixture
def token(client: TestClient) -> str:
    return ok(upload(client))["table_token"]


def names(body: dict) -> list[str]:
    return [c["name"] for c in body["columns"]]


def key_columns(pack: dict) -> list[str]:
    """The key dimensions, without the time column (it always comes first in the cube)."""
    return [d["column"] for d in pack["cube"]["dimensions"] if d["column"] != pack["facts"]["time_column"]]


def refusal(response) -> dict[str, str]:
    assert response.status_code == 422, response.text
    error = response.json()["error"]
    assert error["code"] == "invalid_calculated"
    return {d["field"]: d["message"] for d in error["details"]}


def test_profile(client: TestClient, token: str) -> None:
    body = ok(post(client, "profile", table_token=token, calculated=BOTH))
    assert names(body)[-2:] == ["revenue", "weekday"]
    assert [c["kind"] for c in body["columns"][-2:]] == ["number", "category"]
    assert body["columns_count"] == 10


def test_explore(client: TestClient, token: str) -> None:
    body = ok(post(client, "explore", table_token=token, calculated=BOTH))
    assert names(body["profile"])[-2:] == ["revenue", "weekday"]


def test_dashboard(client: TestClient, token: str) -> None:
    body = ok(post(client, "dashboard", table_token=token, calculated=BOTH))
    assert body["cube"]["measures"][0]["column"] == "revenue"
    assert key_columns(body)[0] == "weekday"
    assert "rank_bars:revenue:weekday:-" in [c["id"] for c in body["candidates"]]


def test_query(client: TestClient, token: str) -> None:
    body = ok(post(client, "query", table_token=token, calculated=BOTH, text="average revenue by weekday"))
    assert body["status"] == "answered"
    first = body["result"]["rows"][0]
    assert first[0] == "Tuesday"
    assert first[1] == pytest.approx(104.694, abs=5e-5)


def test_export(client: TestClient, token: str) -> None:
    response = post(client, "explore/export", table_token=token, calculated=BOTH, locale="en")
    assert response.status_code == 200, response.text
    cells = {cell for row in csv.reader(io.StringIO(response.content.decode("utf-8-sig"))) for cell in row}
    assert {"revenue", "weekday"} <= cells


def test_export_escapes_name(client: TestClient, token: str) -> None:
    column = json.dumps([{**REVENUE, "name": "=cmd"}])
    response = post(client, "explore/export", table_token=token, calculated=column)
    cells = {cell for row in csv.reader(io.StringIO(response.content.decode("utf-8-sig"))) for cell in row}
    assert "'=cmd" in cells and "=cmd" not in cells


def test_filter_on_calculated(client: TestClient, token: str) -> None:
    monday = json.dumps([{"column": "weekday", "op": "eq", "value": "Monday"}])
    body = ok(post(client, "explore", table_token=token, calculated=BOTH, filters=monday))
    assert body["overview"]["rows"] == 85


def test_chosen_key_on_calculated(client: TestClient, token: str) -> None:
    body = ok(post(client, "dashboard", table_token=token, calculated=BOTH, keys='["weekday"]'))
    assert key_columns(body) == ["weekday"]
    assert body["keys_source"] == "user"


@pytest.mark.parametrize("endpoint", ["profile", "explore", "dashboard"])
def test_sample_not_memoised(client: TestClient, endpoint: str) -> None:
    drop = ("table_token", "table_expires_in")

    def answer(**fields: str) -> dict:
        body = ok(post(client, endpoint, sample="sales", **fields))
        return {key: value for key, value in body.items() if key not in drop}

    default = answer()
    assert answer(calculated=BOTH) != default
    assert answer() == default
    fresh = make_client(FakeClock())[0]
    ok(post(fresh, endpoint, sample="sales", calculated=BOTH))  # first request of the process
    body = ok(post(fresh, endpoint, sample="sales"))
    assert {key: value for key, value in body.items() if key not in drop} == default


def test_works_after_410(client: TestClient, clock: FakeClock, token: str) -> None:
    clock.now += 10_000
    assert post(client, "profile", table_token=token, calculated=BOTH).status_code == 410
    assert "revenue" in names(ok(upload(client, calculated=BOTH)))


def test_joined_table(client: TestClient) -> None:
    joined = ok(post(
        client, "join", main_sample="survey", lookup_sample="countries", main_key="country", lookup_key="country",
    ))
    ages = json.dumps([{"type": "ranges", "name": "ages", "column": "age", "edges": ["30", "45"]}])
    body = ok(post(client, "profile", table_token=joined["table_token"], calculated=ages))
    assert {"region", "ages"} <= set(names(body))
    pack = ok(post(client, "dashboard", table_token=joined["table_token"], calculated=ages))
    assert key_columns(pack)[0] == "ages"
    # A stale sheet name from the client does not matter: a joined table has none.
    stale = ok(post(client, "profile", table_token=joined["table_token"], sheet="Old"))
    assert joined["fingerprint"] == body["fingerprint"] == stale["fingerprint"] == pack["facts"]["fingerprint"]


def test_fingerprint_csv(client: TestClient, token: str) -> None:
    profile = ok(post(client, "profile", table_token=token))
    pack = ok(post(client, "dashboard", table_token=token))
    assert len(profile["fingerprint"]) == 32
    assert profile["fingerprint"] == pack["facts"]["fingerprint"]
    assert ok(post(client, "profile", table_token=token, calculated=BOTH))["fingerprint"] == profile["fingerprint"]
    with_columns = ok(post(client, "dashboard", table_token=token, calculated=BOTH))
    assert with_columns["facts"]["fingerprint"] == profile["fingerprint"]


def test_fingerprint_sheets(client: TestClient) -> None:
    first = ok(upload(client, path=TWO_SHEETS, mime=XLSX_MIME))
    token = first["table_token"]
    prints = {}
    for sheet in ("North", "South"):
        profile = ok(post(client, "profile", table_token=token, sheet=sheet))
        pack = ok(post(client, "dashboard", table_token=token, sheet=sheet))
        assert profile["fingerprint"] == pack["facts"]["fingerprint"]
        prints[sheet] = profile["fingerprint"]
    assert first["fingerprint"] == prints["North"] != prints["South"]


def test_fingerprint_of_a_sample(client: TestClient) -> None:
    profile = ok(post(client, "profile", sample="messy"))
    pack = ok(post(client, "dashboard", sample="messy"))
    assert profile["fingerprint"] == pack["facts"]["fingerprint"]


def test_error_details(client: TestClient, token: str) -> None:
    bad = json.dumps([{**REVENUE, "formula": "[quantity]*[nope]"}])
    for endpoint in ("profile", "explore", "dashboard", "explore/export"):
        assert refusal(post(client, endpoint, table_token=token, calculated=bad)) == {
            "column": "revenue", "reason": "unknown_column", "value": "nope",
        }
    # The token still works.
    ok(post(client, "profile", table_token=token))


def test_type_change_breaks_formula(client: TestClient, token: str) -> None:
    overrides = json.dumps({"quantity": "category"})
    response = post(client, "profile", table_token=token, calculated=BOTH, overrides=overrides)
    assert refusal(response) == {"column": "revenue", "reason": "not_a_number", "value": "quantity"}


def test_type_change_of_a_calculated_column_is_refused(client: TestClient, token: str) -> None:
    overrides = json.dumps({"revenue": "category"})
    response = post(client, "profile", table_token=token, calculated=BOTH, overrides=overrides)
    assert response.json()["error"]["code"] == "invalid_overrides"


def test_file_with_a_bad_list_leaves_no_entry() -> None:
    client, app = make_client(FakeClock())
    refusal(upload(client, calculated='[{"type": "formula", "name": "x", "formula": "nope"}]'))
    assert app.state.table_cache.stats()[0] == 0


def test_sales_endpoints_ignore_the_field(client: TestClient) -> None:
    ok(upload(client, "analyze", calculated="not json"))


def test_computed_once_per_token(client: TestClient, token: str, monkeypatch: pytest.MonkeyPatch) -> None:
    calls = []
    real = table_cache.extend_table
    monkeypatch.setattr(table_cache, "extend_table", lambda *args: calls.append(1) or real(*args))
    for endpoint in ("profile", "explore", "dashboard"):
        ok(post(client, endpoint, table_token=token, calculated=BOTH))
    assert len(calls) == 1
