import statistics

import pandas as pd
import pytest
from pydantic import ValidationError

from app.core.errors import AppError
from app.schemas.ask import AskQuery
from app.services.ask_query import describe_query, execute_query, validate_query
from app.services.typing_rules import type_table

ROWS = 60
COUNTRIES = ["Colombia", "Germany", "Canada"]
CHANNELS = ["app", "web"]


def _data() -> dict[str, list]:
    country = [COUNTRIES[i % 3] for i in range(ROWS)]
    channel = [CHANNELS[(i // 3) % 2] for i in range(ROWS)]
    satisfaction = [str(1 + (i * 7) % 5) for i in range(ROWS)]
    spend = [None if i == 4 else f"{10 + i * 1.5:.1f}" for i in range(ROWS)]
    # January and March only: February is a gap.
    submitted = [f"2026-01-{1 + i % 28:02d}" if i < 30 else f"2026-03-{1 + i % 28:02d}" for i in range(ROWS)]
    comment = [f"comment {i % 7}" for i in range(ROWS)]
    return {
        "country": country,
        "channel": channel,
        "satisfaction": satisfaction,
        "spend": spend,
        "submitted_at": submitted,
        "comment": comment,
    }


@pytest.fixture
def typed():
    table = type_table(pd.DataFrame(_data(), dtype=object), {"comment": "text"})
    assert table.typing["country"].kind == "category"
    assert table.typing["satisfaction"].kind == "integer"
    assert table.typing["spend"].kind == "number"
    assert table.typing["submitted_at"].kind == "date"
    return table


def _q(**data) -> AskQuery:
    return AskQuery.model_validate(data)


def test_count_all(typed):
    result, hint = execute_query(typed, _q(measure={"agg": "count"}))
    assert result.columns == ["count"]
    assert result.rows == [[ROWS]]
    assert result.rows_used == ROWS
    assert hint == "number"


def test_mean_by_group_sorted_desc_default(typed):
    result, hint = execute_query(typed, _q(measure={"agg": "mean", "column": "satisfaction"}, group_by=["country"]))
    data = _data()
    expected = {
        c: round(statistics.mean(int(s) for k, s in zip(data["country"], data["satisfaction"]) if k == c), 4)
        for c in COUNTRIES
    }
    assert {row[0]: row[1] for row in result.rows} == expected
    values = [row[1] for row in result.rows]
    assert values == sorted(values, reverse=True)
    assert result.columns == ["country", "mean of satisfaction"]
    assert hint == "bar"


def test_limit_and_sort_asc(typed):
    query = _q(measure={"agg": "mean", "column": "satisfaction"}, group_by=["country"], sort="asc", limit=2)
    result, _ = execute_query(typed, query)
    values = [row[1] for row in result.rows]
    assert len(values) == 2
    assert values == sorted(values)


def test_distinct_any_kind(typed):
    result, _ = execute_query(typed, _q(measure={"agg": "distinct", "column": "comment"}))
    assert result.rows == [[7]]


def test_sum_skips_missing(typed):
    result, _ = execute_query(typed, _q(measure={"agg": "sum", "column": "spend"}))
    expected = sum(float(v) for v in _data()["spend"] if v is not None)
    assert result.rows[0][0] == pytest.approx(round(expected, 4))
    assert result.rows_used == ROWS


def test_time_grain_month_keeps_gaps(typed):
    result, hint = execute_query(
        typed, _q(measure={"agg": "count"}, group_by=["submitted_at"], time_grain="month")
    )
    assert hint == "line"
    assert result.rows == [["2026-01", 30], ["2026-02", 0], ["2026-03", 30]]
    mean, _ = execute_query(
        typed,
        _q(measure={"agg": "mean", "column": "satisfaction"}, group_by=["submitted_at"], time_grain="month"),
    )
    assert [row[0] for row in mean.rows] == ["2026-01", "2026-02", "2026-03"]
    assert mean.rows[1][1] is None


def test_two_groups_is_table(typed):
    query = _q(measure={"agg": "mean", "column": "satisfaction"}, group_by=["country", "channel"])
    result, hint = execute_query(typed, query)
    assert hint == "table"
    assert result.columns == ["country", "channel", "mean of satisfaction"]
    assert len(result.rows) == 6


def test_filters_applied(typed):
    query = _q(measure={"agg": "count"}, filters=[{"column": "country", "op": "eq", "value": "Colombia"}])
    result, _ = execute_query(typed, query)
    assert result.rows_used == 20
    assert result.rows == [[20]]


def test_empty_after_filters(typed):
    query = _q(
        measure={"agg": "mean", "column": "satisfaction"},
        group_by=["country"],
        filters=[{"column": "country", "op": "eq", "value": "Narnia"}],
    )
    result, _ = execute_query(typed, query)
    assert result.rows == []
    assert result.rows_used == 0


def test_missing_group_values_excluded():
    data = {"g": ["a", "b", None, "a"] * 10, "v": ["1", "2", "3", "4"] * 10}
    table = type_table(pd.DataFrame(data, dtype=object))
    result, _ = execute_query(table, _q(measure={"agg": "count"}, group_by=["g"]))
    assert sorted(row[0] for row in result.rows) == ["a", "b"]
    assert sum(row[1] for row in result.rows) == 30


@pytest.mark.parametrize(
    "data",
    [
        {"measure": {"agg": "count"}, "group_by": ["nope"]},  # unknown column
        {"measure": {"agg": "sum", "column": "comment"}},  # sum over text
        {"measure": {"agg": "count"}, "group_by": ["country"], "time_grain": "month"},  # grain without date
        {"measure": {"agg": "count"}, "group_by": ["spend"]},  # grouping by a measure
        {"measure": {"agg": "count"}, "group_by": ["submitted_at"]},  # date group without grain
        {"measure": {"agg": "mean"}},  # column missing for non-count
        {"measure": {"agg": "count"}, "group_by": ["country", "country"]},  # duplicate group
    ],
    ids=["unknown_column", "sum_over_text", "grain_without_date_group", "grouping_by_measure",
         "date_without_grain", "column_missing_for_non_count", "duplicate_group"],
)
def test_rejects_invalid(typed, data):
    with pytest.raises(AppError) as error:
        validate_query(typed, _q(**data))
    assert error.value.code == "invalid_query"
    assert error.value.status == 422


def test_execute_validates_first(typed):
    with pytest.raises(AppError) as error:
        execute_query(typed, _q(measure={"agg": "sum", "column": "comment"}))
    assert error.value.code == "invalid_query"


def test_describe_query():
    assert (
        describe_query(_q(measure={"agg": "mean", "column": "satisfaction"}, group_by=["country"], sort="desc", limit=5))
        == "Average of satisfaction by country, top 5"
    )
    # Grouped without a limit: the default limit that execute_query applies.
    assert describe_query(_q(measure={"agg": "count"}, group_by=["country"])) == "Number of rows by country, top 10"
    assert (
        describe_query(_q(measure={"agg": "count"}, filters=[{"column": "country", "op": "eq", "value": "Colombia"}]))
        == "Number of rows where country is Colombia"
    )
    assert (
        describe_query(_q(measure={"agg": "sum", "column": "spend"}, group_by=["submitted_at"], time_grain="month"))
        == "Sum of spend per month of submitted_at"
    )
    assert (
        describe_query(
            _q(
                measure={"agg": "max", "column": "spend"},
                group_by=["country", "channel"],
                filters=[
                    {"column": "satisfaction", "op": "gt", "value": 3},
                    {"column": "submitted_at", "op": "between", "value": ["2026-01-01", "2026-03-31"]},
                    {"column": "channel", "op": "in", "value": ["app", "web"]},
                    {"column": "country", "op": "ne", "value": "Canada"},
                ],
                sort="asc",
                limit=3,
            )
        )
        == "Maximum of spend by country and channel where satisfaction > 3 and submitted_at between 2026-01-01 "
        "and 2026-03-31 and channel is one of app, web and country is not Canada, bottom 3"
    )


def test_pydantic_rejects_extra_and_bad_limit():
    with pytest.raises(ValidationError):
        AskQuery.model_validate({"measure": {"agg": "count"}, "limit": 51})
    with pytest.raises(ValidationError):
        AskQuery.model_validate({"measure": {"agg": "count"}, "extra": 1})
    with pytest.raises(ValidationError):
        AskQuery.model_validate({"measure": {"agg": "count"}, "group_by": ["a", "b", "c"]})
