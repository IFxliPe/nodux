"""Formulas of calculated columns: a small closed grammar, read by hand (M20).

    expression = term (("+" | "-") term)*
    term       = factor (("*" | "/") factor)*
    factor     = "-"* (number | column | "(" expression ")")

A column is `[any name]` (`]]` stands for `]`) or a bare word. The text comes
from a visitor, so nothing here evaluates code: tokens the grammar does not
know are an error, and length and depth have limits. Rules for the values:
docs/METRICS.md, "Calculated columns".
"""

import re
from collections.abc import Callable
from dataclasses import dataclass
from decimal import ROUND_HALF_UP, Context, Decimal

MAX_FORMULA_CHARS = 300
MAX_DEPTH = 20
# Each operation runs once per row: this bounds the work one request can ask for.
MAX_OPERATIONS = 50
RESULT_LIMIT = Decimal(10) ** 15
_QUANTUM = Decimal("0.000001")

# + - * stay exact up to 100 digits: five full-width numbers multiplied. A wider
# context would only make long chains of products slower.
_EXACT = Context(prec=100, Emax=999_999, Emin=-999_999)
_DIVISION = Context(prec=28, Emax=999_999, Emin=-999_999)

_SIGNS = {"−": "-", "×": "*", "÷": "/"}
# `++` (possessive): "[a]]" is an unclosed bracket, never "[a]" and a stray "]".
_TOKEN = re.compile(
    r"\s*(?:(?P<number>[0-9]+(?:[.,][0-9]+)?)"
    r"|\[(?P<quoted>(?:[^\]]|\]\])++)\]"
    r"|(?P<word>[^\W\d]\w*)"
    r"|(?P<sign>[-+*/()−×÷]))"
)
_SPACE = re.compile(r"\s*")


class FormulaError(Exception):
    """reason: syntax (value = 1-based position), too_long (characters or operations) or no_column."""

    def __init__(self, reason: str, value: str | None = None) -> None:
        super().__init__(reason if value is None else f"{reason} at {value}")
        self.reason = reason
        self.value = value


@dataclass(frozen=True)
class Formula:
    columns: tuple[str, ...]  # distinct, first use first
    # Postfix: a number (Decimal), a column (str), or an operator in _OPERATORS.
    steps: tuple[tuple[str, Decimal | str], ...]


@dataclass(frozen=True)
class _Token:
    kind: str  # number, column, sign, bad, end
    text: str
    position: int  # 1-based


def _tokens(text: str) -> list[_Token]:
    """The tokens, up to the first character no token starts with."""
    found: list[_Token] = []
    at = 0
    while True:
        start = _SPACE.match(text, at).end()
        if start == len(text):
            return [*found, _Token("end", "", start + 1)]
        match = _TOKEN.match(text, start)
        if match is None:
            return [*found, _Token("bad", text[start], start + 1)]
        if match["quoted"] is not None:
            found.append(_Token("column", match["quoted"].replace("]]", "]"), start + 1))
        elif match["word"] is not None:
            found.append(_Token("column", match["word"], start + 1))
        elif match["number"] is not None:
            found.append(_Token("number", match["number"].replace(",", "."), start + 1))
        else:
            found.append(_Token("sign", _SIGNS.get(match["sign"], match["sign"]), start + 1))
        at = match.end()


class _Parser:
    def __init__(self, text: str) -> None:
        self.tokens = _tokens(text)
        self.at = 0
        self.depth = 0
        self.steps: list[tuple[str, Decimal | str]] = []

    @property
    def token(self) -> _Token:
        return self.tokens[self.at]

    def refuse(self) -> FormulaError:
        return FormulaError("syntax", str(self.token.position))

    def take(self, *signs: str) -> str | None:
        """Move past the token when it is one of `signs`."""
        token = self.token
        if token.kind != "sign" or token.text not in signs:
            return None
        self.at += 1
        return token.text

    def expression(self) -> None:
        self.term()
        while sign := self.take("+", "-"):
            self.term()
            self.steps.append(("operator", sign))

    def term(self) -> None:
        self.factor()
        while sign := self.take("*", "/"):
            self.factor()
            self.steps.append(("operator", sign))

    def factor(self) -> None:
        negative = False
        while self.take("-"):
            negative = not negative
        token = self.token
        if token.kind == "number":
            self.at += 1
            self.steps.append(("number", Decimal(token.text)))
        elif token.kind == "column":
            self.at += 1
            self.steps.append(("column", token.text))
        elif token.kind == "sign" and token.text == "(" and self.depth < MAX_DEPTH:
            self.at += 1
            self.depth += 1
            self.expression()
            if not self.take(")"):
                raise self.refuse()
            self.depth -= 1
        else:
            raise self.refuse()
        if negative:
            self.steps.append(("operator", "negate"))


def parse_formula(text: str) -> Formula:
    if len(text) > MAX_FORMULA_CHARS:
        raise FormulaError("too_long")
    parser = _Parser(text)
    parser.expression()
    if parser.token.kind != "end":
        raise parser.refuse()
    if sum(kind == "operator" for kind, _ in parser.steps) > MAX_OPERATIONS:
        raise FormulaError("too_long")
    columns = tuple(dict.fromkeys(str(value) for kind, value in parser.steps if kind == "column"))
    if not columns:
        raise FormulaError("no_column")
    return Formula(columns=columns, steps=tuple(parser.steps))


def _divide(a: Decimal, b: Decimal) -> Decimal | None:
    return _DIVISION.divide(a, b) if b else None


_OPERATORS: dict[str, Callable[[Decimal, Decimal], Decimal | None]] = {
    "+": _EXACT.add,
    "-": _EXACT.subtract,
    "*": _EXACT.multiply,
    "/": _divide,
}


def _stored(value: Decimal | None) -> float | None:
    if value is None or abs(value) >= RESULT_LIMIT:
        return None
    rounded = value.quantize(_QUANTUM, rounding=ROUND_HALF_UP, context=_EXACT)
    # + 0.0 turns -0.0 into 0.0
    return None if abs(rounded) >= RESULT_LIMIT else float(rounded) + 0.0


def evaluate(formula: Formula, operands: dict[str, list[Decimal | None]], rows: int) -> list[float | None]:
    """One value per row, rounded half-up to 6 decimals.

    A blank operand, a division by zero or a result of 1e15 or more gives
    None. `operands` holds finite decimals only.
    """
    stack: list[list[Decimal | None]] = []
    for kind, value in formula.steps:
        if kind == "number":
            stack.append([value] * rows)
        elif kind == "column":
            stack.append(operands[value])
        elif value == "negate":
            stack.append([None if a is None else _EXACT.minus(a) for a in stack.pop()])
        else:
            apply = _OPERATORS[value]
            right, left = stack.pop(), stack.pop()
            stack.append([
                None if a is None or b is None else apply(a, b) for a, b in zip(left, right, strict=True)
            ])
    return [_stored(value) for value in stack.pop()]
