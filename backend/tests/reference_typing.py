"""Frozen 2026-12-14 reference, do not edit.

Verbatim copy of the per-value typing and loading helpers as they were
before M15c vectorised them (app/services/typing_rules.py and
app/services/tabular.py). tests/test_typing_golden.py checks the live
versions against these on random and edge inputs.
"""

import re
from datetime import date, datetime, time

import numpy as np
import pandas as pd

NULL_MARKERS: frozenset[str] = frozenset({"", "na", "n/a", "null", "none", "-", "—", "nan", "#n/a"})
MAX_CELL_CHARS = 1000

_CURRENCY = re.compile(r"[$€£¥\s  ]")
_PLAIN = re.compile(r"^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$")
_GROUPED = {
    ",": re.compile(r"^[+-]?\d{1,3}(,\d{3})+$"),
    ".": re.compile(r"^[+-]?\d{1,3}(\.\d{3})+$"),
}


def _is_missing(value: object) -> bool:
    return value is None or (isinstance(value, float) and np.isnan(value)) or str(value).strip().lower() in NULL_MARKERS


def _missing_mask(values: pd.Series) -> pd.Series:
    markers = [u for u in pd.unique(values) if u is not None and _is_missing(u)]
    return (values.isna() | values.isin(markers)).astype(bool)


def _vote_separator(present: pd.Series) -> str:
    """Majority vote over rows (each distinct value weighted by its count)."""
    votes = {".": 0, ",": 0}
    for raw, weight in present.value_counts().items():
        text = _CURRENCY.sub("", raw).rstrip("%")
        if "." in text and "," in text:
            votes["." if text.rfind(".") > text.rfind(",") else ","] += weight
        elif "," in text:
            if not _GROUPED[","].match(text):
                votes[","] += weight
        elif "." in text:
            if not _GROUPED["."].match(text):
                votes["."] += weight
    return "," if votes[","] > votes["."] else "."


def _parse_number(raw: str, separator: str) -> tuple[float | None, bool]:
    """Return (value or None, had_marker). Marker = currency symbol or %."""
    stripped = _CURRENCY.sub("", raw)
    marker = any(symbol in raw for symbol in "$€£¥")
    if stripped.endswith("%"):
        stripped = stripped[:-1]
        marker = True
    thousands = "," if separator == "." else "."
    if thousands in stripped:
        whole, _, fraction = stripped.partition(separator)
        if not _GROUPED[thousands].match(whole):
            return None, marker
        stripped = whole.replace(thousands, "") + (separator + fraction if separator in stripped else "")
    if separator == ",":
        stripped = stripped.replace(",", ".")
    if not _PLAIN.match(stripped):
        return None, marker
    value = float(stripped)
    if not np.isfinite(value):
        return None, marker
    return value, marker


def _numbers(present: pd.Series, separator: str) -> tuple[pd.Series, bool]:
    """Parse every present value; returns (float series with NaN, any_marker)."""
    lookup: dict[str, float] = {}
    any_marker = False
    for raw in pd.unique(present):
        value, marker = _parse_number(raw, separator)
        any_marker = any_marker or marker
        lookup[raw] = np.nan if value is None else value
    return present.map(lookup).astype("float64"), any_marker


def _clean_cell(value: str | None, counter: list[int]) -> str | None:
    if value is None:
        return None
    text = value.strip()
    if not text:
        return None
    if len(text) > MAX_CELL_CHARS:
        counter[0] += 1
        return text[:MAX_CELL_CHARS]
    return text


def _xlsx_cell(value: object) -> str | None:
    # Text and numbers are most cells, so they are checked first.
    kind = type(value)
    if kind is str:
        # calamine gives "" for an empty cell, an error cell or a formula
        # without a saved result
        return value or None
    if kind is float:
        return str(int(value)) if value.is_integer() and abs(value) < 1e15 else repr(value)
    if value is None:
        return None
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, int):
        return str(value)
    if isinstance(value, float):
        return str(int(value)) if value.is_integer() and abs(value) < 1e15 else repr(value)
    if isinstance(value, datetime):
        if value.time() == time(0, 0):
            return value.date().isoformat()
        return value.isoformat()
    if isinstance(value, (date, time)):
        return value.isoformat()
    return str(value)


def _trim(row: tuple[object, ...]) -> list[str | None]:
    """Convert a row and drop its trailing empty cells."""
    cells = [_xlsx_cell(value) for value in row]
    while cells and (cells[-1] is None or not cells[-1].strip()):
        cells.pop()
    return cells
