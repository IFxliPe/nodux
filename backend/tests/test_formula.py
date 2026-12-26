"""Formula parser and evaluator for calculated columns (M20)."""

from decimal import Decimal

import pytest

from app.services.formula import FormulaError, evaluate, parse_formula


def run(text: str, **operands: float | None) -> float | None:
    columns = {name: [None if v is None else Decimal(str(v))] for name, v in operands.items()}
    [value] = evaluate(parse_formula(text), columns, 1)
    return value


@pytest.mark.parametrize(
    ("text", "a", "expected"),
    [
        ("2+3*a", 4, 14),
        ("(2+3)*a", 4, 20),
        ("10-a-3", 4, 3),
        ("12/a/3", 4, 1),
        ("-(a+1)", 4, -5),
        ("2*-a", 4, -8),
        ("--a", 4, 4),
        ("-a+10", 4, 6),
    ],
)
def test_priority_and_order(text: str, a: float, expected: float) -> None:
    assert run(text, a=a) == expected


def test_decimal_exactness() -> None:
    assert run("a*b", a=0.1, b=3) == 0.3
    assert run("a+b", a=0.1, b=0.2) == 0.3


def test_sums_and_products_keep_every_digit() -> None:
    # 28-digit arithmetic would lose the final 1.
    assert run("a*a*a-(a*a*a-b)", a=999999999999.123, b=0.000001) == 0.000001


def test_rounding() -> None:
    assert run("1/a", a=3) == 0.333333
    assert run("a/b", a=1, b=2000000) == 0.000001


def test_no_negative_zero() -> None:
    assert str(run("-a", a=0)) == "0.0"
    assert str(run("-a/10000000", a=1)) == "0.0"


@pytest.mark.parametrize(
    ("text", "plain"), [("a×1,5", "a*1.5"), ("a÷2", "a/2"), ("a−1", "a-1"), (" a\t*\n2 ", "a*2")]
)
def test_comma_and_signs(text: str, plain: str) -> None:
    assert run(text, a=7) == run(plain, a=7)


@pytest.mark.parametrize(
    ("text", "columns"),
    [
        ("[unit price]*2", ("unit price",)),
        ("[a]]b]+1", ("a]b",)),
        ("[cost-net]", ("cost-net",)),
        ("Año", ("Año",)),
        ("b*[a]+b", ("b", "a")),
    ],
)
def test_names(text: str, columns: tuple[str, ...]) -> None:
    assert parse_formula(text).columns == columns


def test_blanks() -> None:
    assert run("a+1", a=None) is None
    assert run("a*0", a=None) is None
    assert run("a/0", a=1) is None
    assert run("a/(b-b)", a=1, b=2) is None
    assert run("a/(b-b)*0", a=1, b=2) is None
    assert run("a", a=1e15) is None
    assert run("-a", a=1e15) is None
    assert run("a", a=999999999999999) == 999999999999999
    assert run("a+0.9999999", a=999999999999999) is None  # rounds to 1e15


def test_rows_are_independent() -> None:
    values = evaluate(parse_formula("10/a"), {"a": [Decimal(2), Decimal(0), None, Decimal(4)]}, 4)
    assert values == [5.0, None, None, 2.5]


def test_no_rows() -> None:
    assert evaluate(parse_formula("a+1"), {"a": []}, 0) == []


@pytest.mark.parametrize(
    ("text", "reason", "value"),
    [
        ("", "syntax", "1"),
        ("a +", "syntax", "4"),
        ("a b", "syntax", "3"),
        ("(a", "syntax", "3"),
        ("a)", "syntax", "2"),
        ("()", "syntax", "2"),
        ("[a", "syntax", "1"),
        ("[a]]", "syntax", "1"),
        ("[]", "syntax", "1"),
        ("a ** 2", "syntax", "4"),
        ("a.b", "syntax", "2"),
        ("a b.c", "syntax", "3"),
        ("2a", "syntax", "2"),
        ("1+2", "no_column", None),
        ("a" * 301, "too_long", None),
        ("+".join(["a"] * 52), "too_long", None),
        ("(" * 21 + "a" + ")" * 21, "syntax", "21"),
    ],
)
def test_errors(text: str, reason: str, value: str | None) -> None:
    with pytest.raises(FormulaError) as caught:
        parse_formula(text)
    assert (caught.value.reason, caught.value.value) == (reason, value)


def test_limits_are_inclusive() -> None:
    assert run("(" * 20 + "a" + ")" * 20, a=1) == 1
    assert run("-" * 298 + "a", a=1) == 1
    assert run("+".join(["a"] * 51), a=1) == 51  # 50 operations


def test_repeated_products_do_not_overflow() -> None:
    assert run("*".join(["a"] * 51), a=1e308) is None
    assert run("*".join(["a"] * 51), a=1e-300) == 0


@pytest.mark.parametrize("text", ["__import__('os')", "a if a else 1", "a.__class__", "a;b", "a[0]", "a**9"])
def test_never_runs_code(text: str) -> None:
    with pytest.raises(FormulaError):
        parse_formula(text)
