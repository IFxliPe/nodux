"""Clean the raw rows of real-life exports before the frame is built.

Shared by the CSV and XLSX loaders (tabular.py). Three fixes, each one
reported to the user as a coded notice:

- title rows above the header ("Survey 2024", "Source: ...") are skipped;
- totals rows at the bottom ("Total", "Somme", ...) are dropped so they are
  not counted twice;
- columns with no name and no value are dropped.

Every rule is strict: a clean file (header on its first row, no totals, no
empty unnamed column) comes out unchanged.
"""

import re
from collections.abc import Sequence

from app.services.typing_rules import _fold

HEADER_SCAN_ROWS = 20
HEADER_LOOKAHEAD = 5
HEADER_MIN_SHARE = 0.6
TITLE_MAX_SHARE = 0.2
MAX_TOTAL_ROWS = 3

_SPACES = re.compile(r"[\s  ]+")
_NUMERIC = re.compile(r"^[-+]?(\d+([.,]\d{3})*([.,]\d+)?|[.,]\d+)%?$")
# A date is a value, not a column name ("Source: ..., 2024-01-01" is a note).
_DATE = re.compile(r"^(\d{4}-\d{1,2}-\d{1,2}|\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4})([ T]\d{1,2}:\d{2}(:\d{2})?)?$")
_TOTAL = re.compile(r"^(grand total|totales|totaux|total|somme|suma|sum)\b")

Row = Sequence[str | None]


def _filled(cell: str | None) -> bool:
    return cell is not None and cell.strip() != ""


def looks_numeric(text: str) -> bool:
    return bool(_NUMERIC.match(_SPACES.sub("", text)))


def _value_like(text: str) -> bool:
    return looks_numeric(text) or bool(_DATE.match(text.strip()))


def _filled_count(row: Row) -> int:
    return sum(1 for cell in row if _filled(cell))


def _span(row: Row) -> int:
    """Last filled index + 1 (0 for a row with nothing in it)."""
    for index in range(len(row) - 1, -1, -1):
        if _filled(row[index]):
            return index + 1
    return 0


def find_header(rows: Sequence[Row]) -> int:
    """Index of the header row among the first rows (callers pass non-blank rows).

    Row i is a header when it has >= 2 filled cells covering >= 60 % of the
    width of the rows that follow, more than half of them are text (not
    numbers or dates), and a row with >= 2 filled cells follows it. Rows
    above it are skipped only when each one looks like a title (few filled
    cells); otherwise row 0 stays the header, as before.
    """
    scan = rows[:HEADER_SCAN_ROWS]
    for i, row in enumerate(scan):
        filled = [cell for cell in row if _filled(cell)]
        following = rows[i + 1 : i + 1 + HEADER_LOOKAHEAD]
        if len(filled) < 2 or not following or _filled_count(following[0]) < 2:
            continue
        width = max(_span(r) for r in following)
        if len(filled) < HEADER_MIN_SHARE * width:
            continue
        text = sum(1 for cell in filled if not _value_like(cell))
        if text * 2 <= len(filled):
            continue
        limit = max(2, TITLE_MAX_SHARE * width)
        if all(_filled_count(above) <= limit for above in scan[:i]):
            return i
        return 0
    return 0


def _is_total_row(row: Row) -> bool:
    label = next((cell for cell in row if _filled(cell) and not looks_numeric(cell)), None)
    if label is None or not _TOTAL.match(_fold(label)):
        return False
    return any(_filled(cell) and looks_numeric(cell) for cell in row)


def drop_total_rows(rows: list[list[str | None]]) -> tuple[list[list[str | None]], int]:
    """Drop up to 3 totals rows at the bottom. The first data row always stays."""
    end = len(rows)
    while end > 1 and len(rows) - end < MAX_TOTAL_ROWS and _is_total_row(rows[end - 1]):
        end -= 1
    return rows[:end], len(rows) - end


def drop_empty_columns(
    header: list[str | None], rows: list[list[str | None]]
) -> tuple[list[str | None], list[list[str | None]], int]:
    """Drop columns with an empty header and no value (rows may be shorter)."""
    empty = [j for j, name in enumerate(header) if not _filled(name)]
    if not empty:
        return header, rows, 0
    used = set()
    for row in rows:
        for j in empty:
            if j < len(row) and _filled(row[j]):
                used.add(j)
    drop = set(empty) - used
    if not drop:
        return header, rows, 0
    keep_header = [name for j, name in enumerate(header) if j not in drop]
    keep_rows = [[cell for j, cell in enumerate(row) if j not in drop] for row in rows]
    return keep_header, keep_rows, len(drop)
