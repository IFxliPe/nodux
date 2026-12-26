"""Join endpoints: /datasets/join/keys and /datasets/join (M17)."""

import json

import pytest
from fastapi.testclient import TestClient

from tests.test_datasets_api import assert_error
from tests.test_table_cache_api import BASE, FakeClock, make_client, multipart, with_token

DEMO = {"main_sample": "survey", "lookup_sample": "countries", "main_key": "country", "lookup_key": "country"}


@pytest.fixture
def client() -> TestClient:
    return make_client(FakeClock())[0]


def post(client: TestClient, endpoint: str, **fields: str):
    return client.post(f"{BASE}/{endpoint}", files=multipart(**fields))


def joined_token(client: TestClient) -> str:
    response = post(client, "join", **DEMO)
    assert response.status_code == 200, response.text
    return response.json()["table_token"]


def column(body: dict, name: str) -> dict:
    return next(c for c in body["columns"] if c["name"] == name)


def test_join_samples_demo(client: TestClient) -> None:
    response = post(client, "join", **DEMO)
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["rows"] == 600 and body["columns_count"] == 15
    join = body["join"]
    assert join["main_rows"] == 600 and join["matched_rows"] == 559
    assert join["match_share"] == "0.9317" and join["unmatched_rows"] == 41
    assert join["unmatched_examples"][0] == {"value": "Canada", "rows": 41}
    assert join["unused_lookup_rows"] == 1
    assert join["added_columns"] == ["region", "main_language", "support_team", "market_tier"]
    assert join["renamed"] == {}
    assert join["lookup_filename"] == "nodux-countries-lookup-synthetic.csv"
    assert body["filename"] == "nodux-survey-sample-synthetic+nodux-countries-lookup-synthetic.csv"
    assert body["sheets"] == [] and body["sheet"] is None
    assert body["sales_template"] is None
    assert body["table_token"] and body["table_expires_in"] == 900
    assert response.headers["x-content-type-options"] == "nosniff"


def test_join_with_main_token(client: TestClient) -> None:
    profile = post(client, "profile", sample="survey").json()
    fields = {**DEMO, "main_token": profile["table_token"]}
    del fields["main_sample"]
    body = post(client, "join", **fields).json()
    assert body["join"]["matched_rows"] == 559
    assert body["table_token"] != profile["table_token"]
    # The main table is still usable on its own.
    assert with_token(client, "profile", profile["table_token"]).status_code == 200


def test_join_keys_suggests_country(client: TestClient) -> None:
    response = post(client, "join/keys", main_sample="survey", lookup_sample="countries")
    assert response.status_code == 200, response.text
    first = response.json()["suggestions"][0]
    assert (first["main_key"], first["lookup_key"]) == ("country", "country")
    assert first["matched_rows"] == 559 and first["main_rows"] == 600
    assert first["match_share"] == "0.9317" and first["lookup_unique"] is True


def test_join_keys_explicit_pair(client: TestClient) -> None:
    body = post(client, "join/keys", main_sample="survey", lookup_sample="countries",
                main_key="country", lookup_key="region").json()
    [only] = body["suggestions"]
    assert only["lookup_key"] == "region" and only["lookup_unique"] is False


def test_join_keys_pair_needs_both(client: TestClient) -> None:
    response = post(client, "join/keys", main_sample="survey", lookup_sample="countries", main_key="country")
    assert_error(response, 422, "join_unknown_column")


def test_joined_token_on_other_endpoints(client: TestClient) -> None:
    token = joined_token(client)
    europe = [{"column": "region", "op": "eq", "value": "Europe"}]
    explore = with_token(client, "explore", token, filters=json.dumps(europe))
    assert explore.status_code == 200, explore.text
    assert explore.json()["overview"]["rows"] == 383

    assert with_token(client, "dashboard", token).status_code == 200

    query = with_token(client, "query", token, text="mean satisfaction by region")
    assert query.status_code == 200 and query.json()["status"] == "answered"

    export = with_token(client, "explore/export", token, locale="en")
    assert export.status_code == 200
    # The usual safe download name: "+" becomes "-" and the stem is capped.
    assert export.headers["content-disposition"] == (
        'attachment; filename="nodux-survey-sample-synthetic-nodux-countries-lookup-synthet-explore.csv"'
    )

    joined = with_token(client, "explore", token).json()["profile"]
    plain = post(client, "explore", sample="survey").json()["profile"]
    assert column(joined, "monthly_spend")["numeric"] == column(plain, "monthly_spend")["numeric"]


def test_joined_token_ignores_stale_sheet(client: TestClient) -> None:
    token = joined_token(client)
    plain = with_token(client, "dashboard", token).json()
    stale = with_token(client, "dashboard", token, sheet="Survey")
    assert stale.status_code == 200, stale.text
    assert stale.json()["facts"]["fingerprint"] == plain["facts"]["fingerprint"]
    assert with_token(client, "profile", token, sheet="Survey").json()["rows"] == 600


def test_join_fingerprint_differs_from_main(client: TestClient) -> None:
    token = joined_token(client)
    joined = with_token(client, "dashboard", token).json()["facts"]["fingerprint"]
    plain = post(client, "dashboard", sample="survey").json()["facts"]["fingerprint"]
    assert joined != plain


def test_join_errors(client: TestClient) -> None:
    assert_error(post(client, "join", main_sample="survey", main_key="country", lookup_key="country"),
                 422, "missing_file")
    both = {**DEMO, "lookup_token": "x" * 22}
    assert_error(post(client, "join", **both), 422, "file_and_token")
    assert_error(post(client, "join", **{**DEMO, "lookup_sample": "nope"}), 422, "unknown_sample")

    profile = post(client, "profile", sample="survey").json()
    token = profile["table_token"]
    client.post(f"{BASE}/table/forget", files=multipart(table_token=token))
    gone = {**DEMO, "main_token": token}
    del gone["main_sample"]
    assert_error(post(client, "join", **gone), 410, "table_expired")

    assert_error(post(client, "join", **{**DEMO, "main_key": "nope"}), 422, "join_unknown_column")
    assert_error(post(client, "join", **{**DEMO, "lookup_key": "region"}), 422, "lookup_key_not_unique")
    assert_error(post(client, "join", main_sample="survey", lookup_sample="countries"), 422, "join_unknown_column")


def test_join_unique_error_details(client: TestClient) -> None:
    body = post(client, "join", **{**DEMO, "lookup_key": "region"}).json()
    details = {d["field"]: d["message"] for d in body["error"]["details"]}
    assert details["column"] == "region" and details["duplicates"] == "2"


def test_join_needs_cache() -> None:
    client = make_client(FakeClock(), table_cache_max_mb=0)[0]
    assert_error(post(client, "join", **DEMO), 422, "join_needs_cache")
    assert_error(post(client, "join/keys", main_sample="survey", lookup_sample="countries"),
                 422, "join_needs_cache")


def test_join_rejects_files(client: TestClient) -> None:
    response = client.post(f"{BASE}/join", files={"file": ("a.csv", b"a,b\n1,2\n", "text/csv")}, data=DEMO)
    assert response.status_code in (400, 422)


def test_join_needs_multipart(client: TestClient) -> None:
    assert_error(client.post(f"{BASE}/join", data=DEMO), 415, "unsupported_media_type")


def test_health_version(client: TestClient) -> None:
    assert client.get("/api/v1/health").json()["version"] == "0.15.0"
