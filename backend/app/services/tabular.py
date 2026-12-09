"""Load any CSV or XLSX file into a string-only pandas frame.

This is the entry point of the generic explorer. Every cell becomes a
stripped string or None (blank), and every column gets a unique name.
Typing happens later (typing_rules.py), on this frame. Nothing is written
to disk and no cell is ever evaluated.
"""

from dataclasses import dataclass, field
from typing import Literal

import pandas as pd

from app.core.errors import AppError
from app.services.csv_validation import UploadLimits, decode_csv_bytes, detect_delimiter, parse_csv

MAX_CELL_CHARS = 1000


@dataclass(frozen=True)
class TableLimits:
    max_bytes: int
    max_rows: int
    max_columns: int
    max_cells: int


@dataclass(frozen=True)
class LoadedTable:
    frame: pd.DataFrame  # dtype=object, every cell str or None, unique column names
    file_type: Literal["csv", "xlsx"]
    sheets: list[str] = field(default_factory=list)  # [] for csv
    sheet: str | None = None
    notices: list[str] = field(default_factory=list)


def unique_headers(header: list[str]) -> tuple[list[str], list[str]]:
    """Name empty headers `column_<position>` and suffix repeats `_2`, `_3`, ...

    Returns (names, notices). Each renamed column adds one notice.
    """
    taken = {name for name in header if name}
    seen: set[str] = set()
    names: list[str] = []
    notices: list[str] = []
    for position, raw in enumerate(header, start=1):
        if not raw:
            name = f"column_{position}"
            suffix = 2
            while name in taken or name in seen:
                name = f"column_{position}_{suffix}"
                suffix += 1
            notices.append(f"Column {position} had no name; it is called '{name}'.")
        elif raw in seen:
            suffix = 2
            name = f"{raw}_{suffix}"
            while name in taken or name in seen:
                suffix += 1
                name = f"{raw}_{suffix}"
            notices.append(f"Column {position} repeats the name '{raw}'; it is called '{name}'.")
        else:
            name = raw
        seen.add(name)
        names.append(name)
    return names, notices


def load_table(raw: bytes, filename: str, limits: TableLimits, sheet: str | None = None) -> LoadedTable:
    lower = filename.lower()
    if lower.endswith(".csv"):
        return _load_csv(raw, limits)
    if lower.endswith(".xlsx"):
        return _load_xlsx(raw, limits, sheet)
    raise AppError(415, "unsupported_file_type", "Only .csv and .xlsx files are accepted.")


# ---------------------------------------------------------------- shared


def _check_shape(columns: int, rows: int, limits: TableLimits) -> None:
    if columns > limits.max_columns:
        raise AppError(
            422, "too_many_columns",
            f"The file has {columns} columns; the limit is {limits.max_columns}.",
        )
    if columns < 2:
        raise AppError(
            422, "single_column",
            "Only one column was found. Use a comma, semicolon or tab between columns.",
        )
    if rows == 0:
        raise AppError(422, "no_data_rows", "The file has a header row but no data rows.")
    if rows * columns > limits.max_cells:
        raise AppError(
            413, "too_many_cells",
            f"The file has {rows * columns:,} cells (rows x columns); the limit is {limits.max_cells:,}.",
        )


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


def _build_frame(
    header: list[str], rows: list[list[str | None]], limits: TableLimits, notices: list[str]
) -> pd.DataFrame:
    """Shared tail of the CSV and XLSX paths: names, limits, cell cleaning."""
    names, rename_notices = unique_headers([(name or "").strip() for name in header])
    notices.extend(rename_notices)
    _check_shape(len(names), len(rows), limits)
    truncated = [0]
    width = len(names)
    cleaned = [
        [_clean_cell(cell, truncated) for cell in row] + [None] * (width - len(row))
        for row in rows
    ]
    if truncated[0]:
        notices.append(
            f"{truncated[0]:,} cell(s) were longer than {MAX_CELL_CHARS} characters and were cut."
        )
    return pd.DataFrame(cleaned, columns=names, dtype=object)


# ---------------------------------------------------------------- csv


def _load_csv(raw: bytes, limits: TableLimits) -> LoadedTable:
    text, _encoding = decode_csv_bytes(raw)
    delimiter = detect_delimiter(text)
    upload_limits = UploadLimits(max_bytes=limits.max_bytes, max_rows=limits.max_rows, max_columns=limits.max_columns)
    parsed = parse_csv(text, delimiter, upload_limits, check_header=False)
    width = len(parsed.header)
    # Check the width before touching rows, so a huge header fails fast.
    if width > limits.max_columns:
        _check_shape(width, len(parsed.rows), limits)
    for row, line in zip(parsed.rows, parsed.lines):
        if len(row) > width:
            raise AppError(
                422, "ragged_row",
                f"Line {line} has {len(row)} cells but the header has {width}.",
            )
    notices: list[str] = []
    frame = _build_frame(parsed.header, parsed.rows, limits, notices)
    return LoadedTable(frame=frame, file_type="csv", notices=notices)


# ---------------------------------------------------------------- xlsx


def _load_xlsx(raw: bytes, limits: TableLimits, sheet: str | None) -> LoadedTable:
    raise AppError(415, "unsupported_file_type", "XLSX files are not supported yet.")
