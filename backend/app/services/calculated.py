"""Columns the visitor adds: formulas, parts of a date, number ranges (M20).

The definitions come with each request (form field `calculated`) and are
computed on the typed table, so every later step (profile, explorer, cube,
Ask, export) reads them like any other column. Rules: docs/METRICS.md,
"Calculated columns". A value that cannot be computed is blank, never 0.
"""

import json
import math
import re
import unicodedata
from bisect import bisect_right
from decimal import Decimal

import pandas as pd
from pydantic import TypeAdapter, ValidationError

from app.core.errors import AppError
from app.schemas.calculated import CalculatedColumn, DatePartColumn, FormulaColumn, RangesColumn
from app.schemas.errors import ErrorDetail
from app.services.formula import MAX_FORMULA_CHARS, MAX_OPERATIONS, FormulaError, evaluate, parse_formula
from app.services.pack_numbers import decimal_of
from app.services.typing_rules import ColumnTyping, TypedTable, derived_of

MAX_CALCULATED = 10
MAX_NAME_CHARS = 60
MAX_EDGES = 9
_EDGE = re.compile(r"-?[0-9]{1,12}(\.[0-9]{1,6})?")
_COLUMN = TypeAdapter(CalculatedColumn)

# Fixed tables: the server's system locale must not change the data.
_MONTHS = {
    "en": ("January", "February", "March", "April", "May", "June",
           "July", "August", "September", "October", "November", "December"),
    "es": ("enero", "febrero", "marzo", "abril", "mayo", "junio",
           "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"),
    "fr": ("janvier", "février", "mars", "avril", "mai", "juin",
           "juillet", "août", "septembre", "octobre", "novembre", "décembre"),
}
_WEEKDAYS = {
    "en": ("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"),
    "es": ("lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"),
    "fr": ("lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"),
}
_QUARTER = {"en": "Q", "es": "T", "fr": "T"}

_MESSAGES = {
    "shape": "The calculated columns are not a valid list of definitions.",
    "too_many": f"At most {MAX_CALCULATED} calculated columns can be added.",
    "bad_name": f"A column name needs 1 to {MAX_NAME_CHARS} characters, without '[', ']' or ':', and cannot be '-'.",
    "name_taken": "Another column already has this name.",
    "unknown_column": "The definition uses a column that is not in the table.",
    "not_a_number": "The definition needs number columns.",
    "not_a_date": "This part can only be read from a date column.",
    "no_time": "The hour can only be read from a column with a time of day.",
    "too_coarse": "A year column only has years; a month column has years, quarters and months.",
    "syntax": "The formula cannot be read.",
    "too_long": f"A formula can have at most {MAX_FORMULA_CHARS} characters and {MAX_OPERATIONS} operations.",
    "no_column": "The formula uses no column.",
    "bad_edges": f"Ranges need 1 to {MAX_EDGES} limits, as numbers in increasing order.",
}


def _refuse(column: str, reason: str, value: str | None = None) -> AppError:
    details = [ErrorDetail(field="column", message=column[:80]), ErrorDetail(field="reason", message=reason)]
    if value is not None:
        details.append(ErrorDetail(field="value", message=value))
    return AppError(422, "invalid_calculated", _MESSAGES[reason], details)


# ---------------------------------------------------------------- definitions


def _load(value: str) -> list:
    try:
        data = json.loads(value)
        # An escaped lone surrogate is valid JSON but no response could repeat it.
        json.dumps(data, ensure_ascii=False).encode("utf-8")
    except (ValueError, RecursionError):
        raise _refuse("", "shape") from None
    if not isinstance(data, list):
        raise _refuse("", "shape")
    return data


def _definition(item: object) -> CalculatedColumn:
    try:
        return _COLUMN.validate_python(item)
    except ValidationError:
        name = item.get("name") if isinstance(item, dict) else None
        raise _refuse(name if isinstance(name, str) else "", "shape") from None


def _check_name(name: str) -> None:
    control = any(unicodedata.category(char) == "Cc" for char in name)
    if not 1 <= len(name) <= MAX_NAME_CHARS or name == "-" or control or any(char in name for char in "[]:"):
        raise _refuse(name, "bad_name")


def _check_edges(column: RangesColumn) -> None:
    if not 1 <= len(column.edges) <= MAX_EDGES or not all(_EDGE.fullmatch(edge) for edge in column.edges):
        raise _refuse(column.name, "bad_edges")
    numbers = [Decimal(edge) for edge in column.edges]
    if any(low >= high for low, high in zip(numbers, numbers[1:])):
        raise _refuse(column.name, "bad_edges")


def parse_calculated(value: str | None) -> list[CalculatedColumn]:
    """The checked definitions, in order. What needs the table is checked by extend_table."""
    if not value:
        return []
    data = _load(value)
    if len(data) > MAX_CALCULATED:
        raise _refuse("", "too_many")
    columns = [_definition(item) for item in data]
    names: set[str] = set()
    for column in columns:
        _check_name(column.name)
        if column.name.casefold() in names:
            raise _refuse(column.name, "name_taken")
        names.add(column.name.casefold())
        if isinstance(column, RangesColumn):
            _check_edges(column)
    return columns


# ---------------------------------------------------------------- values


class _Source:
    """The columns so far: those of the file, then each calculated one."""

    def __init__(self, typed: TypedTable) -> None:
        self.index = typed.frame.index
        self.columns: dict[str, pd.Series] = {name: typed.frame[name] for name in typed.frame.columns}
        self.typing: dict[str, ColumnTyping] = dict(typed.typing)
        self._decimals: dict[str, list[Decimal | None]] = {}

    def of_kind(self, user: str, name: str, kinds: tuple[str, ...], reason: str) -> pd.Series:
        if name not in self.columns:
            raise _refuse(user, "unknown_column", name)
        if self.typing[name].kind not in kinds:
            raise _refuse(user, reason, name)
        return self.columns[name]

    def numbers(self, user: str, name: str) -> pd.Series:
        return self.of_kind(user, name, ("number", "integer"), "not_a_number")

    def decimals(self, user: str, name: str) -> list[Decimal | None]:
        series = self.numbers(user, name)
        if name not in self._decimals:
            self._decimals[name] = [
                decimal_of(value) if math.isfinite(value) else None for value in series.astype("float64").tolist()
            ]
        return self._decimals[name]


def _formula(source: _Source, column: FormulaColumn) -> tuple[list[float | None], tuple[str, ...]]:
    """The values, and the columns the formula reads."""
    try:
        formula = parse_formula(column.formula)
    except FormulaError as error:
        raise _refuse(column.name, error.reason, error.value) from None
    operands = {name: source.decimals(column.name, name) for name in formula.columns}
    return evaluate(formula, operands, len(source.index)), formula.columns


# What each kind of date column can be split into.
_PARTS_OF = {
    "year": ("year",),
    "month": ("year", "quarter", "month"),
    "day": ("year", "quarter", "month", "weekday", "hour"),
}


def _date_part(source: _Source, column: DatePartColumn) -> list[str | None]:
    dates = source.of_kind(column.name, column.column, ("date", "datetime"), "not_a_date")
    if column.part == "hour" and source.typing[column.column].kind != "datetime":
        raise _refuse(column.name, "no_time", column.column)
    if column.part not in _PARTS_OF[source.typing[column.column].finest]:
        raise _refuse(column.name, "too_coarse", column.column)
    if column.part == "year":
        numbers, label = dates.dt.year, str
    elif column.part == "quarter":
        numbers, label = dates.dt.quarter, lambda n: f"{_QUARTER[column.locale]}{n}"
    elif column.part == "month":
        numbers, label = dates.dt.month, lambda n: _MONTHS[column.locale][n - 1]
    elif column.part == "weekday":
        numbers, label = dates.dt.day_of_week, lambda n: _WEEKDAYS[column.locale][n]
    else:
        numbers, label = dates.dt.hour, lambda n: f"{n:02d}"
    return [None if math.isnan(number) else label(int(number)) for number in numbers.tolist()]


def _ranges(source: _Source, column: RangesColumn) -> list[str | None]:
    values = source.numbers(column.name, column.column).astype("float64").tolist()
    edges = column.edges
    labels = [f"< {edges[0]}", *(f"{low} – < {high}" for low, high in zip(edges, edges[1:])), f"≥ {edges[-1]}"]
    limits = [float(edge) for edge in edges]
    return [labels[bisect_right(limits, value)] if math.isfinite(value) else None for value in values]


def _plain(value: float) -> str:
    return str(int(value)) if value.is_integer() else format(decimal_of(value), "f")


def _typed_column(values: list, index: pd.Index, formula: bool) -> tuple[pd.Series, ColumnTyping]:
    """The stored column and its kind; "empty" and "constant" as for any column (text)."""
    distinct = {value for value in values if value is not None}
    if len(distinct) < 2:
        if formula:
            values = [None if value is None else _plain(value) for value in values]
        return pd.Series(values, index=index, dtype=object), ColumnTyping("constant" if distinct else "empty", 0)
    if not formula:
        return pd.Series(values, index=index, dtype=object), ColumnTyping("category", 0)
    whole = all(value.is_integer() for value in distinct)
    typing = ColumnTyping("integer" if whole else "number", 0, decimal_separator=".")
    return pd.Series(values, index=index, dtype="float64"), typing


def extend_table(typed: TypedTable, columns: list[CalculatedColumn]) -> TypedTable:
    """A new typed table with the calculated columns appended in order.

    A definition may use the ones before it. `typed` is not changed: cached
    and pinned tables are shared between requests.
    """
    if not columns:
        return typed
    source = _Source(typed)
    taken = {name.casefold() for name in source.columns}
    made_from: dict[str, set[str]] = {}
    for column in columns:
        if column.name.casefold() in taken:
            raise _refuse(column.name, "name_taken")
        taken.add(column.name.casefold())
        if isinstance(column, FormulaColumn):
            values, operands = _formula(source, column)
            made_from[column.name] = set(operands).union(*(made_from.get(name, ()) for name in operands))
        elif isinstance(column, DatePartColumn):
            values = _date_part(source, column)
        else:
            values = _ranges(source, column)
        source.columns[column.name], source.typing[column.name] = _typed_column(
            values, source.index, isinstance(column, FormulaColumn),
        )
    names = tuple(column.name for column in columns)
    frame = pd.concat([typed.frame, pd.DataFrame({name: source.columns[name] for name in names})], axis=1)
    return TypedTable(
        frame=frame,
        typing=source.typing,
        overridden=typed.overridden,
        derived=derived_of(frame, source.typing, prefer=frozenset(names)),
        calculated=names,
        formula_pairs=frozenset((name, made) for made, sources in made_from.items() for name in sources),
    )
