import json
from pathlib import Path

from fastapi.testclient import TestClient

from app.core.config import Settings
from app.main import create_app
from tests.conftest import ALLOWED_ORIGIN

URL = "/api/v1/datasets/explore"
SAMPLE = Path(__file__).resolve().parents[2] / "frontend" / "public" / "samples" / "nodux-retail-sample-synthetic.csv"


def post(client: TestClient, content: bytes, name: str = "data.csv", **data: str):
    return client.post(URL, files={"file": (name, content, "text/csv")}, data=data or None)


def test_explore_sales_sample(client: TestClient) -> None:
    response = post(client, SAMPLE.read_bytes(), SAMPLE.name)
    assert response.status_code == 200, response.text
    body = response.json()
    for key in ("profile", "overview", "time", "relationships", "groups", "insights", "limitations", "filters"):
        assert key in body
    assert body["overview"]["rows"] == body["profile"]["rows"] > 0
    assert body["time"]["column"] == "order_date"
    assert body["profile"]["sales_template"] is not None
    assert body["filters"] == []
    assert response.headers["x-content-type-options"] == "nosniff"


def test_explore_filters_apply(client: TestClient) -> None:
    clauses = [{"column": "region", "op": "eq", "value": "North"}]
    body = post(client, SAMPLE.read_bytes(), SAMPLE.name, filters=json.dumps(clauses)).json()
    region = next(c for c in body["profile"]["columns"] if c["name"] == "region")
    assert [v["value"] for v in region["top_values"]] == ["North"]
    assert body["filters"] == clauses


def test_explore_filters_remove_every_row(client: TestClient) -> None:
    clauses = [{"column": "quantity", "op": "gt", "value": 1_000_000}]
    response = post(client, SAMPLE.read_bytes(), SAMPLE.name, filters=json.dumps(clauses))
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["overview"]["rows"] == 0
    assert body["time"] is None
    assert [l["code"] for l in body["limitations"]] == ["no_rows_after_filters"]
    assert body["insights"] == []


def test_explore_invalid_filters(client: TestClient) -> None:
    response = post(client, SAMPLE.read_bytes(), SAMPLE.name, filters="[{bad")
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "invalid_filter"
    response = post(client, SAMPLE.read_bytes(), SAMPLE.name, filters=json.dumps([{"column": "x", "op": "eq", "value": "1"}]))
    assert response.json()["error"]["code"] == "invalid_filter"


def test_explore_declared_oversized_body() -> None:
    settings = Settings(
        _env_file=None, environment="test", cors_origins=[ALLOWED_ORIGIN],
        rate_limit_per_minute=0, upload_max_bytes=100,
    )
    client = TestClient(create_app(settings))
    response = post(client, b"a,b\n" + b"1,2\n" * 10_000)
    assert response.status_code == 413


def test_explore_is_rate_limited() -> None:
    settings = Settings(_env_file=None, environment="test", cors_origins=[ALLOWED_ORIGIN], rate_limit_per_minute=1)
    client = TestClient(create_app(settings))
    assert post(client, b"a,b\n1,x\n2,y\n").status_code == 200
    response = post(client, b"a,b\n1,x\n2,y\n")
    assert response.status_code == 429
