"""Downloadable CSV of an explorer view (POST /datasets/explore/export).

The report only writes figures the explorer already computed; it does no
arithmetic of its own. Section titles and column headers follow the locale
(en/es/fr); kinds, roles and insight codes stay as codes so the file is
easy to process. Numbers use a dot decimal and no grouping. Every text cell
that comes from the uploaded file (column names, values, filter values, file
and sheet names) goes through `escape_cell`. See docs/METRICS.md,
"Explorer export".
"""

import csv
import io
from datetime import datetime
from typing import Literal

from app.schemas.explore import ExploreResponse, FilterClause, GenericInsight
from app.services.report import escape_cell, report_filename

ExportLocale = Literal["en", "es", "fr"]
EXPORT_LOCALES: tuple[ExportLocale, ...] = ("en", "es", "fr")
TOP_VALUES_PER_DIMENSION = 5

LABELS: dict[str, dict[str, str]] = {
    "en": {
        "title": "Nodux Studio explorer report",
        "generated_at": "Generated at (UTC)",
        "file": "Source file",
        "sheet": "Sheet",
        "rows": "Rows",
        "columns": "Columns",
        "filters": "Filters",
        "no_filters": "None",
        "columns_section": "Columns",
        "numeric_section": "Numeric columns",
        "top_section": "Top values",
        "insights_section": "Insights",
        "limitations_section": "Limitations",
        "h_column": "column", "h_kind": "kind", "h_role": "role", "h_missing": "missing_pct",
        "h_distinct": "distinct", "h_warnings": "warnings", "h_min": "min", "h_mean": "mean",
        "h_median": "median", "h_max": "max", "h_value": "value", "h_count": "count",
        "h_code": "code", "h_params": "params",
    },
    "es": {
        "title": "Informe del explorador Nodux Studio",
        "generated_at": "Generado (UTC)",
        "file": "Archivo de origen",
        "sheet": "Hoja",
        "rows": "Filas",
        "columns": "Columnas",
        "filters": "Filtros",
        "no_filters": "Ninguno",
        "columns_section": "Columnas",
        "numeric_section": "Columnas numéricas",
        "top_section": "Valores más frecuentes",
        "insights_section": "Hallazgos",
        "limitations_section": "Limitaciones",
        "h_column": "columna", "h_kind": "tipo", "h_role": "rol", "h_missing": "faltantes_pct",
        "h_distinct": "distintos", "h_warnings": "avisos", "h_min": "mínimo", "h_mean": "media",
        "h_median": "mediana", "h_max": "máximo", "h_value": "valor", "h_count": "cantidad",
        "h_code": "código", "h_params": "parámetros",
    },
    "fr": {
        "title": "Rapport de l'explorateur Nodux Studio",
        "generated_at": "Généré le (UTC)",
        "file": "Fichier source",
        "sheet": "Feuille",
        "rows": "Lignes",
        "columns": "Colonnes",
        "filters": "Filtres",
        "no_filters": "Aucun",
        "columns_section": "Colonnes",
        "numeric_section": "Colonnes numériques",
        "top_section": "Valeurs les plus fréquentes",
        "insights_section": "Constats",
        "limitations_section": "Limites",
        "h_column": "colonne", "h_kind": "type", "h_role": "rôle", "h_missing": "manquants_pct",
        "h_distinct": "distincts", "h_warnings": "avertissements", "h_min": "min", "h_mean": "moyenne",
        "h_median": "médiane", "h_max": "max", "h_value": "valeur", "h_count": "nombre",
        "h_code": "code", "h_params": "paramètres",
    },
}


def format_float(value: float | int | None) -> str:
    """Up to 4 decimals, dot decimal, no grouping, no trailing zeros."""
    if value is None:
        return ""
    text = format(float(value), ".4f").rstrip("0").rstrip(".")
    return "0" if text in ("-0", "") else text


def explore_report_filename(source_filename: str) -> str:
    return report_filename(source_filename).removesuffix("-summary.csv") + "-explore.csv"


def _value_text(value: str | float | int | None) -> str:
    if value is None:
        return ""
    if isinstance(value, bool):
        return str(value).lower()
    if isinstance(value, (int, float)):
        return format_float(value)
    return value


def _describe_clause(clause: FilterClause) -> str:
    values = clause.value if isinstance(clause.value, list) else [clause.value]
    return f"{clause.column} {clause.op} {', '.join(_value_text(v) for v in values)}"


def _params(insight: GenericInsight) -> str:
    return "; ".join(f"{key}={_value_text(value)}" for key, value in insight.params.items())


def build_explore_csv(
    result: ExploreResponse,
    filename: str,
    locale: ExportLocale,
    generated_at: datetime,
) -> bytes:
    """Write the explorer view as CSV: UTF-8 with BOM, so Excel reads accents."""
    t = LABELS[locale]
    buffer = io.StringIO()
    writer = csv.writer(buffer, lineterminator="\r\n")

    def text_row(*cells: str) -> None:
        writer.writerow([escape_cell(cell) for cell in cells])

    profile = result.profile
    filters = "; ".join(_describe_clause(c) for c in result.filters) or t["no_filters"]
    text_row(t["title"])
    text_row(t["generated_at"], generated_at.strftime("%Y-%m-%dT%H:%M:%SZ"))
    text_row(t["file"], filename)
    text_row(t["sheet"], profile.sheet or "")
    text_row(t["rows"], str(result.overview.rows))
    text_row(t["columns"], str(result.overview.columns))
    text_row(t["filters"], filters)

    writer.writerow([])
    text_row(t["columns_section"])
    text_row(t["h_column"], t["h_kind"], t["h_role"], t["h_missing"], t["h_distinct"], t["h_warnings"])
    for column in profile.columns:
        writer.writerow([
            escape_cell(column.name), column.kind, column.role, format_float(column.missing_pct),
            str(column.distinct), "; ".join(column.warnings),
        ])

    numeric = [c for c in profile.columns if c.numeric is not None]
    if numeric:
        writer.writerow([])
        text_row(t["numeric_section"])
        text_row(t["h_column"], t["h_min"], t["h_mean"], t["h_median"], t["h_max"])
        for column in numeric:
            stats = column.numeric
            assert stats is not None
            writer.writerow([
                escape_cell(column.name), format_float(stats.min), format_float(stats.mean),
                format_float(stats.median), format_float(stats.max),
            ])

    dimensions = [c for c in profile.columns if c.role == "dimension" and c.top_values]
    if dimensions:
        writer.writerow([])
        text_row(t["top_section"])
        text_row(t["h_column"], t["h_value"], t["h_count"])
        for column in dimensions:
            for item in column.top_values[:TOP_VALUES_PER_DIMENSION]:
                writer.writerow([escape_cell(column.name), escape_cell(item.value), str(item.count)])

    for key, items in (("insights_section", result.insights), ("limitations_section", result.limitations)):
        if not items:
            continue
        writer.writerow([])
        text_row(t[key])
        text_row(t["h_code"], t["h_params"])
        for item in items:
            writer.writerow([item.code, escape_cell(_params(item))])

    return buffer.getvalue().encode("utf-8-sig")
