"""Comparisons in Ask queries (M25): each figure is also computed here with csv and plain Python."""

from collections import defaultdict
from statistics import mean

import pytest
from pydantic import ValidationError

from app.core.errors import AppError
from app.schemas.ask import AskQuery, QueryDraft
from app.schemas.explore import FilterClause
from app.services.ask_query import describe_query, execute_query
from app.services.filters import apply_filters
from tests.pack_helpers import RETAIL, SURVEY, typed, typed_sample
from tests.test_ask_share import rows_of

COLUMNS = ["value", "base", "percent", "difference"]


@pytest.fixture(scope="module")
def survey():
    return typed_sample(SURVEY)


@pytest.fixture(scope="module")
def retail():
    return typed_sample(RETAIL)


def eq(column: str, value) -> dict:
    return {"column": column, "op": "eq", "value": value}


def compare(side, base, agg="count", column=None, by=(), **rest) -> AskQuery:
    sides = {name: clause if isinstance(clause, list) else [clause] for name, clause in (("side", side), ("base", base))}
    return AskQuery.model_validate(
        {"measure": {"agg": agg, "column": column}, "group_by": list(by), "compare": sides, **rest}
    )


DECEMBER, NOVEMBER = eq("order_date", "2025-12"), eq("order_date", "2025-11")
WOMEN, MEN = eq("gender", "female"), eq("gender", "male")


def units(month: str) -> dict[str, int]:
    found: dict[str, int] = defaultdict(int)
    for row in rows_of(RETAIL):
        if row["order_date"].startswith(month):
            found[row["category"]] += int(row["quantity"])
    return found


def change(value, base):
    return round(100 * (value - base) / base, 4)  # as every figure of Ask


def test_two_periods(retail):
    result, hint = execute_query(retail, compare(DECEMBER, NOVEMBER, "sum", "quantity"))
    now, before = sum(units("2025-12").values()), sum(units("2025-11").values())
    assert result.columns == COLUMNS
    assert result.rows == [[now, before, change(now, before), now - before]] == [[157, 148, 6.0811, 9]]
    assert hint == "number"


def test_two_groups_of_an_average(survey):
    result, _ = execute_query(survey, compare(WOMEN, MEN, "mean", "nps"))
    people = rows_of(SURVEY)
    women, men = (
        mean(float(row["nps"]) for row in people if row["gender"] == gender and row["nps"])
        for gender in ("female", "male")
    )
    assert result.rows == [[round(women, 4), round(men, 4), None, round(women - men, 4)]]
    assert result.rows == [[6.3074, 6.2698, None, 0.0376]]
    assert (result.compared.side_rows, result.compared.base_rows, result.rows_used) == (283, 278, 561)
    assert result.compared.partial == []


def test_distinct_orders(retail):
    result, _ = execute_query(retail, compare(DECEMBER, NOVEMBER, "distinct", "order_id"))
    orders = {
        month: len({row["order_id"] for row in rows_of(RETAIL) if row["order_date"].startswith(month)})
        for month in ("2025-12", "2025-11")
    }
    assert orders == {"2025-12": 33, "2025-11": 41}
    assert result.rows == [[33, 41, change(33, 41), -8]] == [[33, 41, -19.5122, -8]]


def test_by_group(retail):
    now, before = units("2025-12"), units("2025-11")
    expected = [
        [name, now[name], before[name], change(now[name], before[name]), now[name] - before[name]]
        for name in sorted(now, key=lambda name: (before[name] - now[name], name))
    ]
    result, hint = execute_query(retail, compare(DECEMBER, NOVEMBER, "sum", "quantity", ["category"]))
    assert result.columns == ["category", *COLUMNS]
    assert result.rows == expected
    assert [(row[0], row[-1]) for row in expected] == [("Sports", 23), ("Beauty", -4), ("Electronics", -4), ("Home", -6)]
    assert hint == "table"
    result, _ = execute_query(retail, compare(DECEMBER, NOVEMBER, "sum", "quantity", ["category"], sort="asc"))
    assert result.rows[0][0] == "Home"
    result, _ = execute_query(retail, compare(DECEMBER, NOVEMBER, "sum", "quantity", ["category"], limit=2))
    assert result.rows == expected[:2]


SMALL = {
    "s": ["now", "now", "now", "old", "old", "old"],
    "g": ["a", "a", "b", "a", "a", "c"],
    "n": ["10", "20", "5", "10", "10", "3"],
}


@pytest.mark.parametrize("agg", ["sum", "count", "distinct"])
def test_a_group_on_one_side_only_counts_zero(agg):
    column = None if agg == "count" else "n"
    result, _ = execute_query(typed(SMALL), compare(eq("s", "now"), eq("s", "old"), agg, column, ["g"]))
    rows = {row[0]: row[1:] for row in result.rows}
    amount = {"sum": (5, 3), "count": (1, 1), "distinct": (1, 1)}[agg]
    assert rows["b"] == [amount[0], 0, None, amount[0]]
    assert rows["c"] == [0, amount[1], -100, -amount[1]]


def test_a_group_on_one_side_only_has_no_average():
    for sort in ("asc", "desc"):
        query = compare(eq("s", "now"), eq("s", "old"), "mean", "n", ["g"], sort=sort)
        result, _ = execute_query(typed(SMALL), query)
        assert result.rows == [["a", 15, 10, None, 5], ["b", 5, None, None, None], ["c", None, 3, None, None]]


@pytest.mark.parametrize(("agg", "empty"), [("sum", None), ("count", 0), ("mean", None), ("distinct", 0)])
def test_a_side_with_no_rows(agg, empty):
    column = None if agg == "count" else "n"
    table = typed(SMALL)
    result, _ = execute_query(table, compare(eq("s", "now"), eq("s", "gone"), agg, column))
    assert result.rows[0][1:] == [empty, None, None]
    assert (result.compared.side_rows, result.compared.base_rows) == (3, 0)
    result, _ = execute_query(table, compare(eq("s", "gone"), eq("s", "old"), agg, column))
    assert result.rows[0][0] == empty and result.rows[0][2:] == [None, None]  # never "-100 %"
    result, _ = execute_query(table, compare(eq("s", "now"), eq("s", "gone"), agg, column, ["g"]))
    assert [row[0] for row in result.rows] == ["a", "b"]
    assert all(row[3:] == [None, None] for row in result.rows)
    for by, rows in ([], [[empty, empty, None, None]]), (["g"], []):
        result, _ = execute_query(table, compare(eq("s", "gone"), eq("s", "lost"), agg, column, by))
        assert result.rows == rows and result.rows_used == 0


def test_no_percent_without_a_positive_base():
    table = typed({"s": ["now", "old", "now", "old"], "g": ["a", "a", "b", "b"], "n": ["20", "-50", "7", "0"]})
    query = compare(eq("s", "now"), eq("s", "old"), "sum", "n", ["g"])
    assert execute_query(table, query)[0].rows == [["a", 20, -50, None, 70], ["b", 7, 0, None, 7]]


def test_the_difference_uses_unrounded_values():
    table = typed({"s": ["now"] * 3 + ["old"] * 3, "n": ["1", "1", "2", "1", "2", "2"]})
    row = execute_query(table, compare(eq("s", "now"), eq("s", "old"), "mean", "n"))[0].rows[0]
    assert row == [1.3333, 1.6667, None, -0.3333]  # and not 1.3333 - 1.6667


def days(*texts: str) -> dict:
    return {"day": list(texts), "n": [str(at) for at in range(len(texts))]}


def test_partial_period(survey):
    table = typed(days("2026-01-01", "2026-02-01", "2026-02-28", "2026-03-01", "2026-03-10"))
    march, february = eq("day", "2026-03"), eq("day", "2026-02")
    compared = execute_query(table, compare(march, february, "sum", "n"))[0].compared
    assert [p.model_dump() for p in compared.partial] == [
        {"which": "side", "first": "2026-01-01", "last": "2026-03-10"}
    ]
    october, september = eq("submitted_at", "2026-10"), eq("submitted_at", "2026-09")
    assert max(row["submitted_at"] for row in rows_of(SURVEY)) == "2026-10-30"  # one missing day is no news
    assert execute_query(survey, compare(october, september))[0].compared.partial == []


def test_partial_quarter_and_base():
    table = typed(days("2025-08-15", "2025-09-30", "2025-10-01", "2025-12-31"))
    third = {"column": "day", "op": "between", "value": ["2025-07", "2025-09"]}
    fourth = {"column": "day", "op": "between", "value": ["2025-10", "2025-12"]}
    partial = execute_query(table, compare(fourth, third))[0].compared.partial
    assert [(p.which, p.first, p.last) for p in partial] == [("base", "2025-08-15", "2025-12-31")]


def test_a_period_outside_the_file_is_empty_not_partial():
    table = typed(days("2026-01-01", "2026-01-31"))
    compared = execute_query(table, compare(eq("day", "2026-02"), eq("day", "2026-01")))[0].compared
    assert (compared.side_rows, compared.partial) == (0, [])


def test_labels_and_years_are_never_partial(survey):
    assert execute_query(survey, compare(WOMEN, MEN))[0].compared.partial == []
    years = typed({"year": ["2019", "2020", "2021"] * 4, "n": ["1"] * 12})
    assert years.typing["year"].finest == "year"
    assert execute_query(years, compare(eq("year", "2021"), eq("year", "2020")))[0].compared.partial == []


def test_partial_uses_the_dates_of_the_whole_file():
    data = days("2026-01-01", "2026-02-10", "2026-02-28", "2026-01-31")
    table = typed({**data, "g": ["a", "a", "b", "b"]})
    february, january = eq("day", "2026-02"), eq("day", "2026-01")
    assert execute_query(table, compare(february, january, filters=[eq("g", "a")]))[0].compared.partial == []
    # the explorer filters the table before the question
    filtered = apply_filters(table, [FilterClause.model_validate(eq("g", "a"))])
    assert execute_query(filtered, compare(february, january), whole=table)[0].compared.partial == []


AGGS = ("count", "sum", "mean", "median", "min", "max", "distinct")


@pytest.mark.parametrize("agg", AGGS)
@pytest.mark.parametrize(
    ("sample", "column", "side", "base"),
    [("retail", "quantity", DECEMBER, NOVEMBER), ("survey", "nps", WOMEN, MEN)],
)
def test_equals_the_plain_query(request, sample, column, side, base, agg):
    table = request.getfixturevalue(sample)
    measure = {"agg": agg, "column": None if agg == "count" else column}
    dimensions = [name for name in table.frame.columns if table.typing[name].kind == "category" and name != side["column"]]
    assert dimensions
    for name in dimensions:
        result, _ = execute_query(table, compare(side, base, agg, measure["column"], [name], limit=50))
        for at, clause in ((1, side), (2, base)):
            plain = AskQuery.model_validate({"measure": measure, "group_by": [name], "filters": [clause], "limit": 50})
            expected = {row[0]: row[1] for row in execute_query(table, plain)[0].rows}
            got = {row[0]: row[at] for row in result.rows}
            absent = 0 if agg in ("count", "sum", "distinct") else None
            assert got == {label: expected.get(label, absent) for label in got}
            assert set(expected) <= set(got)


GERMANY, FRANCE = eq("country", "Germany"), eq("country", "France")


@pytest.mark.parametrize(
    "query",
    [
        compare(WOMEN, MEN, share={"part": [GERMANY]}),
        compare(WOMEN, MEN, by=["country", "channel"]),
        compare(WOMEN, MEN, by=["submitted_at"], time_grain="month"),
        compare(WOMEN, GERMANY),
        compare([WOMEN, GERMANY], [MEN, GERMANY]),
        compare(WOMEN, MEN, by=["gender"]),
        compare(WOMEN, MEN, filters=[eq("gender", "other")]),
        compare(WOMEN, WOMEN),
        compare(WOMEN, []),
        compare([], MEN),
        compare(eq("ghost", "a"), eq("ghost", "b")),
    ],
)
def test_compare_rules(survey, query):
    with pytest.raises(AppError) as error:
        execute_query(survey, query)
    assert (error.value.status, error.value.code) == (422, "invalid_query")


def test_compare_limits():
    with pytest.raises(ValidationError):
        compare([WOMEN] * 6, MEN)
    with pytest.raises(ValidationError):
        AskQuery.model_validate({"measure": {"agg": "count"}, "compare": {"side": [], "base": [], "third": []}})


def test_draft_keeps_the_comparison():
    query = compare(WOMEN, MEN, "mean", "nps")
    assert QueryDraft.from_query(query).to_query() == query
    plain = AskQuery.model_validate({"measure": {"agg": "count"}})
    assert plain.compare is None and QueryDraft.from_query(plain).to_query() == plain


def test_other_queries_have_no_comparison(survey):
    plain = AskQuery.model_validate({"measure": {"agg": "count"}})
    assert execute_query(survey, plain)[0].compared is None


Q4 = {"column": "order_date", "op": "between", "value": ["2025-10", "2025-12"]}
Q3 = {"column": "order_date", "op": "between", "value": ["2025-07", "2025-09"]}


@pytest.mark.parametrize(
    ("query", "expected"),
    [
        (compare(DECEMBER, NOVEMBER, "sum", "quantity"),
         "Sum of quantity: order_date is 2025-12 compared with order_date is 2025-11"),
        (compare(WOMEN, MEN), "Number of rows: gender is female compared with gender is male"),
        (compare(DECEMBER, NOVEMBER, "sum", "quantity", ["category"], filters=[eq("region", "West")], sort="asc"),
         "Sum of quantity by category: order_date is 2025-12 compared with order_date is 2025-11,"
         " among rows where region is West, bottom 10"),
        (compare(Q4, Q3, "sum", "quantity", filters=[eq("region", "West")]),
         "Sum of quantity: order_date between 2025-10 and 2025-12 compared with order_date between 2025-07 and 2025-09,"
         " among rows where region is West"),
    ],
)  # fmt: skip
def test_sentences(query, expected):
    assert describe_query(query) == expected
