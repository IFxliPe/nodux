"""Year and month columns are time, never shown finer than they are (M22)."""

import pandas as pd
import pytest

from app.core.errors import AppError
from app.schemas.ask import AskQuery
from app.services.ask_parser import ask_columns, parse_question
from app.services.ask_query import execute_query, settle_grain
from app.services.calculated import extend_table, parse_calculated
from app.services.dashboard_cube import build_cube
from app.services.dashboard_candidates import select_keys
from app.services.explore import period_axis, time_key, time_series
from app.services.profiling import profile_columns
from app.services.typing_rules import infer_column, type_table
from tests.pack_helpers import typed

YEARS = list(range(1952, 2008, 5))
TOWNS = [f"Town {i}" for i in range(20)]
PANEL = {
    "country": [town for town in TOWNS for _ in YEARS],
    "year": [str(year) for _ in TOWNS for year in YEARS],
    "lifeExp": [f"{40 + i + (year - 1952) / 10:.1f}" for i, _ in enumerate(TOWNS) for year in YEARS],
}


def _infer(values, name):
    return infer_column(name, pd.Series(list(values), dtype=object))


def _query(**data) -> AskQuery:
    return AskQuery.model_validate(data)


# ---------------------------------------------------------------- typing


@pytest.mark.parametrize("name", ["year", "release_year", "ReleaseYear", "Année", "Año", "Year"])
@pytest.mark.parametrize("suffix", ["", ".0"])
def test_year_columns(name, suffix):
    typing = _infer([f"{y}{suffix}" for y in range(1952, 2008)] * 2, name)
    assert (typing.kind, typing.finest, typing.unparsed) == ("date", "year", 0)


def test_unique_years_are_time_too():
    assert _infer([str(y) for y in range(1950, 2020)], "year").kind == "date"


@pytest.mark.parametrize(
    ("name", "values"),
    [
        ("birth_year", [str(1950 + i % 50) for i in range(100)]),
        ("Année de naissance", [str(1950 + i % 50) for i in range(100)]),
        ("model_year", [str(70 + i % 12) for i in range(100)]),
        ("years_experience", [str(i % 30) for i in range(100)]),
        ("year", [str(1950 + i % 50) for i in range(99)] + ["5000"]),
        ("amount", [str(1950 + i % 50) for i in range(100)]),
    ],
)
def test_not_year_columns(name, values):
    assert _infer(values, name).kind == "integer"


def test_missing_years():
    table = typed({"year": ["2001", "n.c.", "2003", None] * 10 + ["2002"] * 20, "x": ["a", "b"] * 30})
    assert (table.typing["year"].kind, table.typing["year"].unparsed) == ("date", 10)
    assert table.frame["year"].isna().sum() == 20


@pytest.mark.parametrize(
    ("form", "first"),
    [("{y}-{m:02}", "2024-01"), ("{m:02}/{y}", "01/2024"), ("{m}/{y}", "1/2024"), ("{name} {y}", "janvier 2024")],
)
def test_month_columns(form, first):
    names = ["janvier", "févr.", "mars", "Apr", "mayo", "juin"]
    values = [form.format(y=2024, m=i % 6 + 1, name=names[i % 6]) for i in range(60)]
    assert values[0] == first
    table = typed({"when": values, "x": ["a", "b"] * 30})
    typing = table.typing["when"]
    assert (typing.kind, typing.finest, typing.unparsed) == ("date", "month", 0)
    assert [str(d)[:10] for d in table.frame["when"].iloc[:6]] == [f"2024-{m:02}-01" for m in range(1, 7)]


@pytest.mark.parametrize(
    "values", [["2024-13", "2024-14"], ["1/2", "3/4"], ["1200-10", "1300-11"], ["2024-T1", "2024-T2"], ["lot 2024", "cat 2023"]]
)
def test_not_month_columns(values):
    assert _infer(values * 30, "x").kind == "category"


def test_year_override():
    table = typed(PANEL, {"year": "integer"})
    assert table.typing["year"].kind == "integer"
    assert table.frame["year"].mean() == sum(YEARS) / len(YEARS)
    added = extend_table(table, parse_calculated('[{"type":"formula","name":"age","formula":"2024 - year"}]'))
    assert added.frame["age"].iloc[0] == 72


def test_override_to_date_reads_years_and_months():
    table = typed({"birth_year": ["1950", "1961"] * 10, "m": ["2024-03", "2024-04"] * 10}, {"birth_year": "date", "m": "date"})
    assert (table.typing["birth_year"].finest, table.typing["birth_year"].unparsed) == ("year", 0)
    assert table.typing["m"].finest == "month"


def test_full_dates_stay_daily():
    assert _infer(["2024-01-02", "2024-02-03"] * 10, "year").finest == "day"


# ---------------------------------------------------------------- services


def test_time_key_never_finer_than_the_column():
    assert time_key(typed(PANEL)) == ("year", "year")
    assert time_key(typed({"year": ["2023", "2024"] * 30, "x": ["1.5", "2"] * 30})) == ("year", "year")
    assert time_key(typed({"m": ["2024-03", "2024-04"] * 30, "x": ["1.5", "2"] * 30})) == ("m", "month")


def test_time_key_prefers_a_full_date():
    days = [f"2024-01-{i % 28 + 1:02}" for i in range(60)]
    assert time_key(typed({"year": ["2023", "2024"] * 30, "day": days})) == ("day", "day")


def _axis(years, grain="year"):
    present = pd.Series(pd.PeriodIndex([str(y) for y in years], freq="Y"))
    return [str(p) for p in period_axis(present, grain)]


def test_period_axis():
    assert _axis([1952, 1957, 1967]) == ["1952", "1957", "1962", "1967"]
    assert _axis([1952, 1957, 1960]) == [str(y) for y in range(1952, 1961)]
    assert _axis([1952, 1957]) == [str(y) for y in range(1952, 1958)]  # two years say nothing about a step
    months = pd.Series(pd.PeriodIndex(["2024-01", "2024-03", "2024-05"], freq="M"))
    assert len(period_axis(months, "month")) == 5


def test_cube_and_series_list_the_years_of_the_file():
    table = typed(PANEL)
    cube = build_cube(table, select_keys(table))
    time = next(d for d in cube.dimensions if d.kind == "time")
    assert time.values == [str(y) for y in YEARS]
    assert sum(cell.rows for cell in cube.cells) == len(TOWNS) * len(YEARS)
    series = time_series(table)
    assert [p.period for p in series.periods] == time.values
    assert all(p.count == len(TOWNS) for p in series.periods)


def test_profile_writes_years_and_months():
    table = typed({**PANEL, "m": ["2024-03", "2024-04", "2024-04"] * 80})
    profiles = {p.name: p for p in profile_columns(table)}
    assert (profiles["year"].temporal.min, profiles["year"].temporal.max) == ("1952", "2007")
    assert profiles["year"].top_values[0].value == "1952"
    assert profiles["m"].top_values[0].value == "2024-04"


# ---------------------------------------------------------------- Ask


def test_ask_by_year():
    table = typed(PANEL)
    parsed = parse_question("average lifeExp by year", ask_columns(table))
    assert parsed.query is not None and parsed.query.time_grain == "year"
    result, hint = execute_query(table, parsed.query)
    frame = pd.DataFrame(PANEL)
    plain = frame["lifeExp"].astype(float).groupby(frame["year"]).mean()
    assert hint == "line"
    assert [row[0] for row in result.rows] == list(plain.index)
    assert [row[1] for row in result.rows] == pytest.approx(list(plain))


def test_ask_grain_is_raised_to_the_column():
    table = typed(PANEL)
    asked = _query(measure={"agg": "count"}, group_by=["year"], time_grain="month")
    assert settle_grain({"year": "year"}, asked).time_grain == "year"
    result, _ = execute_query(table, asked)
    assert len(result.rows) == len(YEARS)
    missing = _query(measure={"agg": "count"}, group_by=["year"])
    assert len(execute_query(table, missing)[0].rows) == len(YEARS)


def test_ask_keeps_the_grain_of_full_dates():
    asked = _query(measure={"agg": "count"}, group_by=["d"], time_grain="month")
    assert settle_grain({"d": "day"}, asked) == asked
    bare = _query(measure={"agg": "count"}, group_by=["d"])
    assert settle_grain({"d": "day"}, bare) == bare
    unknown = _query(measure={"agg": "count"}, group_by=["ghost"], time_grain="month")
    assert settle_grain({"d": "day"}, unknown) == unknown


def test_ask_by_month_takes_a_column_with_months():
    days = [f"2024-{i % 3 + 1:02}-10" for i in range(60)]
    table = typed({"year": ["2023", "2024"] * 30, "day": days, "x": ["1.5", "2"] * 30})
    by_month = parse_question("average x by month", ask_columns(table)).query
    assert (by_month.group_by, by_month.time_grain) == (["day"], "month")
    only_years = parse_question("average lifeExp by month", ask_columns(typed(PANEL))).query
    assert (only_years.group_by, only_years.time_grain) == (["year"], "year")


# ---------------------------------------------------------------- calculated


def _part(table, column, part):
    return extend_table(table, parse_calculated(
        f'[{{"type":"date_part","name":"p","column":"{column}","part":"{part}","locale":"en"}}]'
    )).frame["p"]


def test_parts_of_a_year_column():
    table = typed(PANEL)
    assert _part(table, "year", "year").iloc[0] == "1952"
    for part in ("quarter", "month", "weekday"):
        with pytest.raises(AppError) as err:
            _part(table, "year", part)
        assert err.value.code == "invalid_calculated"
        assert any(d.message == "too_coarse" for d in err.value.details)


def test_parts_of_a_month_column():
    table = typed({"m": ["2024-03", "2024-04"] * 30, "x": ["a", "b"] * 30})
    assert _part(table, "m", "month").iloc[0] == "March"
    assert _part(table, "m", "quarter").iloc[0] == "Q1"
    with pytest.raises(AppError):
        _part(table, "m", "weekday")


@pytest.mark.parametrize(
    ("question", "op", "value"),
    [
        ("average lifeExp by country where year > 1990", "gt", "1990"),
        ("average lifeExp by country where year between 1960 and 1980", "between", ["1960", "1980"]),
        ("promedio de lifeExp por country donde year >= 1990", "gte", "1990"),
    ],
)
def test_ask_filters_on_a_year(question, op, value):
    parsed = parse_question(question, ask_columns(typed(PANEL)))
    assert parsed.query is not None
    assert [(f.column, f.op, f.value) for f in parsed.query.filters] == [("year", op, value)]


def test_a_number_after_a_measure_is_not_a_year():
    parsed = parse_question("average lifeExp by year where lifeExp > 1990", ask_columns(typed(PANEL)))
    assert parsed.query is not None
    assert [(f.column, f.value) for f in parsed.query.filters] == [("lifeExp", 1990.0)]
