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


# --- M23: the answer is the answer to the question --------------------------------------

RETAIL_CSV = SAMPLES / "nodux-retail-sample-synthetic.csv"


def ask_sample(client: TestClient, sample: str, text: str) -> dict:
    response = client.post(URL, files={"sample": (None, sample), "text": (None, text)})
    assert response.status_code == 200, response.text
    return response.json()


def one_number(client: TestClient, sample: str, text: str) -> float:
    body = ask_sample(client, sample, text)
    assert body["status"] == "answered", body
    assert len(body["result"]["rows"]) == 1
    return body["result"]["rows"][0][0]


def _mean_nps(rows: pd.Series) -> float:
    frame = _frame()
    return round(float(pd.to_numeric(frame["nps"], errors="coerce")[rows].mean()), 4)


@pytest.mark.parametrize(
    ("text", "excluded"),
    [
        ("average nps without Germany", ["Germany"]),
        ("nps moyen hors Canada", ["Canada"]),
        ("average nps for people outside Germany", ["Germany"]),
        ("average nps except Canada and Mexico", ["Canada", "Mexico"]),
    ],
)
def test_excluded_labels_are_left_out(client: TestClient, text: str, excluded: list[str]) -> None:
    country = _frame()["country"].str.strip()
    expected = _mean_nps(~country.isin(excluded))
    assert one_number(client, "survey", text) == pytest.approx(expected, abs=1e-4)
    assert expected != pytest.approx(_mean_nps(country.isin(excluded)), abs=0.05)


def test_women_in_germany(client: TestClient) -> None:
    frame = _frame()
    expected = int(((frame["gender"] == "female") & (frame["country"] == "Germany")).sum())
    assert expected == 35
    assert one_number(client, "survey", "how many women in Germany") == expected


def test_orders_are_counted_once(client: TestClient) -> None:
    frame = pd.read_csv(RETAIL_CSV, dtype=str, keep_default_na=False)
    expected = frame["order_id"].nunique()
    assert (expected, len(frame)) == (400, 663)
    assert one_number(client, "sales", "how many orders") == expected


def test_highest_ranks_the_averages(client: TestClient) -> None:
    body = ask_sample(client, "survey", "which country has the highest satisfaction")
    expected = sorted(_expected_mean_by_country().items(), key=lambda item: -item[1])
    assert body["result"]["rows"][0] == ["Germany", pytest.approx(3.7671)]
    assert [row[0] for row in body["result"]["rows"]] == [country for country, _ in expected]
    assert body["read_as"] == [{"code": "agg", "words": "", "value": "mean"}]


def test_growth_is_not_answered(client: TestClient) -> None:
    body = ask_sample(client, "survey", "average satisfaction growth by country")
    assert (body["status"], body["result"], body["unknown"]) == ("needs_builder", None, [])
    assert body["draft"]["compare"] == {"side": [], "base": []}  # growth from when to when?


def test_read_as_says_what_was_assumed(client: TestClient) -> None:
    body = ask_sample(client, "survey", "gasto for women over 40")
    assert body["status"] == "answered"
    assert {(note["code"], note["words"], note["value"]) for note in body["read_as"]} == {
        ("column", "gasto", "monthly_spend"),
        ("label", "women", "female"),
        ("age", "over 40", "age"),
        ("agg", "", "sum" if body["query"]["measure"]["agg"] == "sum" else "mean"),
    }


def test_read_as_with_the_builder(client: TestClient) -> None:
    body = ask_sample(client, "survey", "average gasto vs nps")
    assert body["status"] == "needs_builder"
    assert {"code": "column", "words": "gasto", "value": "monthly_spend"} in body["read_as"]


def test_read_as_is_empty_when_nothing_was_assumed(client: TestClient) -> None:
    assert ask_sample(client, "survey", "average satisfaction by country")["read_as"] == []
    query = {"measure": {"agg": "mean", "column": "satisfaction"}, "group_by": ["country"]}
    assert post(client, query=json.dumps(query)).json()["read_as"] == []


DOCS = Path(__file__).resolve().parents[2] / "docs" / "ASK.md"


def _documented_examples() -> list[tuple[str, str]]:
    section = DOCS.read_text("utf-8").split("\n## Examples\n")[1].split("\n## ")[0]
    rows = [line.strip("| ").split(" | ") for line in section.splitlines() if line.startswith("|")]
    return [(question.strip(), answer.strip()) for question, answer in rows[2:]]


def test_every_documented_example(client: TestClient) -> None:
    examples = _documented_examples()
    assert len(examples) >= 16
    for question, answer in examples:
        body = ask_sample(client, "survey", question)
        got = body["interpretation"] or "The builder opens"
        assert got == answer, question


WOMEN = {"column": "gender", "op": "eq", "value": "female"}


def test_percentage_from_a_question_and_from_a_query(client: TestClient) -> None:
    asked = post(client, text="percentage of women in Germany").json()
    assert asked["status"] == "answered", asked
    assert asked["interpretation"] == "Percentage of rows where gender is female, among rows where country is Germany"
    assert asked["query"]["share"] == {"part": [WOMEN]} == asked["draft"]["share"]
    assert asked["result"] == {
        "columns": ["part", "whole", "percentage"], "rows": [[35, 73, 47.9452]], "rows_used": 73, "rows_missing": 0,
        "compared": None,
    }  # fmt: skip
    built = post(client, query=json.dumps(asked["query"])).json()
    assert built["result"] == asked["result"] and built["draft"] == asked["draft"]


def test_explorer_filters_are_part_of_the_whole(client: TestClient) -> None:
    germany = json.dumps([{"column": "country", "op": "eq", "value": "Germany"}])
    body = post(client, text="percentage of women", filters=germany).json()
    assert body["result"]["rows"] == [[35, 73, 47.9452]]


def test_percentage_with_a_token(client: TestClient) -> None:
    token = post(client, text="how many respondents").json()["table_token"]
    form = {"table_token": (None, token), "text": (None, "subscription rate by country")}
    body = client.post(URL, files=form).json()
    assert body["result"]["rows"][0] == ["Mexico", 34, 54, 62.963]


def test_builder_starts_as_a_percentage(client: TestClient) -> None:
    body = post(client, text="percentage of subscribed women by country").json()
    assert body["status"] == "needs_builder" and body["result"] is None
    assert body["draft"]["share"] is not None and body["draft"]["group_by"] == ["country"]
    plain = post(client, text="how many respondents").json()
    assert plain["query"]["share"] is None and plain["result"]["rows_missing"] == 0


def test_percentage_of_negative_values(client: TestClient) -> None:
    content = b"team,profit\nred,5\nblue,-2\nred,7\nblue,4\n"
    form = {"file": ("teams.csv", content, "text/csv")}
    response = client.post(URL, files=form, data={"text": "percentage of profit by team"})
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "invalid_share"
    assert "profit" in response.json()["error"]["message"]


MEN = {"column": "gender", "op": "eq", "value": "male"}


def test_comparison_from_a_question_and_from_a_query(client: TestClient) -> None:
    asked = post(client, text="nps of women vs men").json()
    assert asked["status"] == "answered", asked
    assert asked["interpretation"] == "Average of nps: gender is female compared with gender is male"
    assert asked["query"]["compare"] == {"side": [WOMEN], "base": [MEN]} == asked["draft"]["compare"]
    assert asked["result"] == {
        "columns": ["value", "base", "percent", "difference"], "rows": [[6.3074, 6.2698, None, 0.0376]],
        "rows_used": 561, "rows_missing": 0, "compared": {"side_rows": 283, "base_rows": 278, "partial": []},
    }  # fmt: skip
    built = post(client, query=json.dumps(asked["query"])).json()
    assert built["result"] == asked["result"] and built["draft"] == asked["draft"]


def test_explorer_filters_apply_to_both_sides(client: TestClient) -> None:
    germany = json.dumps([{"column": "country", "op": "eq", "value": "Germany"}])
    filtered = post(client, text="nps of women vs men", filters=germany).json()
    asked = post(client, text="nps of women vs men in Germany").json()
    assert filtered["result"] == asked["result"] and filtered["result"]["compared"]["side_rows"] == 35


def test_an_explorer_filter_that_empties_a_side(client: TestClient) -> None:
    only_women = json.dumps([WOMEN])
    result = post(client, text="how many women vs men", filters=only_women).json()["result"]
    assert result["rows"] == [[283, 0, None, None]]
    assert (result["compared"]["side_rows"], result["compared"]["base_rows"]) == (283, 0)


def test_a_filter_does_not_make_a_period_partial(client: TestClient) -> None:
    # March has data until its last day in the file, but not in the filtered rows.
    content = b"day,team,units\n2026-02-01,red,5\n2026-02-28,red,2\n2026-03-02,red,7\n2026-03-31,blue,4\n"
    form = {"file": ("teams.csv", content, "text/csv")}
    red = json.dumps([{"column": "team", "op": "eq", "value": "red"}])
    body = client.post(URL, files=form, data={"text": "units in March 2026 vs February 2026", "filters": red}).json()
    assert body["result"]["rows"] == [[7, 7, 0, 0]] and body["result"]["compared"]["partial"] == []


def test_comparison_with_a_token(client: TestClient) -> None:
    token = post(client, text="how many respondents").json()["table_token"]
    form = {"table_token": (None, token), "text": (None, "how many women vs men")}
    body = client.post(URL, files=form).json()
    assert body["result"]["rows"] == [[283, 278, 1.7986, 5]]


def test_the_period_before_is_said(client: TestClient) -> None:
    body = ask_sample(client, "sales", "quantity growth in December 2025")
    assert body["result"]["rows"] == [[157, 148, 6.0811, 9]]
    assert {"code": "previous", "words": "2025-12", "value": "2025-11"} in body["read_as"]


def test_builder_starts_as_a_comparison(client: TestClient) -> None:
    body = post(client, text="Germany vs France").json()
    assert (body["status"], body["result"]) == ("needs_builder", None)
    assert [clause["value"] for side in ("side", "base") for clause in body["draft"]["compare"][side]] == [
        "Germany", "France",
    ]  # fmt: skip
    plain = post(client, text="how many respondents").json()
    assert plain["query"]["compare"] is None and plain["result"]["compared"] is None


def test_an_invalid_comparison(client: TestClient) -> None:
    query = {"measure": {"agg": "count"}, "compare": {"side": [WOMEN], "base": [WOMEN]}}
    response = post(client, query=json.dumps(query))
    assert (response.status_code, response.json()["error"]["code"]) == (422, "invalid_query")
