import json
from pathlib import Path

import pandas as pd
import pytest
from fastapi.testclient import TestClient

URL = "/api/v1/datasets/query"
SAMPLES = Path(__file__).resolve().parents[2] / "frontend" / "public" / "samples"
CSV = SAMPLES / "nodux-survey-sample-synthetic.csv"
XLSX = SAMPLES / "nodux-survey-sample-synthetic.xlsx"
XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


def post(client: TestClient, path: Path = CSV, **data: str):
    mime = XLSX_MIME if path.suffix == ".xlsx" else "text/csv"
    return client.post(URL, files={"file": (path.name, path.read_bytes(), mime)}, data=data or None)


def _frame() -> pd.DataFrame:
    return pd.read_csv(CSV, dtype=str, keep_default_na=False)


def _expected_mean_by_country() -> dict[str, float]:
    frame = _frame()
    satisfaction = pd.to_numeric(frame["satisfaction"], errors="coerce")
    present = frame["country"].str.strip() != ""
    means = satisfaction[present].groupby(frame["country"][present]).mean()
    return {country: round(float(value), 4) for country, value in means.items()}


def test_text_answered(client: TestClient) -> None:
    response = post(client, text="average satisfaction by country")
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["status"] == "answered"
    assert body["interpretation"] == "Average of satisfaction by country, top 10"
    assert body["chart_hint"] == "bar"
    assert body["language"] == "en"
    assert body["confidence"] == 1.0
    got = {row[0]: row[1] for row in body["result"]["rows"]}
    expected = _expected_mean_by_country()
    assert got.keys() == expected.keys()
    for country, value in expected.items():
        assert got[country] == pytest.approx(value, abs=1e-4)
    assert body["result"]["rows_used"] == 600
    assert body["query"]["measure"] == {"agg": "mean", "column": "satisfaction"}


def test_text_needs_builder_has_no_numbers(client: TestClient) -> None:
    body = post(client, text="satisfaction vs nps by country").json()
    assert body["status"] == "needs_builder"
    assert body["result"] is None
    assert body["chart_hint"] is None
    assert body["interpretation"] is None
    assert body["query"] is None
    assert body["draft"]["group_by"] == ["country"]
    assert body["draft"]["column"] == "satisfaction"


def test_query_json_answered(client: TestClient) -> None:
    query = {"measure": {"agg": "count"}, "group_by": ["channel"]}
    body = post(client, query=json.dumps(query)).json()
    assert body["status"] == "answered"
    assert body["confidence"] == 1.0
    assert body["language"] is None
    assert body["recognised"] == [] and body["unknown"] == []
    assert body["draft"]["agg"] == "count" and body["draft"]["group_by"] == ["channel"]
    assert sum(row[1] for row in body["result"]["rows"]) == 600 - (_frame()["channel"].str.strip() == "").sum()


def test_cross_filters_applied_first(client: TestClient) -> None:
    clauses = [{"column": "country", "op": "eq", "value": "Colombia"}]
    body = post(client, text="how many respondents", filters=json.dumps(clauses)).json()
    assert body["status"] == "answered", body
    colombia = int((_frame()["country"] == "Colombia").sum())
    assert body["result"]["rows"] == [[colombia]]
    assert body["result"]["rows_used"] == colombia


def test_cross_filter_never_hides_a_value_name(client: TestClient) -> None:
    # The explorer filter keeps Colombia only; the question names Germany.
    clauses = [{"column": "country", "op": "eq", "value": "Colombia"}]
    body = post(client, text="how many respondents in Germany", filters=json.dumps(clauses)).json()
    assert body["status"] == "answered"
    assert body["result"]["rows"] == [[0]]


def test_xlsx_sheet(client: TestClient) -> None:
    csv_rows = post(client, text="average satisfaction by country").json()["result"]["rows"]
    xlsx = post(client, XLSX, text="average satisfaction by country")
    assert xlsx.status_code == 200, xlsx.text
    assert xlsx.json()["result"]["rows"] == csv_rows


@pytest.mark.parametrize("data", [{}, {"text": "count", "query": json.dumps({"measure": {"agg": "count"}})}])
def test_both_or_neither_text_query(client: TestClient, data) -> None:
    response = post(client, **data)
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "invalid_query"


def test_text_too_long(client: TestClient) -> None:
    response = post(client, text="a" * 301)
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "invalid_query"


@pytest.mark.parametrize(
    "query",
    [
        "{not json",
        json.dumps({"measure": {"agg": "count"}, "extra": 1}),
        json.dumps({"measure": {"agg": "sum", "column": "comment"}}),
        json.dumps({"measure": {"agg": "count"}, "group_by": ["not_a_column"]}),
        json.dumps(["a list"]),
    ],
    ids=["malformed", "extra_key", "sum_over_text", "unknown_column", "not_an_object"],
)
def test_bad_query_json(client: TestClient, query: str) -> None:
    response = post(client, query=query)
    assert response.status_code == 422
    error = response.json()["error"]
    assert error["code"] == "invalid_query"
    assert error["message"]


def test_bad_query_filter_is_invalid_filter(client: TestClient) -> None:
    query = {"measure": {"agg": "count"}, "filters": [{"column": "country", "op": "gt", "value": 3}]}
    response = post(client, query=json.dumps(query))
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "invalid_filter"


def test_security_headers_apply(client: TestClient) -> None:
    response = post(client, text="how many respondents")
    assert response.headers["x-content-type-options"] == "nosniff"


def test_query_answers_a_year_column_by_year(client: TestClient) -> None:
    rows = "\n".join(f"T{i % 7},{1990 + i % 10},{i % 13}.5" for i in range(200))
    query = {"measure": {"agg": "mean", "column": "score"}, "group_by": ["year"], "time_grain": "month"}
    response = client.post(
        "/api/v1/datasets/query",
        files={"file": ("p.csv", f"town,year,score\n{rows}\n".encode(), "text/csv")},
        data={"query": json.dumps(query)},
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["query"]["time_grain"] == "year"
    assert body["interpretation"] == "Average of score per year"
    assert [row[0] for row in body["result"]["rows"]] == [str(y) for y in range(1990, 2000)]
