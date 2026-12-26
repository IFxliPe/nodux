"""Calculated columns on the typed table (M20)."""

import csv
import io
import json
from decimal import Decimal

import pytest

from app.core.errors import AppError
from app.schemas.explore import FilterClause
from app.services.calculated import extend_table, parse_calculated
from app.services.explore import relationships
from app.services.filters import apply_filters
from tests.pack_helpers import RETAIL, SURVEY, typed, typed_sample

REVENUE = {"type": "formula", "name": "revenue", "formula": "[quantity]*[unit_price]"}


def date_part(name: str, column: str, part: str, locale: str = "en") -> dict:
    return {"type": "date_part", "name": name, "column": column, "part": part, "locale": locale}


def ranges(name: str, column: str, *edges: str) -> dict:
    return {"type": "ranges", "name": name, "column": column, "edges": list(edges)}


def formula(name: str, text: str) -> dict:
    return {"type": "formula", "name": name, "formula": text}


def extend(table, *definitions: dict):
    return extend_table(table, parse_calculated(json.dumps(list(definitions))))


def values(table, name: str) -> list:
    """Python values, blanks as None."""
    return [None if v is None or v != v else v for v in table.frame[name].tolist()]


@pytest.mark.parametrize("value", [None, "", "[]"])
def test_no_list(value) -> None:
    assert parse_calculated(value) == []


def test_empty_list_returns_the_same_table() -> None:
    table = typed({"a": ["1", "2"]})
    assert extend_table(table, []) is table


def test_revenue_equals_plain_python() -> None:
    table = extend(typed_sample(RETAIL), REVENUE)
    rows = csv.DictReader(io.StringIO(RETAIL.read_text(encoding="utf-8-sig")))
    expected = [Decimal(r["quantity"]) * Decimal(r["unit_price"]) for r in rows]
    got = [Decimal(repr(v)) for v in values(table, "revenue")]
    assert got == expected
    assert sum(got) == Decimal("56580.38")
    assert table.calculated == ("revenue",)
    assert table.frame.columns[-1] == "revenue"


def test_kind() -> None:
    base = typed({"a": ["1", "2", "3"], "b": ["0.5", "1.5", "2.5"]})
    table = extend(
        base,
        formula("whole", "a*2"),
        formula("decimal", "a*b"),
        formula("blank", "a/0"),
        formula("same", "b-b+0.5"),
        ranges("one", "a", "100"),
        ranges("two", "a", "2"),
    )
    kinds = {name: table.typing[name].kind for name in table.calculated}
    assert kinds == {
        "whole": "integer", "decimal": "number", "blank": "empty", "same": "constant",
        "one": "constant", "two": "category",
    }
    assert values(table, "same") == ["0.5"] * 3  # a constant is text, like any constant column
    assert values(table, "blank") == [None] * 3


def test_chain() -> None:
    margin = formula("margin", "[revenue]-[quantity]*[unit_cost]")
    table = extend(typed_sample(RETAIL), REVENUE, margin)
    assert table.calculated == ("revenue", "margin")
    assert values(table, "margin")[0] == 23.02  # 2 * 19.45 - 2 * 7.94
    with pytest.raises(AppError) as caught:
        extend(typed_sample(RETAIL), margin, REVENUE)
    assert details(caught.value) == {"column": "margin", "reason": "unknown_column", "value": "revenue"}


def moments(kind: str):
    clock = "T09:30:00" if kind == "datetime" else ""
    return typed({"at": [f"2025-02-03{clock}", None, f"2025-12-31{clock}"]}, {"at": kind})


@pytest.mark.parametrize("kind", ["date", "datetime"])
@pytest.mark.parametrize(
    ("part", "locale", "expected"),
    [
        ("year", "en", ["2025", None, "2025"]),
        ("quarter", "en", ["Q1", None, "Q4"]),
        ("quarter", "es", ["T1", None, "T4"]),
        ("quarter", "fr", ["T1", None, "T4"]),
        ("month", "en", ["February", None, "December"]),
        ("month", "es", ["febrero", None, "diciembre"]),
        ("month", "fr", ["février", None, "décembre"]),
        ("weekday", "en", ["Monday", None, "Wednesday"]),
        ("weekday", "es", ["lunes", None, "miércoles"]),
        ("weekday", "fr", ["lundi", None, "mercredi"]),
    ],
)
def test_date_parts(kind: str, part: str, locale: str, expected: list) -> None:
    assert values(extend(moments(kind), date_part("p", "at", part, locale)), "p") == expected


def test_hour() -> None:
    table = typed({"at": ["2025-02-03T09:30:00", None, "2025-02-03T23:59:59", "2025-02-04T00:00:00"]})
    assert values(extend(table, date_part("h", "at", "hour")), "h") == ["09", None, "23", "00"]


def test_ranges() -> None:
    table = typed({"a": ["17.99", "18", "29.99", "30", None, "-5"]})
    got = values(extend(table, ranges("r", "a", "18", "30")), "r")
    assert got == ["< 18", "18 – < 30", "18 – < 30", "≥ 30", None, "< 18"]


def test_ranges_decimal_and_negative_edges() -> None:
    table = typed({"a": ["-1.5", "0", "0.1", "0.3"]})
    got = values(extend(table, ranges("r", "a", "-1.5", "0.1")), "r")
    assert got == ["-1.5 – < 0.1", "-1.5 – < 0.1", "≥ 0.1", "≥ 0.1"]


def test_ranges_of_a_measure_are_brackets() -> None:
    table = extend(typed_sample(SURVEY), ranges("age group", "age", "30", "45", "60"))
    assert ("age", "age group") in table.derived.brackets


def test_a_formula_with_its_own_columns_is_no_finding() -> None:
    plain = typed_sample(SURVEY)
    table = extend(plain, formula("yearly", "monthly_spend * 12"), formula("half", "yearly / 2"))
    pairs = [{pair.a, pair.b} for pair in relationships(table).top_pairs]
    # both are made from monthly_spend, "half" also through "yearly"
    assert not [p for p in pairs if len(p & {"monthly_spend", "yearly", "half"}) > 1]
    assert {"satisfaction", "nps"} in pairs
    # the matrix still shows the value, and filters keep the rule
    assert relationships(table).spearman[0][0] == 1.0
    women = apply_filters(table, [FilterClause(column="gender", op="eq", value="female")])
    assert women.formula_pairs == table.formula_pairs and len(table.formula_pairs) == 3


def test_a_calculated_copy_of_a_dimension_is_the_one_kept() -> None:
    # The visitor asked for it: it must not vanish as a "code" of an older column.
    days = [f"2025-02-{d:02d}" for d in range(3, 10)] * 5
    names = ["Monday the 1st day", "Tuesday the 2nd", "Wednesday the 3rd", "Thursday the 4th",
             "Friday the 5th", "Saturday the 6th", "Sunday the 7th"] * 5
    base = typed({"at": days, "label": names})
    table = extend(base, date_part("weekday", "at", "weekday"))
    assert table.derived.codes == (("label", "weekday"),)


def test_infinite_numbers_are_blank() -> None:
    table = typed({"a": ["1e999", "2", "3"]}, {"a": "number"})
    assert values(extend(table, formula("x", "a-a+2*a")), "x") == [None, 4.0, 6.0]


def test_no_rows() -> None:
    table = typed({"a": []}, {"a": "number"})
    got = extend(table, formula("x", "a+1"), ranges("r", "a", "1"))
    assert [got.typing[n].kind for n in got.calculated] == ["empty", "empty"]


def test_input_not_changed() -> None:
    table = typed_sample(RETAIL)
    columns, typing = list(table.frame.columns), dict(table.typing)
    extend(table, REVENUE, date_part("weekday", "order_date", "weekday"))
    assert list(table.frame.columns) == columns
    assert table.typing == typing
    assert table.calculated == ()


def details(error: AppError) -> dict[str, str]:
    assert (error.status, error.code) == (422, "invalid_calculated")
    return {d.field: d.message for d in error.details or []}


@pytest.mark.parametrize(
    ("definitions", "column", "reason", "value"),
    [
        ([formula(f"c{i}", "quantity") for i in range(11)], "", "too_many", None),
        ([formula(" ", "quantity")], "", "bad_name", None),
        ([formula("a:b", "quantity")], "a:b", "bad_name", None),
        ([formula("a[b", "quantity")], "a[b", "bad_name", None),
        ([formula("a]b", "quantity")], "a]b", "bad_name", None),
        ([formula("-", "quantity")], "-", "bad_name", None),
        ([formula("a\nb", "quantity")], "a\nb", "bad_name", None),
        ([formula("x" * 61, "quantity")], "x" * 61, "bad_name", None),
        ([formula("Quantity", "unit_price")], "Quantity", "name_taken", None),
        ([formula("x", "quantity"), formula("X", "quantity")], "X", "name_taken", None),
        ([formula("x", "[category]*2")], "x", "not_a_number", "category"),
        ([formula("x", "[nope]*2")], "x", "unknown_column", "nope"),
        ([formula("x", "quantity +")], "x", "syntax", "11"),
        ([formula("x", "1+1")], "x", "no_column", None),
        ([formula("x", "9" * 301)], "x", "too_long", None),
        ([date_part("x", "quantity", "year")], "x", "not_a_date", "quantity"),
        ([date_part("x", "nope", "year")], "x", "unknown_column", "nope"),
        ([date_part("x", "order_date", "hour")], "x", "no_time", "order_date"),
        ([ranges("x", "category", "1")], "x", "not_a_number", "category"),
        ([ranges("x", "nope", "1")], "x", "unknown_column", "nope"),
        ([ranges("x", "quantity")], "x", "bad_edges", None),
        ([ranges("x", "quantity", "3", "1")], "x", "bad_edges", None),
        ([ranges("x", "quantity", "1", "1.0")], "x", "bad_edges", None),
        ([ranges("x", "quantity", *map(str, range(10)))], "x", "bad_edges", None),
        ([ranges("x", "quantity", "x")], "x", "bad_edges", None),
        ([ranges("x", "quantity", "1\n")], "x", "bad_edges", None),
        ([ranges("x", "quantity", "1e3")], "x", "bad_edges", None),
        ([1], "", "shape", None),
        ([{"type": "sql", "name": "x"}], "x", "shape", None),
        ([{**REVENUE, "extra": 1}], "revenue", "shape", None),
        ([{"type": "formula", "name": 5, "formula": "quantity"}], "", "shape", None),
        ([date_part("x", "order_date", "week")], "x", "shape", None),
        ([date_part("x", "order_date", "year", "de")], "x", "shape", None),
    ],
)
def test_refusals(definitions: list, column: str, reason: str, value: str | None) -> None:
    with pytest.raises(AppError) as caught:
        extend(typed_sample(RETAIL), *definitions)
    expected = {"column": column, "reason": reason}
    assert details(caught.value) == (expected if value is None else {**expected, "value": value})
    assert caught.value.message.endswith(".")


@pytest.mark.parametrize("text", ["{}", "nope", "null", "[" * 50_000, '[{"type": "formula", "name": "\\ud800"}]'])
def test_text_that_is_not_a_list(text: str) -> None:
    with pytest.raises(AppError) as caught:
        parse_calculated(text)
    assert details(caught.value) == {"column": "", "reason": "shape"}


def test_names_are_trimmed_and_edges_kept_as_given() -> None:
    [column] = parse_calculated(json.dumps([ranges("  size ", "quantity", "1.50", "2")]))
    assert (column.name, column.edges) == ("size", ["1.50", "2"])
