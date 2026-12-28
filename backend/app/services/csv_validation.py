"""CSV dataset validation.

Pure functions: bytes in, a validation report out. No file is written to
disk and no value is ever evaluated, so a cell such as "=1+1" stays plain
text (it is reported as a warning because spreadsheet programs would run it).

File-level problems (empty, binary, malformed, too large) raise AppError.
Row-level problems are collected as issues: every data row is counted as
valid or invalid, so no row is dropped silently.
"""

import csv
import io
import re
from collections import Counter
from dataclasses import dataclass
from datetime import date
from decimal import Decimal

from app.core.errors import AppError
from app.schemas.datasets import (
    ColumnProfile,
    ColumnType,
    DatasetValidationResponse,
    FieldInfo,
    FileInfo,
    QualityReport,
    RowIssue,
)
from app.services.dataset_schema import (
    FIELDS,
    FIELDS_BY_NAME,
    REQUIRED_FIELDS,
    FieldSpec,
    normalize_header,
)

PREVIEW_ROWS = 20
MAX_ISSUES = 200
MAX_CELL_PREVIEW = 200
MAX_VALUE_ECHO = 40
DELIMITERS = (",", ";", "\t", "|")
# Characters that make spreadsheet programs treat a cell as a formula.
FORMULA_PREFIXES = ("=", "+", "-", "@")

_INTEGER_RE = re.compile(r"^[+-]?\d+$")
_DECIMAL_RE = re.compile(r"^[+-]?(\d+(\.\d*)?|\.\d+)$")
_DECIMAL_COMMA_RE = re.compile(r"^[+-]?\d+,\d+$")
_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


@dataclass(frozen=True)
class UploadLimits:
    max_bytes: int
    max_rows: int
    max_columns: int


# ---------------------------------------------------------------- decoding


def decode_csv_bytes(raw: bytes) -> tuple[str, str]:
    """Return (text, encoding). UTF-16 when the file starts with its mark (Excel
    "Unicode text"), else UTF-8, then Windows-1252 (Excel on Windows)."""
    if not raw.strip():
        raise AppError(422, "empty_file", "The file is empty.")
    if raw.startswith((b"\xff\xfe", b"\xfe\xff")):
        try:
            return raw.decode("utf-16"), "utf-16"
        except UnicodeDecodeError:
            raise AppError(
                415, "unsupported_encoding",
                "The file starts like UTF-16 but could not be read. Save it as 'CSV UTF-8' and upload it again.",
            ) from None
    if b"\x00" in raw:
        raise AppError(415, "binary_file", "The file is not a text CSV file.")
    try:
        return raw.decode("utf-8-sig"), "utf-8"
    except UnicodeDecodeError:
        pass
    try:
        return raw.decode("cp1252"), "windows-1252"
    except UnicodeDecodeError:
        raise AppError(
            415, "unsupported_encoding",
            "The file encoding is not supported. Save it as 'CSV UTF-8' and upload it again.",
        ) from None


def detect_delimiter(text: str) -> str:
    """Pick the delimiter that appears most often in the first line."""
    first_line = text.lstrip("\r\n").split("\n", 1)[0]
    counts = {d: first_line.count(d) for d in DELIMITERS}
    best = max(DELIMITERS, key=lambda d: counts[d])
    return best if counts[best] > 0 else ","


# ---------------------------------------------------------------- parsing


@dataclass
class ParsedCsv:
    header: list[str]
    rows: list[list[str]]
    lines: list[int]  # starting line of each row
    blank_lines: int


def parse_csv(text: str, delimiter: str, limits: UploadLimits, check_header: bool = True) -> ParsedCsv:
    reader = csv.reader(io.StringIO(text, newline=""), delimiter=delimiter, strict=True)
    header: list[str] | None = None
    rows: list[list[str]] = []
    lines: list[int] = []
    blank_lines = 0
    previous_end = 0
    try:
        for record in reader:
            start_line = previous_end + 1
            previous_end = reader.line_num
            if not record or all(not cell.strip() for cell in record):
                if header is not None:
                    blank_lines += 1
                continue
            if header is None:
                header = [cell.strip() for cell in record]
                continue
            if len(rows) >= limits.max_rows:
                raise AppError(
                    413, "too_many_rows",
                    f"The file has more than {limits.max_rows:,} data rows. Split it into smaller files.",
                )
            rows.append(record)
            lines.append(start_line)
    except csv.Error:
        raise AppError(
            422, "malformed_csv",
            f"The file could not be read as CSV near line {reader.line_num}. "
            "Check for a quote character that is opened but never closed.",
        ) from None

    if header is None:
        raise AppError(422, "empty_file", "The file is empty.")
    if check_header:
        _check_header(header, limits)
    if not rows:
        raise AppError(422, "no_data_rows", "The file has a header row but no data rows.")
    return ParsedCsv(header=header, rows=rows, lines=lines, blank_lines=blank_lines)


def _check_header(header: list[str], limits: UploadLimits) -> None:
    if len(header) > limits.max_columns:
        raise AppError(
            422, "too_many_columns",
            f"The file has {len(header)} columns; the limit is {limits.max_columns}.",
        )
    if len(header) < 2:
        raise AppError(
            422, "single_column",
            "Only one column was found. Use a comma, semicolon or tab between columns.",
        )
    for position, name in enumerate(header, start=1):
        if not name:
            raise AppError(422, "empty_column_name", f"Column {position} has no name in the header row.")
    duplicates = sorted(name for name, count in Counter(header).items() if count > 1)
    if duplicates:
        raise AppError(
            422, "duplicate_column_names",
            f"Column names must be unique. Repeated: {', '.join(duplicates)}.",
        )


# ---------------------------------------------------------------- mapping


def detect_mapping(header: list[str]) -> dict[str, str | None]:
    """Match columns to fields by name. Each column is used at most once."""
    normalized = {column: normalize_header(column) for column in header}
    used: set[str] = set()
    mapping: dict[str, str | None] = {}
    for spec in FIELDS:
        mapping[spec.name] = None
        for alias in spec.aliases:
            match = next(
                (c for c in header if c not in used and normalized[c] == alias),
                None,
            )
            if match is not None:
                mapping[spec.name] = match
                used.add(match)
                break
    return mapping


def check_manual_mapping(manual: dict[str, str | None], header: list[str]) -> dict[str, str | None]:
    unknown_fields = sorted(set(manual) - set(FIELDS_BY_NAME))
    if unknown_fields:
        raise AppError(422, "invalid_mapping", f"Unknown field(s) in the mapping: {', '.join(unknown_fields)}.")
    mapping: dict[str, str | None] = {spec.name: manual.get(spec.name) or None for spec in FIELDS}
    columns = [column for column in mapping.values() if column is not None]
    missing = sorted({column for column in columns if column not in header})
    if missing:
        raise AppError(422, "invalid_mapping", f"Column(s) not found in the file: {', '.join(missing)}.")
    repeated = sorted(column for column, count in Counter(columns).items() if count > 1)
    if repeated:
        raise AppError(
            422, "invalid_mapping",
            f"Each column can be mapped to one field only. Repeated: {', '.join(repeated)}.",
        )
    return mapping


# ---------------------------------------------------------------- values


def _echo(value: str) -> str:
    return value if len(value) <= MAX_VALUE_ECHO else value[:MAX_VALUE_ECHO] + "..."


def check_value(spec: FieldSpec, value: str) -> tuple[str, str] | None:
    """Return (code, message) when the value is not valid for the field."""
    if value == "":
        if spec.required:
            return "missing_value", f"{spec.label} is required but empty."
        return None
    if spec.kind == "date":
        if not _DATE_RE.match(value):
            return "invalid_date", f"'{_echo(value)}' is not a date in YYYY-MM-DD format."
        try:
            date.fromisoformat(value)
        except ValueError:
            return "invalid_date", f"'{_echo(value)}' is not a real calendar date."
        return None
    if spec.kind == "integer":
        if not _INTEGER_RE.match(value):
            return "invalid_integer", f"'{_echo(value)}' is not a whole number."
        number: Decimal = Decimal(value)
    elif spec.kind == "decimal":
        if _DECIMAL_COMMA_RE.match(value):
            return "invalid_decimal", f"'{_echo(value)}' uses a comma. Use a dot as the decimal separator."
        if not _DECIMAL_RE.match(value):
            return "invalid_decimal", f"'{_echo(value)}' is not a number."
        number = Decimal(value)
    else:
        return None
    if spec.min_value is not None and number < spec.min_value:
        return "out_of_range", f"{spec.label} must be at least {spec.min_value}; got {_echo(value)}."
    if spec.max_value is not None and number > spec.max_value:
        return "out_of_range", f"{spec.label} must be at most {spec.max_value:,}; got {_echo(value)}."
    return None


def infer_type(values: list[str]) -> ColumnType:
    present = [v for v in values if v]
    if not present:
        return "empty"
    if all(_INTEGER_RE.match(v) for v in present):
        return "integer"
    if all(_DECIMAL_RE.match(v) for v in present):
        return "decimal"
    if all(_DATE_RE.match(v) for v in present):
        return "date"
    return "text"


# ---------------------------------------------------------------- report


def validate_dataset(
    raw: bytes,
    filename: str,
    limits: UploadLimits,
    manual_mapping: dict[str, str | None] | None = None,
) -> DatasetValidationResponse:
    if len(raw) > limits.max_bytes:
        raise AppError(
            413, "file_too_large",
            f"The file is larger than the {limits.max_bytes // (1024 * 1024)} MB limit.",
        )
    text, encoding = decode_csv_bytes(raw)
    delimiter = detect_delimiter(text)
    parsed = parse_csv(text, delimiter, limits)
    header = parsed.header

    if manual_mapping is None:
        mapping = detect_mapping(header)
        mapping_source = "detected"
    else:
        mapping = check_manual_mapping(manual_mapping, header)
        mapping_source = "manual"
    missing_required = [name for name in REQUIRED_FIELDS if mapping[name] is None]
    field_by_column = {column: field for field, column in mapping.items() if column is not None}

    issues: list[RowIssue] = []
    error_count = 0
    warning_count = 0
    invalid_rows = 0
    width = len(header)
    # Cells per column, padded so a short row does not shift the profile.
    column_values: list[list[str]] = [[] for _ in header]
    check_rows = not missing_required

    def add(issue: RowIssue) -> None:
        if len(issues) < MAX_ISSUES:
            issues.append(issue)

    for index, (record, line) in enumerate(zip(parsed.rows, parsed.lines), start=1):
        cells = [cell.strip() for cell in record]
        for position in range(width):
            column_values[position].append(cells[position] if position < len(cells) else "")

        row_has_error = False
        if len(cells) != width:
            row_has_error = True
            error_count += 1
            add(RowIssue(
                row=index, line=line, column=None, field=None, severity="error",
                code="wrong_column_count",
                message=f"Row has {len(cells)} values; the header has {width} columns.",
            ))

        for position, column in enumerate(header):
            value = cells[position] if position < len(cells) else ""
            field = field_by_column.get(column)
            spec = FIELDS_BY_NAME[field] if field else None
            if check_rows and spec is not None and not (len(cells) != width and value == ""):
                problem = check_value(spec, value)
                if problem is not None:
                    row_has_error = True
                    error_count += 1
                    add(RowIssue(
                        row=index, line=line, column=column, field=field, severity="error",
                        code=problem[0], message=problem[1],
                    ))
            if (
                (spec is None or spec.kind == "text")
                and value.startswith(FORMULA_PREFIXES)
                and not _DECIMAL_RE.match(value)
            ):
                warning_count += 1
                add(RowIssue(
                    row=index, line=line, column=column, field=field, severity="warning",
                    code="formula_like_value",
                    message=(
                        f"'{_echo(value)}' starts like a spreadsheet formula. "
                        "It is kept as plain text and never executed."
                    ),
                ))
        if row_has_error:
            invalid_rows += 1

    total = len(parsed.rows)
    profiles = [
        ColumnProfile(
            name=column,
            mapped_field=field_by_column.get(column),
            inferred_type=infer_type(values),
            non_empty=sum(1 for v in values if v),
            missing=sum(1 for v in values if not v),
            distinct=len(set(values)),
        )
        for column, values in zip(header, column_values)
    ]
    row_counts = Counter(tuple(cell.strip() for cell in record) for record in parsed.rows)
    duplicate_rows = sum(count - 1 for count in row_counts.values())
    order_column = mapping["order_id"]
    distinct_order_ids = (
        len({v for v in column_values[header.index(order_column)] if v}) if order_column else None
    )

    notices: list[str] = []
    if encoding == "windows-1252":
        notices.append("The file is not UTF-8; it was read as Windows-1252. Check that accents look right.")
    if parsed.blank_lines:
        notices.append(f"{parsed.blank_lines} blank line(s) were skipped; they contain no data.")
    if duplicate_rows:
        notices.append(f"{duplicate_rows} row(s) are exact copies of an earlier row. They are kept and counted.")
    if missing_required:
        labels = ", ".join(FIELDS_BY_NAME[name].label for name in missing_required)
        notices.append(f"Map these required fields to a column before the rows can be checked: {labels}.")

    if missing_required:
        status = "needs_mapping"
    elif invalid_rows:
        status = "has_errors"
    else:
        status = "valid"

    return DatasetValidationResponse(
        status=status,
        file=FileInfo(name=filename, size_bytes=len(raw), encoding=encoding, delimiter=delimiter),
        fields=[
            FieldInfo(name=s.name, label=s.label, kind=s.kind, required=s.required) for s in FIELDS
        ],
        columns=header,
        mapping=mapping,
        mapping_source=mapping_source,
        missing_required=missing_required,
        preview=[
            [cell[:MAX_CELL_PREVIEW] for cell in record] for record in parsed.rows[:PREVIEW_ROWS]
        ],
        quality=QualityReport(
            total_rows=total,
            valid_rows=total - invalid_rows if check_rows else None,
            invalid_rows=invalid_rows if check_rows else None,
            error_count=error_count,
            warning_count=warning_count,
            blank_lines_skipped=parsed.blank_lines,
            duplicate_rows=duplicate_rows,
            distinct_order_ids=distinct_order_ids,
            columns=profiles,
        ),
        issues=issues,
        issues_truncated=error_count + warning_count > len(issues),
        notices=notices,
    )
