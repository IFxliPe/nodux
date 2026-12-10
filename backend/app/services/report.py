"""Downloadable CSV summary of an analysis.

The report only writes figures the metrics engine already computed; it does
no arithmetic of its own. Every text cell that comes from the uploaded file
(category and region names, filter values, the file name) goes through
`escape_cell`, so a spreadsheet never runs it as a formula.
See docs/METRICS.md, "Export".
"""

import csv
import io
import re
from datetime import datetime
from pathlib import PurePath

from app.schemas.metrics import DatasetAnalysisResponse, GroupMetrics, MetricValues

# A cell starting with one of these characters can be read as a formula by
# Excel, LibreOffice or Google Sheets (OWASP "CSV Injection"). Full-width
# variants are included because some spreadsheets normalise them.
FORMULA_TRIGGERS = frozenset("=+-@\t\r\n＝＋－＠")
MAX_STEM_LENGTH = 60
_UNSAFE_NAME_CHARS = re.compile(r"[^A-Za-z0-9_-]+")

METRIC_HEADER = [
    "section", "key", "revenue", "cost", "gross_profit", "gross_margin", "orders", "lines", "units",
]
INSIGHT_HEADER = [
    "rule", "severity", "dimension", "subject", "values", "baseline", "threshold", "limitations",
]


def escape_cell(value: str) -> str:
    """Make a text cell inert in spreadsheets by prefixing a single quote.

    Leading spaces are skipped when checking, because some spreadsheets
    trim them before evaluating the cell.
    """
    stripped = value.lstrip(" ")
    if stripped and stripped[0] in FORMULA_TRIGGERS:
        return "'" + value
    return value


def report_filename(source_filename: str) -> str:
    """Download name built from the uploaded file name, safe for any header."""
    stem = _UNSAFE_NAME_CHARS.sub("-", PurePath(source_filename).stem).strip("-_")
    stem = stem[:MAX_STEM_LENGTH].strip("-_") or "dataset"
    return f"{stem}-summary.csv"


def _metric_row(section: str, key: str, values: MetricValues) -> list[str]:
    margin = "" if values.gross_margin is None else str(values.gross_margin)
    # Only the key is text from the file; the figures are numbers we wrote,
    # and a negative one ("-12.50") must stay a number, so it is not escaped.
    return [
        section, escape_cell(key),
        str(values.revenue), str(values.cost), str(values.gross_profit), margin,
        str(values.orders), str(values.lines), str(values.units),
    ]


def _pairs(values: dict[str, str]) -> str:
    return "; ".join(f"{key}={value}" for key, value in values.items())


def build_summary_csv(
    analysis: DatasetAnalysisResponse,
    source_filename: str,
    generated_at: datetime,
) -> bytes:
    """Write the analysis as a CSV report: UTF-8 with BOM, so Excel reads accents."""
    buffer = io.StringIO()
    writer = csv.writer(buffer, lineterminator="\r\n")

    def text_row(*cells: str) -> None:
        writer.writerow([escape_cell(cell) for cell in cells])

    filters = analysis.filters
    rows = analysis.rows
    period = analysis.period

    text_row("Nodux Studio summary report")
    text_row("Generated at (UTC)", generated_at.strftime("%Y-%m-%dT%H:%M:%SZ"))
    text_row("Source file", source_filename)
    text_row("Date from", filters.date_from.isoformat() if filters.date_from else "Any")
    text_row("Date to", filters.date_to.isoformat() if filters.date_to else "Any")
    text_row("Categories", "; ".join(filters.categories) if filters.categories else "All")
    text_row("Period of rows used", f"{period.first_date} to {period.last_date}" if period else "None")
    text_row("Rows in file", str(rows.total))
    text_row("Valid rows", str(rows.valid))
    text_row("Rows excluded (errors)", str(rows.excluded))
    text_row("Rows used", str(rows.used))
    text_row("Amounts", "In the file's own currency. Gross margin is a ratio (0.3125 = 31.25%).")
    text_row("Calculated by", "Nodux Studio backend (Python, Decimal, half-up rounding).")

    writer.writerow([])
    text_row(*METRIC_HEADER)
    writer.writerow(_metric_row("summary", "All rows used", analysis.summary))
    sections: list[tuple[str, list[GroupMetrics]]] = [
        ("month", analysis.by_month),
        ("category", analysis.by_category),
        ("region", analysis.by_region),
    ]
    for section, groups in sections:
        for group in groups:
            writer.writerow(_metric_row(section, group.key, group))

    if analysis.insights:
        writer.writerow([])
        text_row(*INSIGHT_HEADER)
        for insight in analysis.insights:
            writer.writerow([
                insight.rule, insight.severity, insight.dimension,
                escape_cell(insight.subject or ""),
                escape_cell(_pairs(insight.values)), escape_cell(_pairs(insight.baseline)),
                insight.threshold, "; ".join(insight.limitations),
            ])

    if analysis.notices:
        writer.writerow([])
        text_row("notice")
        for notice in analysis.notices:
            text_row(notice)

    return buffer.getvalue().encode("utf-8-sig")
