"""Percentages in Ask queries (M24): each figure is also computed here with csv and plain Python."""

import csv
from collections import Counter, defaultdict

import pytest
from pydantic import ValidationError

from app.core.errors import AppError
from app.schemas.ask import AskQuery, QueryDraft
from app.services.ask_query import describe_query, execute_query
from app.services.dashboard_pack import build_pack
from tests.pack_helpers import RETAIL, SURVEY, load, typed, typed_sample

WOMEN = {"column": "gender", "op": "eq", "value": "female"}
GERMANY = {"column": "country", "op": "eq", "value": "Germany"}
APP = {"column": "channel", "op": "eq", "value": "app"}
SUBSCRIBED = {"column": "subscribed", "op": "eq", "value": "true"}
ELECTRONICS = {"column": "category", "op": "eq", "value": "Electronics"}


def rows_of(path) -> list[dict]:
    with open(path, encoding="utf-8-sig", newline="") as file:
        return list(csv.DictReader(file))


@pytest.fixture(scope="module")
def survey():
    return typed_sample(SURVEY)


@pytest.fixture(scope="module")
def retail():
    return typed_sample(RETAIL)


def share(*part, agg="count", column=None, by=(), **rest) -> AskQuery:
    return AskQuery.model_validate(
        {"measure": {"agg": agg, "column": column}, "group_by": list(by), "share": {"part": list(part)}, **rest}
    )


def pct(part, whole):
    return round(100 * part / whole, 4)  # as every figure of Ask


def test_part_of_the_rows(survey):
    result, hint = execute_query(survey, share(APP))
    people = rows_of(SURVEY)
    users = sum(row["channel"] == "app" for row in people)
    assert result.columns == ["part", "whole", "percentage"]
    assert result.rows == [[users, len(people), pct(users, len(people))]] == [[218, 600, pct(218, 600)]]
    assert (result.rows_used, result.rows_missing, hint) == (600, 0, "number")


def test_part_among_filtered_rows(survey):
    people = rows_of(SURVEY)
    germans = [row for row in people if row["country"] == "Germany"]
    women = [row for row in people if row["gender"] == "female"]
    both = sum(row["gender"] == "female" for row in germans)
    result, _ = execute_query(survey, share(WOMEN, filters=[GERMANY]))
    assert result.rows == [[both, len(germans), pct(both, len(germans))]]
    assert result.rows_used == len(germans) == 73
    result, _ = execute_query(survey, share(GERMANY, filters=[WOMEN]))
    assert result.rows == [[both, len(women), pct(both, len(women))]] == [[35, 283, pct(35, 283)]]


def test_part_by_group(survey):
    result, hint = execute_query(survey, share(SUBSCRIBED, by=["country"]))
    whole, part = Counter(), Counter()
    for row in rows_of(SURVEY):
        whole[row["country"]] += 1
        part[row["country"]] += row["subscribed"] == "yes"
    expected = sorted(whole, key=lambda name: -part[name] / whole[name])
    assert hint == "bar"
    assert result.columns == ["country", "part", "whole", "percentage"]
    assert result.rows == [[name, part[name], whole[name], pct(part[name], whole[name])] for name in expected]
    assert result.rows[0][:3] == ["Mexico", 34, 54]
    assert result.rows[-1][:3] == ["Canada", 20, 41]
    result, _ = execute_query(survey, share(SUBSCRIBED, by=["country"], sort="asc", limit=2))
    assert [row[0] for row in result.rows] == ["Canada", "France"]


def test_a_group_with_no_part_is_zero():
    table = typed({"g": ["a", "a", "b", "b"], "x": ["yes", "no", "no", "no"]})
    result, _ = execute_query(table, share({"column": "x", "op": "eq", "value": "true"}, by=["g"]))
    assert result.rows == [["a", 1, 2, 50.0], ["b", 0, 2, 0.0]]


def test_part_by_two_groups(survey):
    result, hint = execute_query(survey, share(WOMEN, by=["country", "channel"], limit=50))
    people = rows_of(SURVEY)
    whole = Counter((row["country"], row["channel"]) for row in people)
    part = Counter((row["country"], row["channel"]) for row in people if row["gender"] == "female")
    assert hint == "table"
    assert {(a, b): (p, w) for a, b, p, w, _ in result.rows} == {key: (part[key], n) for key, n in whole.items()}


def test_part_per_month(survey):
    result, hint = execute_query(survey, share(WOMEN, by=["submitted_at"], time_grain="month"))
    people = rows_of(SURVEY)
    whole = Counter(row["submitted_at"][:7] for row in people)
    part = Counter(row["submitted_at"][:7] for row in people if row["gender"] == "female")
    assert hint == "line"
    assert result.rows == [[m, part[m], whole[m], pct(part[m], whole[m])] for m in sorted(whole)]


def test_split_of_the_rows(survey):
    result, _ = execute_query(survey, share(by=["country"]))
    assert [row[1] for row in result.rows] == [178, 132, 122, 73, 54, 41]
    assert {row[2] for row in result.rows} == {600}
    assert sum(row[3] for row in result.rows) == pytest.approx(100)
    result, _ = execute_query(survey, share(by=["country"], limit=2))
    assert result.rows == [["France", 178, 600, pct(178, 600)], ["Spain", 132, 600, pct(132, 600)]]


def test_split_of_a_sum(retail):
    result, _ = execute_query(retail, share(agg="sum", column="quantity", by=["category"]))
    units = Counter()
    for row in rows_of(RETAIL):
        units[row["category"]] += int(row["quantity"])
    total = sum(units.values())
    assert result.rows == [[name, n, total, pct(n, total)] for name, n in units.most_common()]
    assert result.rows[0][:3] == ["Sports", 436, 1629]


def test_part_of_distinct_orders(retail):
    orders = defaultdict(set)
    for row in rows_of(RETAIL):
        orders["all"].add(row["order_id"])
        orders[row["category"]].add(row["order_id"])
    result, _ = execute_query(retail, share(ELECTRONICS, agg="distinct", column="order_id"))
    assert result.rows[0][:2] == [len(orders["Electronics"]), len(orders["all"])] == [159, 400]


def test_missing_cells_are_in_neither_number(survey):
    over = {"column": "monthly_spend", "op": "gt", "value": 30}
    result, _ = execute_query(survey, share(over))
    spends = [float(row["monthly_spend"]) for row in rows_of(SURVEY) if row["monthly_spend"].strip()]
    assert result.rows[0][:2] == [sum(value > 30 for value in spends), len(spends)]
    assert (result.rows_used, result.rows_missing) == (562, 38)

    table = typed({"g": ["a", "a", "b", "b", None, None], "x": ["yes", None, "no", "yes", "yes", None]})
    result, _ = execute_query(table, share(by=["g"]))
    assert sorted(row[:3] for row in result.rows) == [["a", 2, 4], ["b", 2, 4]]
    assert (result.rows_used, result.rows_missing) == (4, 2)
    result, _ = execute_query(table, share({"column": "x", "op": "eq", "value": "true"}, by=["g"]))
    assert sorted(row[:3] for row in result.rows) == [["a", 1, 1], ["b", 1, 2]]
    assert (result.rows_used, result.rows_missing) == (3, 3)


def test_empty_whole(survey):
    nobody = [GERMANY, {"column": "age", "op": "gt", "value": 500}]
    result, _ = execute_query(survey, share(WOMEN, filters=nobody))
    assert result.rows == [[0, 0, None]]
    for query in (
        share(WOMEN, by=["channel"], filters=nobody),
        share(by=["channel"], filters=nobody),
        share(by=["submitted_at"], time_grain="month", filters=nobody),
    ):
        assert execute_query(survey, query)[0].rows == []

    table = typed({"d": ["2025-01-03", "2025-03-04"], "g": ["a", "b"]})
    a = {"column": "g", "op": "eq", "value": "a"}
    result, _ = execute_query(table, share(a, by=["d"], time_grain="month"))
    assert result.rows == [["2025-01", 1, 1, 100.0], ["2025-02", 0, 0, None], ["2025-03", 0, 1, 0.0]]
    table = typed({"g": ["a", "b", "c"], "units": ["0", "0", "5"]})
    zeros = [{"column": "g", "op": "ne", "value": "c"}]
    result, _ = execute_query(table, share(agg="sum", column="units", by=["g"], filters=zeros))
    assert [row[1:] for row in result.rows] == [[0.0, 0.0, None]] * 2


def test_negative_sum_is_refused():
    table = typed({"g": ["a", "b", "c"], "profit": ["5.5", "7", "-2"]})
    with pytest.raises(AppError) as error:
        execute_query(table, share(agg="sum", column="profit", by=["g"]))
    assert (error.value.status, error.value.code) == (422, "invalid_share")
    assert "profit" in error.value.message
    kept = [{"column": "g", "op": "ne", "value": "c"}]
    result, _ = execute_query(table, share(agg="sum", column="profit", by=["g"], filters=kept))
    assert [row[:3] for row in result.rows] == [["b", 7.0, 12.5], ["a", 5.5, 12.5]]


@pytest.mark.parametrize(
    "query",
    [
        share(WOMEN, agg="mean", column="nps"),
        share(),
        share(by=["country", "channel"]),
        share(agg="distinct", column="respondent_id", by=["country"]),
        share(WOMEN, by=["gender"]),
        share({"column": "ghost", "op": "eq", "value": "x"}),
    ],
)
def test_share_rules(survey, query):
    with pytest.raises(AppError) as error:
        execute_query(survey, query)
    assert error.value.code == "invalid_query"


def test_share_shape():
    with pytest.raises(ValidationError):
        share(*[WOMEN] * 6)
    with pytest.raises(ValidationError):
        AskQuery.model_validate({"measure": {"agg": "count"}, "share": {"part": [], "whole": []}})
    query = share(WOMEN, filters=[GERMANY])
    assert QueryDraft.from_query(query).to_query() == query
    assert AskQuery.model_validate({"measure": {"agg": "count"}}).share is None


@pytest.mark.parametrize(
    ("query", "sentence"),
    [
        (share(WOMEN, filters=[GERMANY]), "Percentage of rows where gender is female, among rows where country is Germany"),
        (
            share(agg="sum", column="quantity", by=["category"]),
            "Percentage of the sum of quantity, by category, top 10",
        ),
        (share(WOMEN, by=["country"]), "Percentage of rows where gender is female, by country, top 10"),
        (
            share(WOMEN, by=["submitted_at"], time_grain="month"),
            "Percentage of rows where gender is female, per month of submitted_at",
        ),
        (share(WOMEN, by=["year"], time_grain="year"), "Percentage of rows where gender is female, per year"),
        (
            share(by=["channel"], filters=[GERMANY], sort="asc", limit=3),
            "Percentage of rows, by channel, among rows where country is Germany, bottom 3",
        ),
        (
            share(ELECTRONICS, agg="distinct", column="order_id"),
            "Percentage of distinct values of order_id where category is Electronics",
        ),
    ],
)
def test_sentences(query, sentence):
    assert describe_query(query) == sentence


@pytest.mark.parametrize("path", [SURVEY, RETAIL])
def test_split_equals_the_dashboard(path):
    table = typed_sample(path)
    pack = build_pack(load(path), path.name, path.read_bytes(), None, None)
    checked = 0
    for position, dimension in enumerate(pack.cube.dimensions):
        if dimension.kind != "category" or dimension.has_other or table.frame[dimension.column].isna().any():
            continue
        counts = Counter()
        for cell in pack.cube.cells:
            counts[dimension.values[cell.k[position]]] += cell.rows
        result, _ = execute_query(table, share(by=[dimension.column], limit=50))
        assert {name: (part, whole) for name, part, whole, _ in result.rows} == {
            name: (rows, len(table.frame)) for name, rows in counts.items()
        }
        checked += 1
    assert checked
