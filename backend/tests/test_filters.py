import json

import pandas as pd
import pytest

from app.core.errors import AppError
from app.services.calculated import extend_table, parse_calculated
from app.services.filters import FilterClause, apply_filters, parse_filters
from app.services.typing_rules import type_table


def _typed():
    return type_table(
        pd.DataFrame(
            {
                "region": ["north", "south", "east", "north", None],
                "spend": ["10", "20,5", "30", "40", "50"],
                "day": ["2026-01-01", "2026-01-15", "2026-02-01", "2026-03-01", "2026-03-20"],
                "moment": [
                    "2026-01-01T08:00:00",
                    "2026-01-15T09:00:00",
                    "2026-02-01T23:59:00",
                    "2026-03-01T10:00:00",
                    "2026-03-20T10:00:00",
                ],
                "member": ["yes", "no", "yes", "no", "yes"],
            },
            dtype=object,
        )
    )


def _rows(*clauses: dict) -> int:
    parsed = [FilterClause.model_validate(c) for c in clauses]
    return len(apply_filters(_typed(), parsed).frame)


def test_eq_and_in_on_dimension():
    assert _rows({"column": "region", "op": "eq", "value": "north"}) == 2
    assert _rows({"column": "region", "op": "ne", "value": "north"}) == 2  # missing never matches
    assert _rows({"column": "region", "op": "in", "value": ["north", "east"]}) == 3


def test_boolean_dimension_uses_labels():
    assert _rows({"column": "member", "op": "eq", "value": "true"}) == 3


def test_ranges_on_measure():
    assert _rows({"column": "spend", "op": "gte", "value": 20.5}) == 4
    assert _rows({"column": "spend", "op": "lt", "value": "30"}) == 2
    assert _rows({"column": "spend", "op": "between", "value": [20, 40]}) == 3


def test_ranges_on_dates():
    assert _rows({"column": "day", "op": "gte", "value": "2026-02-01"}) == 3
    assert _rows({"column": "day", "op": "between", "value": ["2026-01-10", "2026-02-01"]}) == 2


def test_datetime_lte_includes_the_whole_day():
    assert _rows({"column": "moment", "op": "lte", "value": "2026-02-01"}) == 3


def test_combined_clauses_and_empty_result():
    assert _rows({"column": "region", "op": "eq", "value": "north"}, {"column": "spend", "op": "gt", "value": 10}) == 1
    assert _rows({"column": "spend", "op": "gt", "value": 1000}) == 0


@pytest.mark.parametrize(
    "clause",
    [
        {"column": "nope", "op": "eq", "value": "x"},
        {"column": "day", "op": "gte", "value": "31/12/2026"},
        {"column": "spend", "op": "between", "value": [1]},
        {"column": "spend", "op": "between", "value": [1, 2, 3]},
        {"column": "region", "op": "gt", "value": "a"},
        {"column": "spend", "op": "gt", "value": "abc"},
        {"column": "spend", "op": "in", "value": []},
        {"column": "spend", "op": "eq", "value": [1, 2]},
    ],
)
def test_invalid_clauses(clause):
    with pytest.raises(AppError) as err:
        _rows(clause)
    assert err.value.status == 422
    assert err.value.code == "invalid_filter"


def test_parse_filters():
    assert parse_filters(None) == []
    assert parse_filters("") == []
    clauses = parse_filters(json.dumps([{"column": "a", "op": "eq", "value": "x"}]))
    assert clauses[0].column == "a"


@pytest.mark.parametrize(
    "value",
    [
        "{bad",
        json.dumps({"column": "a"}),
        json.dumps([{"column": "a", "op": "like", "value": "x"}]),
        json.dumps([{"column": "a", "op": "eq", "value": "x"}] * 21),
    ],
)
def test_parse_filters_rejects(value):
    with pytest.raises(AppError) as err:
        parse_filters(value)
    assert err.value.code == "invalid_filter"


def test_filter_on_calculated_columns():
    columns = parse_calculated(json.dumps([
        {"type": "formula", "name": "double", "formula": "spend*2"},
        {"type": "date_part", "name": "month", "column": "day", "part": "month", "locale": "en"},
    ]))
    table = extend_table(_typed(), columns)
    january = apply_filters(table, [FilterClause(column="month", op="eq", value="January")])
    assert january.frame["double"].tolist() == [20.0, 41.0]
    assert january.calculated == ("double", "month")
    large = apply_filters(table, [FilterClause(column="double", op="gte", value=80)])
    assert large.frame["month"].tolist() == ["March", "March"]


@pytest.mark.parametrize(
    ("op", "value", "rows"),
    [
        ("eq", "2026-01", 2),
        ("ne", "2026-01", 3),
        ("in", ["2026-01", "2026-03-20"], 3),
        ("gt", "2026-01", 3),
        ("gte", "2026-02", 3),
        ("lt", "2026-02", 2),
        ("lte", "2026-02", 3),
        ("between", ["2026-01", "2026-02"], 3),
        ("between", ["2026-02", "2026-01"], 3),
        ("eq", "2026", 5),
        ("eq", 2026, 5),
        ("gt", "2026", 0),
        ("lt", "2027", 5),
    ],
)
@pytest.mark.parametrize("column", ["day", "moment"])
def test_a_year_or_a_month_stands_for_all_its_days(column, op, value, rows):
    assert _rows({"column": column, "op": op, "value": value}) == rows


@pytest.mark.parametrize("value", ["2026-13", "20", "0000", "2026.5", 2026.5, "2026-1", "March"])
def test_a_date_filter_refuses_what_is_not_a_date(value):
    with pytest.raises(AppError) as error:
        _rows({"column": "day", "op": "eq", "value": value})
    assert error.value.code == "invalid_filter"
