"""Pinned public samples: sent by id, parsed once per process (M15c)."""

import io
import json
import logging
import threading
import time
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.services.samples import SAMPLE_FILES, SAMPLES_DIR, SampleStore
from app.services.table_cache import SHARED_ENTRY_BYTES
from app.services.tabular import TableLimits
from app.core.errors import AppError
from tests.test_datasets_api import assert_error
from tests.test_table_cache_api import BASE, FakeClock, make_client, multipart, strip

FRONTEND_SAMPLES = Path(__file__).resolve().parents[2] / "frontend" / "public" / "samples"
XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
LIMITS = TableLimits(max_bytes=10 * 1024 * 1024, max_rows=200_000, max_columns=200, max_cells=1_000_000)


def _mime(name: str) -> str:
    return XLSX_MIME if name.endswith(".xlsx") else "text/csv"


def by_file(client: TestClient, endpoint: str, sample_id: str, **data: str):
    name = SAMPLE_FILES[sample_id]
    raw = (SAMPLES_DIR / name).read_bytes()
    return client.post(f"{BASE}/{endpoint}", files={"file": (name, raw, _mime(name))}, data=data or None)


def by_sample(client: TestClient, endpoint: str, sample_id: str, **data: str):
    return client.post(f"{BASE}/{endpoint}", files=multipart(sample=sample_id, **data))


def by_token(client: TestClient, endpoint: str, token: str, **data: str):
    return client.post(f"{BASE}/{endpoint}", files=multipart(table_token=token, **data))


@pytest.fixture(autouse=True)
def join_warm_threads():
    """Startup warm-up threads must not outlive their test: later spies would count their calls."""
    yield
    for thread in threading.enumerate():
        if thread.name == "nodux-samples-warm":
            thread.join(timeout=120)


@pytest.fixture
def clock() -> FakeClock:
    return FakeClock()


@pytest.fixture
def client(clock: FakeClock) -> TestClient:
    return make_client(clock)[0]


@pytest.mark.parametrize("sample_id", sorted(SAMPLE_FILES))
def test_sample_files_match_frontend(sample_id: str) -> None:
    name = SAMPLE_FILES[sample_id]
    if not FRONTEND_SAMPLES.is_dir():
        pytest.skip("frontend folder absent (backend-only deploy)")
    assert (SAMPLES_DIR / name).read_bytes() == (FRONTEND_SAMPLES / name).read_bytes()


@pytest.mark.parametrize("sample_id", sorted(SAMPLE_FILES))
def test_profile_sample_equals_upload(client: TestClient, sample_id: str) -> None:
    pinned = by_sample(client, "profile", sample_id)
    uploaded = by_file(client, "profile", sample_id)
    assert pinned.status_code == 200, pinned.text
    assert pinned.json()["table_token"]
    assert strip(pinned.json()) == strip(uploaded.json())


def test_unknown_sample_422(client: TestClient) -> None:
    assert_error(by_sample(client, "profile", "nope"), 422, "unknown_sample")


def test_sample_and_file_422(client: TestClient) -> None:
    name = SAMPLE_FILES["survey"]
    response = client.post(
        f"{BASE}/profile",
        files={"file": (name, (SAMPLES_DIR / name).read_bytes(), "text/csv"), "sample": (None, "survey")},
    )
    assert_error(response, 422, "file_and_token")


def test_sample_and_token_422(client: TestClient) -> None:
    token = by_sample(client, "profile", "survey").json()["table_token"]
    response = client.post(f"{BASE}/profile", files=multipart(sample="survey", table_token=token))
    assert_error(response, 422, "file_and_token")


@pytest.mark.parametrize(
    ("endpoint", "data"),
    [
        ("explore", {}),
        ("explore", {"filters": json.dumps([{"column": "country", "op": "eq", "value": "Germany"}])}),
        ("dashboard", {}),
        ("query", {"text": "count by country"}),
        ("explore/export", {"locale": "fr"}),
    ],
)
def test_sample_on_every_generic_endpoint(client: TestClient, endpoint: str, data: dict) -> None:
    pinned = by_sample(client, endpoint, "survey", **data)
    uploaded = by_file(client, endpoint, "survey", **data)
    assert pinned.status_code == 200, pinned.text
    if endpoint == "explore/export":
        # The CSV carries a generation time to the second: compare all other lines.
        def body(response) -> list[str]:
            return [line for line in response.content.decode("utf-8-sig").splitlines() if "UTC" not in line]

        assert body(pinned) == body(uploaded)
        assert pinned.headers["content-disposition"] == uploaded.headers["content-disposition"]
    else:
        assert strip(pinned.json()) == strip(uploaded.json())


def test_sample_token_then_expired_then_sample_again(client: TestClient, clock: FakeClock) -> None:
    first = by_sample(client, "profile", "messy")
    token = first.json()["table_token"]
    clock.now += 901
    assert_error(by_token(client, "explore", token), 410, "table_expired")
    again = by_sample(client, "profile", "messy")
    assert again.status_code == 200
    assert strip(again.json()) == strip(first.json())


def test_sample_sheet_switch_and_override(client: TestClient) -> None:
    token = by_sample(client, "profile", "messy").json()["table_token"]
    switched = by_token(client, "profile", token, sheet="Read me")
    uploaded = by_file(client, "profile", "messy", sheet="Read me")
    assert switched.status_code == uploaded.status_code
    if uploaded.status_code == 200:
        assert strip(switched.json()) == strip(uploaded.json())
    else:
        assert switched.json() == uploaded.json()

    survey = by_sample(client, "profile", "survey").json()["table_token"]
    overrides = json.dumps({"age": "category"})
    overridden = by_token(client, "profile", survey, overrides=overrides)
    assert overridden.status_code == 200, overridden.text
    assert strip(overridden.json()) == strip(by_file(client, "profile", "survey", overrides=overrides).json())


def test_sample_first_call_with_sheet(client: TestClient) -> None:
    pinned = by_sample(client, "profile", "messy", sheet="Survey")
    assert pinned.status_code == 200, pinned.text
    assert strip(pinned.json()) == strip(by_file(client, "profile", "messy", sheet="Survey").json())


def test_pinned_not_mutated(client: TestClient) -> None:
    filters = json.dumps([{"column": "country", "op": "eq", "value": "Germany"}])
    token_a = by_sample(client, "profile", "survey").json()["table_token"]
    token_b = by_sample(client, "profile", "survey").json()["table_token"]
    assert token_a != token_b
    assert by_token(client, "explore", token_a, filters=filters).status_code == 200
    assert by_token(client, "query", token_a, text="count by country", filters=filters).status_code == 200
    plain_b = by_token(client, "explore", token_b)
    fresh = by_file(client, "explore", "survey")
    assert strip(plain_b.json()) == strip(fresh.json())


def test_own_file_named_like_sample_is_parsed(client: TestClient) -> None:
    name = SAMPLE_FILES["survey"]
    lines = (SAMPLES_DIR / name).read_bytes().decode("utf-8").splitlines()
    edited = ("\n".join(lines[:101]) + "\n").encode("utf-8")  # header + 100 rows
    response = client.post(f"{BASE}/profile", files={"file": (name, edited, "text/csv")})
    assert response.status_code == 200
    assert response.json()["rows"] == 100
    assert by_sample(client, "profile", "survey").json()["rows"] != 100


def test_shared_entry_does_not_count_frame_bytes(clock: FakeClock) -> None:
    client, app = make_client(clock)
    assert by_sample(client, "profile", "survey").status_code == 200
    assert app.state.table_cache.stats() == (1, SHARED_ENTRY_BYTES)

    off, _ = make_client(clock, table_cache_max_mb=0)
    response = by_sample(off, "profile", "survey")
    assert response.status_code == 200
    assert response.json()["table_token"] is None
    assert by_sample(off, "dashboard", "survey").status_code == 200


def test_dashboard_sample_memo(clock: FakeClock, monkeypatch: pytest.MonkeyPatch) -> None:
    client, app = make_client(clock)
    import app.api.datasets as datasets

    calls = []
    real = datasets.build_pack

    def spy(*args, **kwargs):
        calls.append(1)
        return real(*args, **kwargs)

    monkeypatch.setattr(datasets, "build_pack", spy)
    first = by_sample(client, "dashboard", "survey")
    second = by_sample(client, "dashboard", "survey")
    assert first.status_code == second.status_code == 200
    assert len(calls) == 1
    assert first.json()["table_token"] != second.json()["table_token"]
    assert strip(first.json()) == strip(second.json())
    # A token call on the same sample (no sheet, no overrides) reuses the memo too.
    assert by_token(client, "dashboard", first.json()["table_token"]).status_code == 200
    assert len(calls) == 1
    # Overrides build a new pack.
    by_sample(client, "dashboard", "survey", overrides=json.dumps({"age": "category"}))
    assert len(calls) == 2


def test_warm_skips_broken_sample(tmp_path: Path, caplog: pytest.LogCaptureFixture) -> None:
    for sample_id, name in SAMPLE_FILES.items():
        data = b"PK\x03\x04 not a workbook" if sample_id == "messy" else (SAMPLES_DIR / name).read_bytes()
        (tmp_path / name).write_bytes(data)
    store = SampleStore(LIMITS, tmp_path)
    with caplog.at_level(logging.WARNING):
        store.warm()
    assert "messy" in caplog.text
    assert store.get("survey").table.frame.shape[0] > 0
    with pytest.raises(AppError) as error:
        store.get("messy")
    assert error.value.status == 422


def test_startup_warms_every_sample(clock: FakeClock) -> None:
    _, app = make_client(clock)
    with TestClient(app):
        deadline = time.monotonic() + 20
        while len(app.state.samples._samples) < len(SAMPLE_FILES) and time.monotonic() < deadline:
            time.sleep(0.05)
        assert sorted(app.state.samples._samples) == sorted(SAMPLE_FILES)


def test_startup_does_not_wait_for_samples(clock: FakeClock, monkeypatch: pytest.MonkeyPatch) -> None:
    release = threading.Event()
    monkeypatch.setattr(SampleStore, "warm", lambda self: release.wait(5))
    _, app = make_client(clock)
    started = time.monotonic()
    try:
        with TestClient(app) as client:
            assert client.get("/api/v1/health").status_code == 200
            assert time.monotonic() - started < 2
    finally:
        release.set()


def _spy(monkeypatch: pytest.MonkeyPatch, name: str) -> list[int]:
    import app.api.datasets as datasets

    calls: list[int] = []
    real = getattr(datasets, name)

    def spy(*args, **kwargs):
        calls.append(1)
        return real(*args, **kwargs)

    monkeypatch.setattr(datasets, name, spy)
    return calls


def test_dashboard_memo_with_default_sheet_name(clock: FakeClock, monkeypatch: pytest.MonkeyPatch) -> None:
    # The web app sends the sheet the profile answered ("Survey") on later calls.
    client, _ = make_client(clock)
    calls = _spy(monkeypatch, "build_pack")
    first = by_sample(client, "dashboard", "messy")
    sheet = by_sample(client, "profile", "messy").json()["sheet"]
    assert sheet
    again = by_token(client, "dashboard", first.json()["table_token"], sheet=sheet)
    assert again.status_code == 200
    assert len(calls) == 1
    assert strip(again.json()) == strip(first.json())


@pytest.mark.parametrize("endpoint, builder", [("explore", "explore_dataset"), ("profile", "build_profile")])
def test_default_answer_memo(
    endpoint: str, builder: str, clock: FakeClock, monkeypatch: pytest.MonkeyPatch,
) -> None:
    client, _ = make_client(clock)
    calls = _spy(monkeypatch, builder)
    first = by_sample(client, endpoint, "messy")
    sheet = first.json()["sheet"] if endpoint == "profile" else by_sample(client, "profile", "messy").json()["sheet"]
    second = by_sample(client, endpoint, "messy")
    token_call = by_token(client, endpoint, first.json()["table_token"], sheet=sheet)
    assert first.status_code == second.status_code == token_call.status_code == 200
    assert len(calls) == 1
    assert first.json()["table_token"] != second.json()["table_token"]
    assert strip(first.json()) == strip(second.json()) == strip(token_call.json())
    # Overrides build a new answer.
    by_sample(client, endpoint, "survey")
    by_sample(client, endpoint, "survey", overrides=json.dumps({"age": "category"}))
    assert len(calls) == 3


def test_explore_memo_not_used_with_filters(clock: FakeClock, monkeypatch: pytest.MonkeyPatch) -> None:
    client, _ = make_client(clock)
    calls = _spy(monkeypatch, "explore_dataset")
    whole = by_sample(client, "explore", "survey")
    filtered = by_sample(
        client, "explore", "survey",
        filters=json.dumps([{"column": "country", "op": "eq", "value": "Germany"}]),
    )
    again = by_sample(client, "explore", "survey")
    assert whole.status_code == filtered.status_code == again.status_code == 200
    assert len(calls) == 2
    assert filtered.json()["overview"]["rows"] < whole.json()["overview"]["rows"]
    assert strip(again.json()) == strip(whole.json())


def test_startup_warms_default_answers(clock: FakeClock, monkeypatch: pytest.MonkeyPatch) -> None:
    # After a restart the first "Try ..." click must not pay for the answers either.
    _, app = make_client(clock)
    with TestClient(app) as client:
        expected = {(kind, sample) for kind in ("profile", "explore", "dashboard") for sample in SAMPLE_FILES}
        deadline = time.monotonic() + 60
        while set(app.state.samples._answers) != expected and time.monotonic() < deadline:
            time.sleep(0.05)
        assert set(app.state.samples._answers) == expected
        calls = _spy(monkeypatch, "explore_dataset")
        response = by_sample(client, "explore", "messy")
        assert response.status_code == 200
        assert response.json()["table_token"]
        assert calls == []


def test_countries_sample() -> None:
    name = SAMPLE_FILES["countries"]
    assert name == "nodux-countries-lookup-synthetic.csv"
    text = (SAMPLES_DIR / name).read_bytes().decode("utf-8")
    assert not text.startswith("﻿")  # LF is written; core.autocrlf may make it CRLF on checkout
    lines = text.splitlines()
    assert lines[0] == "country,region,main_language,support_team,market_tier"
    assert [line.split(",")[0] for line in lines[1:]] == ["Colombia", "France", "Germany", "mexico", "Spain", "Italy"]
    assert "Canada" not in text
    if FRONTEND_SAMPLES.is_dir():
        assert (FRONTEND_SAMPLES / name).read_bytes() == text.encode("utf-8")


def test_unknown_sample_lists_countries(client: TestClient) -> None:
    response = by_sample(client, "profile", "nope")
    assert "countries" in response.json()["error"]["message"]
