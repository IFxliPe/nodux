"""Structured row filters for the generic explorer (and later for Ask).

A filter is data, never code: the column must exist in the file and the
operator must suit the column kind. No eval, no DataFrame.query.

- dimensions and text-like columns: eq, ne, in (compared as shown labels)
- measures: every operator, compared as floats
- dates: every operator, values are ISO dates (YYYY-MM-DD) compared by day
Missing cells never match.
"""

import json
from datetime import date

import pandas as pd
from pydantic import TypeAdapter, ValidationError

from app.core.errors import AppError
from app.schemas.explore import FilterClause
from app.services.profiling import value_label
from app.services.typing_rules import TypedTable

__all__ = ["FilterClause", "apply_filters", "parse_filters"]

MAX_FILTERS = 20
MAX_IN_VALUES = 200
_CLAUSES = TypeAdapter(list[FilterClause])
_LABEL_OPS = frozenset({"eq", "ne", "in"})


def _invalid(message: str) -> AppError:
    return AppError(422, "invalid_filter", message)


def parse_filters(value: str | None) -> list[FilterClause]:
    if not value:
        return []
    try:
        data = json.loads(value)
    except json.JSONDecodeError:
        raise _invalid("filters is not valid JSON.") from None
    if not isinstance(data, list):
        raise _invalid("filters must be a list of {column, op, value} objects.")
    if len(data) > MAX_FILTERS:
        raise _invalid(f"Send at most {MAX_FILTERS} filters.")
    try:
        return _CLAUSES.validate_python(data)
    except ValidationError:
        raise _invalid("Each filter needs a column, an op (eq, ne, in, gt, gte, lt, lte, between) and a value.") from None


def _values(clause: FilterClause) -> list[str | float]:
    """Check the value shape for the operator and return it as a list."""
    is_list = isinstance(clause.value, list)
    if clause.op == "in":
        if not is_list or not 1 <= len(clause.value) <= MAX_IN_VALUES:
            raise _invalid(f"'in' on {clause.column} needs a list of 1 to {MAX_IN_VALUES} values.")
        return list(clause.value)
    if clause.op == "between":
        if not is_list or len(clause.value) != 2:
            raise _invalid(f"'between' on {clause.column} needs exactly 2 values.")
        return list(clause.value)
    if is_list:
        raise _invalid(f"'{clause.op}' on {clause.column} needs a single value.")
    return [clause.value]


def _as_float(column: str, value: str | float) -> float:
    try:
        return float(value)
    except ValueError:
        raise _invalid(f"The filter on {column} needs numbers, got {str(value)[:40]!r}.") from None


def _as_day(column: str, value: str | float) -> pd.Timestamp:
    try:
        return pd.Timestamp(date.fromisoformat(str(value)))
    except ValueError:
        raise _invalid(f"The filter on {column} needs dates as YYYY-MM-DD, got {str(value)[:40]!r}.") from None


def _compare(series: pd.Series, op: str, values: list) -> pd.Series:
    if op == "eq":
        return series == values[0]
    if op == "ne":
        return series != values[0]
    if op == "in":
        return series.isin(values)
    if op == "gt":
        return series > values[0]
    if op == "gte":
        return series >= values[0]
    if op == "lt":
        return series < values[0]
    if op == "lte":
        return series <= values[0]
    low, high = sorted(values)
    return (series >= low) & (series <= high)


def _mask(typed: TypedTable, clause: FilterClause) -> pd.Series:
    if clause.column not in typed.frame.columns:
        raise _invalid(f"There is no column named {clause.column[:80]!r}.")
    kind = typed.typing[clause.column].kind
    series = typed.frame[clause.column]
    values = _values(clause)
    present = series.notna()

    if kind in ("number", "integer"):
        numbers = [_as_float(clause.column, v) for v in values]
        result = _compare(series.astype("float64"), clause.op, numbers)
    elif kind in ("date", "datetime"):
        days = [_as_day(clause.column, v) for v in values]
        result = _compare(series.dt.normalize(), clause.op, days)
    else:
        if clause.op not in _LABEL_OPS:
            raise _invalid(f"'{clause.op}' does not apply to the {kind} column {clause.column!r}; use eq, ne or in.")
        labels = series.map(lambda v: None if v is None else value_label(v, kind)).astype(object)
        result = _compare(labels, clause.op, [str(v) for v in values])
    return (result & present).astype(bool)


def apply_filters(typed: TypedTable, clauses: list[FilterClause]) -> TypedTable:
    if not clauses:
        return typed
    mask = pd.Series(True, index=typed.frame.index)
    for clause in clauses:
        mask &= _mask(typed, clause)
    return TypedTable(
        frame=typed.frame[mask],
        typing=typed.typing,
        overridden=typed.overridden,
        derived=typed.derived,
        calculated=typed.calculated,
        formula_pairs=typed.formula_pairs,
    )
