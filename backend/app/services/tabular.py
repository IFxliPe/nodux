"""Load any CSV or XLSX file into a string-only pandas frame.

This is the entry point of the generic explorer. Every cell becomes a
stripped string or None (blank), and every column gets a unique name.
Typing happens later (typing_rules.py), on this frame. Nothing is written
to disk and no cell is ever evaluated.
"""

import io
import itertools
import zipfile
from dataclasses import dataclass, field
from datetime import date, datetime, time
from typing import Literal

import numpy as np
import pandas as pd
import python_calamine

from app.core.errors import AppError
from app.schemas.explore import Notice
from app.services.csv_validation import DELIMITERS, UploadLimits, decode_csv_bytes, detect_delimiter, parse_csv
from app.services.messy import HEADER_SCAN_ROWS, drop_empty_columns, drop_total_rows, find_header
from app.services.xlsx_parts import SheetScan, scan_sheet, sheet_paths

TEXT_EXTENSIONS = (".csv", ".tsv", ".txt")
XLSX_EXTENSIONS = (".xlsx", ".xlsm")  # same format; the macros of .xlsm are never run
UNSUPPORTED_FILE = (
    f"Only {', '.join(TEXT_EXTENSIONS + XLSX_EXTENSIONS)} files are accepted. "
    "For an .xls, .xlsb or .ods file, open it and save it as .xlsx."
)
MAX_CELL_CHARS = 1000
MAX_XLSX_ENTRIES = 2000
# A workbook may expand to at most this many times the upload size limit.
XLSX_EXPANSION = 10


@dataclass(frozen=True)
class TableLimits:
    max_bytes: int
    max_rows: int
    max_columns: int
    max_cells: int
    # Workbooks keep a lower budget than CSV: every cell is a Python object
    # before it becomes text, and the zip must be expanded in memory.
    max_xlsx_cells: int = 300_000


@dataclass(frozen=True)
class LoadedTable:
    frame: pd.DataFrame  # dtype=object, every cell str or None, unique column names
    file_type: Literal["csv", "xlsx"]
    sheets: list[str] = field(default_factory=list)  # [] for csv
    sheet: str | None = None
    notices: list[Notice] = field(default_factory=list)


def unique_headers(header: list[str]) -> tuple[list[str], list[Notice]]:
    """Name empty headers `column_<position>` and suffix repeats `_2`, `_3`, ...

    Returns (names, notices). Each renamed column adds one notice.
    """
    taken = {name for name in header if name}
    seen: set[str] = set()
    names: list[str] = []
    notices: list[Notice] = []
    for position, raw in enumerate(header, start=1):
        if not raw:
            name = f"column_{position}"
            suffix = 2
            while name in taken or name in seen:
                name = f"column_{position}_{suffix}"
                suffix += 1
            notices.append(Notice(
                code="column_unnamed", params={"position": position, "name": name},
                message=f"Column {position} had no name; it is called '{name}'.",
            ))
        elif raw in seen:
            suffix = 2
            name = f"{raw}_{suffix}"
            while name in taken or name in seen:
                suffix += 1
                name = f"{raw}_{suffix}"
            notices.append(Notice(
                code="column_renamed", params={"position": position, "raw": raw, "name": name},
                message=f"Column {position} repeats the name '{raw}'; it is called '{name}'.",
            ))
        else:
            name = raw
        seen.add(name)
        names.append(name)
    return names, notices


def load_table(raw: bytes, filename: str, limits: TableLimits, sheet: str | None = None) -> LoadedTable:
    lower = filename.lower()
    if lower.endswith(TEXT_EXTENSIONS):
        return _load_csv(raw, limits)
    if lower.endswith(XLSX_EXTENSIONS):
        return _load_xlsx(raw, limits, sheet)
    raise AppError(415, "unsupported_file_type", UNSUPPORTED_FILE)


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


def _clean_column(cells: tuple[str | None, ...]) -> tuple[np.ndarray, int]:
    """Strip every cell, blank -> None, cut cells longer than MAX_CELL_CHARS.

    Works on distinct values (a column repeats a lot) and maps back by code.
    Returns (object array, number of cells that were cut).
    """
    codes, distinct = pd.factorize(np.array(cells, dtype=object))
    cleaned: list[str | None] = []
    cut = np.zeros(len(distinct) + 1, dtype=bool)
    for i, value in enumerate(distinct.tolist()):
        text = value.strip()
        if len(text) > MAX_CELL_CHARS:
            cut[i] = True
            text = text[:MAX_CELL_CHARS]
        cleaned.append(text or None)
    cleaned.append(None)  # code -1 (a None cell) reads the last slot
    truncated = int(cut[codes].sum()) if cut.any() else 0
    return np.array(cleaned, dtype=object)[codes], truncated


def _messy_notices(title_rows: int, total_rows: int, empty_columns: int) -> list[Notice]:
    notices: list[Notice] = []
    if title_rows:
        notices.append(Notice(
            code="title_rows_skipped", params={"count": title_rows},
            message=f"{title_rows:,} row(s) above the header were skipped (titles or notes).",
        ))
    if total_rows:
        notices.append(Notice(
            code="total_rows_dropped", params={"count": total_rows},
            message=f"{total_rows:,} total row(s) at the bottom were dropped so they are not counted twice.",
        ))
    if empty_columns:
        notices.append(Notice(
            code="empty_columns_dropped", params={"count": empty_columns},
            message=f"{empty_columns:,} empty column(s) without a name were dropped.",
        ))
    return notices


def _build_frame(
    header: list[str], rows: list[list[str | None]], limits: TableLimits, notices: list[Notice]
) -> pd.DataFrame:
    """Shared tail of the CSV and XLSX paths: names, limits, cell cleaning."""
    names, rename_notices = unique_headers([(name or "").strip() for name in header])
    notices.extend(rename_notices)
    _check_shape(len(names), len(rows), limits)
    width = len(names)
    padded = [row if len(row) == width else [*row, *([None] * (width - len(row)))] for row in rows]
    columns: dict[str, np.ndarray] = {}
    truncated = 0
    for name, cells in zip(names, zip(*padded)):
        columns[name], cut = _clean_column(cells)
        truncated += cut
    if truncated:
        notices.append(Notice(
            code="cells_truncated", params={"count": truncated, "max": MAX_CELL_CHARS},
            message=f"{truncated:,} cell(s) were longer than {MAX_CELL_CHARS} characters and were cut.",
        ))
    return pd.DataFrame(columns, columns=names, dtype=object)


# ---------------------------------------------------------------- csv


# A reading is trusted when this share of its rows has a cell for every column.
FULL_ROWS_DOUBT = 0.5
FULL_ROWS_CLEAN = 0.9


def _load_csv(raw: bytes, limits: TableLimits) -> LoadedTable:
    """Read with the separator of the first line. When that fails, or leaves
    most rows short (a title line can hide the real separator), try the others,
    most frequent first. Another separator must split nearly every row into all
    its columns, so punctuation inside free text never passes for one."""
    text, _encoding = decode_csv_bytes(raw)
    first = detect_delimiter(text)
    failure: AppError | None = None
    table: LoadedTable | None = None
    try:
        table, full = _read_csv(text, first, limits)
        if full >= FULL_ROWS_DOUBT:
            return table
    except AppError as error:
        if error.code not in ("ragged_row", "single_column"):
            raise
        failure = error
    counts = {d: text.count(d) for d in DELIMITERS if d != first}
    for delimiter in sorted((d for d in counts if counts[d]), key=lambda d: -counts[d]):
        try:
            other, full = _read_csv(text, delimiter, limits)
        except AppError:
            continue
        if full >= FULL_ROWS_CLEAN:
            return other
    if table is None:
        raise failure
    return table


def _read_csv(text: str, delimiter: str, limits: TableLimits) -> tuple[LoadedTable, float]:
    """(table, share of data rows with a cell for every column)."""
    upload_limits = UploadLimits(max_bytes=limits.max_bytes, max_rows=limits.max_rows, max_columns=limits.max_columns)
    parsed = parse_csv(text, delimiter, upload_limits, check_header=False)
    # parse_csv skips blank lines, so header + rows are the non-blank rows.
    head = find_header([parsed.header, *parsed.rows[: HEADER_SCAN_ROWS - 1]])
    if head == 0:
        header, rows, lines = parsed.header, parsed.rows, parsed.lines
    else:
        header, rows, lines = parsed.rows[head - 1], parsed.rows[head:], parsed.lines[head:]
        if not rows:
            raise AppError(422, "no_data_rows", "The file has a header row but no data rows.")
    width = len(header)
    # Check the width before touching rows, so a huge header fails fast.
    if width > limits.max_columns:
        _check_shape(width, len(rows), limits)
    for row, line in zip(rows, lines):
        if len(row) > width:
            raise AppError(
                422, "ragged_row",
                f"Line {line} has {len(row)} cells but the header has {width}.",
            )
    full = sum(len(row) == width for row in rows) / len(rows)
    rows, total_rows = drop_total_rows(rows)
    header, rows, empty_columns = drop_empty_columns(list(header), rows)
    notices = _messy_notices(head, total_rows, empty_columns)
    frame = _build_frame([name or "" for name in header], rows, limits, notices)
    return LoadedTable(frame=frame, file_type="csv", notices=notices), full


# ---------------------------------------------------------------- xlsx


def check_xlsx_archive(raw: bytes, max_uncompressed: int, max_entries: int = MAX_XLSX_ENTRIES) -> None:
    """Reject a workbook before opening it if its zip would expand too much.

    An .xlsx file is a zip archive. A small archive can declare gigabytes of
    content (a "zip bomb"), so the declared sizes are checked first.
    """
    try:
        with zipfile.ZipFile(io.BytesIO(raw)) as archive:
            entries = archive.infolist()
    except zipfile.BadZipFile:
        raise AppError(422, "invalid_xlsx", "The file is not a valid .xlsx workbook.") from None
    if len(entries) > max_entries:
        raise AppError(413, "xlsx_too_large", f"The workbook has more than {max_entries:,} internal parts.")
    if sum(entry.file_size for entry in entries) > max_uncompressed:
        raise AppError(
            413, "xlsx_too_large",
            "The workbook expands to too much data. Save the sheet you need as CSV and upload it.",
        )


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
    """Convert a row and drop its trailing empty cells.

    Text and float cells (nearly all of a sheet) are converted inline, with
    the same rules as _xlsx_cell; every other type goes through it.
    """
    cells = [
        (value or None) if type(value) is str
        else (str(int(value)) if value.is_integer() and -1e15 < value < 1e15 else repr(value))
        if type(value) is float
        else _xlsx_cell(value)
        for value in row
    ]
    while cells and (cells[-1] is None or not cells[-1].strip()):
        cells.pop()
    return cells


def _default_sheet(sizes: dict[str, tuple[int, int]], data_sheets: list[str], limits: TableLimits) -> str:
    """The first sheet with cells, unless it has a single column (a read-me
    page, a title): then the biggest table, preferring one that fits the
    .xlsx cell cap. `sizes` maps a sheet to its (rows, columns)."""
    first = data_sheets[0]
    if sizes[first][1] >= 2:
        return first
    tables: list[tuple[int, str]] = []
    for name in data_sheets[1:]:
        rows, columns = sizes[name]
        if columns >= 2:
            tables.append((max(0, rows - 1) * columns, name))
    fitting = [t for t in tables if t[0] <= limits.max_xlsx_cells]
    pool = fitting or tables
    if not pool:
        return first
    # biggest first; on a tie the earlier sheet wins
    return max(pool, key=lambda t: (t[0], -data_sheets.index(t[1])))[1]


def _blank_notices(raw: bytes, sheet: str) -> list[Notice]:
    """Explain blanks that are not really empty: formulas saved without a
    result and cells holding an Excel error. Both are read as blank."""
    try:
        with zipfile.ZipFile(io.BytesIO(raw)) as archive:
            path = sheet_paths(archive).get(sheet)
            scan = scan_sheet(archive, path) if path else SheetScan(0, 0)
    except Exception:  # a broken part only loses the explanation, never the table
        return []
    notices: list[Notice] = []
    if scan.uncached_formulas:
        notices.append(Notice(
            code="uncached_formulas", params={"count": scan.uncached_formulas},
            message=(
                f"{scan.uncached_formulas:,} formula cell(s) have no saved result and were read as blank. "
                "Open the file in Excel, save it, and upload it again."
            ),
        ))
    if scan.error_cells:
        notices.append(Notice(
            code="excel_errors", params={"count": scan.error_cells},
            message=f"{scan.error_cells:,} cell(s) hold an Excel error (#DIV/0!, #N/A, ...) and were read as blank.",
        ))
    return notices


def _load_xlsx(raw: bytes, limits: TableLimits, sheet: str | None) -> LoadedTable:
    check_xlsx_archive(raw, max_uncompressed=XLSX_EXPANSION * limits.max_bytes)
    try:
        workbook = python_calamine.CalamineWorkbook.from_filelike(io.BytesIO(raw))
    except (python_calamine.CalamineError, zipfile.BadZipFile):
        raise AppError(422, "invalid_xlsx", "The file is not a valid .xlsx workbook.") from None
    sheets = list(workbook.sheet_names)
    # Chart sheets have no cells; by default read the first table-like sheet.
    data_sheets = [
        meta.name for meta in workbook.sheets_metadata
        if meta.typ == python_calamine.SheetTypeEnum.WorkSheet
    ]
    loaded: dict[str, object] = {}

    def open_sheet(name: str):
        if name not in loaded:
            try:
                loaded[name] = workbook.get_sheet_by_name(name)
            except python_calamine.CalamineError:
                raise AppError(422, "invalid_xlsx", f"The sheet '{name}' could not be read.") from None
        return loaded[name]

    if sheet is None:
        if not data_sheets:
            raise AppError(422, "not_a_data_sheet", "The workbook has no sheet with cells, only charts.")
        sizes: dict[str, tuple[int, int]] = {}
        for name in data_sheets:
            if name != data_sheets[0] and sizes.get(data_sheets[0], (0, 2))[1] >= 2:
                break
            opened = open_sheet(name)
            sizes[name] = (opened.height, opened.width)
        sheet = _default_sheet(sizes, data_sheets, limits)
    elif sheet not in sheets:
        raise AppError(
            422, "unknown_sheet",
            f"The workbook has no sheet named '{sheet}'. Sheets: {', '.join(sheets)}.",
        )
    elif sheet not in data_sheets:
        raise AppError(422, "not_a_data_sheet", f"The sheet '{sheet}' holds a chart, not cells.")
    try:
        values = open_sheet(sheet).to_python(skip_empty_area=False)
    except python_calamine.CalamineError:
        raise AppError(422, "invalid_xlsx", f"The sheet '{sheet}' could not be read.") from None

    # Blank rows are skipped everywhere (also leading rows before the header).
    non_blank = (cells for cells in map(_trim, values) if cells)
    first_rows: list[list[str | None]] = []
    for cells in non_blank:
        first_rows.append(cells)
        if len(first_rows) >= HEADER_SCAN_ROWS:
            break
    if not first_rows:
        raise AppError(422, "empty_file", "The sheet is empty.")
    head = find_header(first_rows)
    header: list[str | None] = first_rows[head]
    rows: list[list[str | None]] = []
    for cells in itertools.chain(first_rows[head + 1 :], non_blank):
        if (len(rows) + 1) * len(header) > limits.max_xlsx_cells:
            raise AppError(
                413, "too_many_cells",
                f"The sheet has more than {limits.max_xlsx_cells:,} cells (rows x columns), the limit "
                "for .xlsx files. Save the sheet as CSV (limit "
                f"{limits.max_cells:,} cells) and upload that instead.",
            )
        if len(rows) >= limits.max_rows:
            raise AppError(
                413, "too_many_rows",
                f"The sheet has more than {limits.max_rows:,} data rows. Split it into smaller files.",
            )
        rows.append(cells)

    rows, total_rows = drop_total_rows(rows)
    width = max([len(header), *(len(row) for row in rows)])
    header, rows, empty_columns = drop_empty_columns(header + [None] * (width - len(header)), rows)
    width = len(header)
    if width < 2:
        raise AppError(
            422, "single_column_sheet",
            f"The sheet '{sheet}' has only one column. Pick a sheet with a table: a header row and several columns.",
        )
    if width > limits.max_columns:
        _check_shape(width, len(rows), limits)

    notices = _messy_notices(head, total_rows, empty_columns)
    has_blank = any(cell is None for row in rows for cell in row) or any(len(row) < width for row in rows)
    if has_blank:
        notices.extend(_blank_notices(raw, sheet))
    frame = _build_frame([cell or "" for cell in header], rows, limits, notices)
    return LoadedTable(frame=frame, file_type="xlsx", sheets=sheets, sheet=sheet, notices=notices)
