"""Column profiles and data quality warnings for the generic explorer.

Works on a TypedTable (typing_rules.py). Every float leaving this module
goes through clean_float: rounded to 4 decimals, NaN/inf -> None, so the
JSON response never carries NaN. Thresholds: docs/METRICS.md.
"""

import math

import numpy as np
import pandas as pd

from app.schemas.explore import (
    ColumnProfile,
    DatasetWarning,
    DerivedLink,
    HistogramBin,
    NumericSummary,
    ProfileResponse,
    SalesTemplate,
    TemporalSummary,
    ValueCount,
)
from app.services.csv_validation import detect_mapping
from app.services.dataset_schema import REQUIRED_FIELDS
from app.services.tabular import LoadedTable
from app.services.typing_rules import ROLE_OF, ColumnKind, Grain, TypedTable, type_table

TOP_VALUES = 10
MAX_BINS = 20
HIGH_MISSING_PCT = 20.0
IQR_FACTOR = 1.5

_WARNING_TEXT = {
    "high_missing": "More than {pct}% of the values are missing.",
    "constant": "Every present value is the same.",
    "empty": "The column has no values.",
    "mixed_types": "{n:,} value(s) do not match the column type and are treated as missing.",
    "ambiguous_dates": "Dates could be day/month or month/day; they were read as day/month.",
}


def clean_float(value: object) -> float | None:
    if value is None:
        return None
    number = float(value)
    if not math.isfinite(number):
        return None
    return round(number, 4)


def value_label(value: object, kind: ColumnKind, finest: Grain = "day") -> str:
    """Text shown for one value of a typed column (top values). A year or month
    column shows no more than it has: "1952", "2024-03"."""
    if kind == "boolean":
        return "true" if value else "false"
    if kind in ("number", "integer"):
        number = float(value)
        return str(int(number)) if number.is_integer() and abs(number) < 1e15 else repr(round(number, 4))
    if kind == "date":
        return pd.Timestamp(value).date().isoformat()[: {"year": 4, "month": 7, "day": 10}[finest]]
    if kind == "datetime":
        return pd.Timestamp(value).isoformat()
    return str(value)


def _top_values(present: pd.Series, kind: ColumnKind, finest: Grain) -> list[ValueCount]:
    # Label each distinct value once; two values may share a label after rounding.
    counts: dict[str, int] = {}
    for value, count in present.value_counts().items():
        label = value_label(value, kind, finest)
        counts[label] = counts.get(label, 0) + int(count)
    ordered = sorted(counts.items(), key=lambda item: (-item[1], item[0]))
    return [ValueCount(value=value, count=int(count)) for value, count in ordered[:TOP_VALUES]]


def numeric_summary(values: pd.Series) -> NumericSummary:
    values = values.dropna().astype("float64")
    if values.empty:
        return NumericSummary(
            min=None, max=None, mean=None, median=None, std=None, p25=None, p75=None, outliers=0, histogram=[]
        )
    p25, p75 = values.quantile(0.25), values.quantile(0.75)
    iqr = p75 - p25
    low, high = p25 - IQR_FACTOR * iqr, p75 + IQR_FACTOR * iqr
    outliers = int(((values < low) | (values > high)).sum())
    bins = min(MAX_BINS, max(1, int(values.nunique())))
    counts, edges = np.histogram(values.to_numpy(), bins=bins)
    histogram = [
        HistogramBin(start=clean_float(edges[i]) or 0.0, end=clean_float(edges[i + 1]) or 0.0, count=int(counts[i]))
        for i in range(len(counts))
    ]
    return NumericSummary(
        min=clean_float(values.min()),
        max=clean_float(values.max()),
        mean=clean_float(values.mean()),
        median=clean_float(values.median()),
        std=clean_float(values.std()) if len(values) > 1 else None,
        p25=clean_float(p25),
        p75=clean_float(p75),
        outliers=outliers,
        histogram=histogram,
    )


def _temporal(values: pd.Series, kind: ColumnKind, finest: Grain) -> TemporalSummary | None:
    values = values.dropna()
    if values.empty:
        return None
    low, high = values.min(), values.max()
    return TemporalSummary(
        min=value_label(low, kind, finest),
        max=value_label(high, kind, finest),
        span_days=int((high - low).days),
    )


def _derived_from(typed: TypedTable, name: str) -> list[DerivedLink]:
    links = [DerivedLink(column=measure, relation="bracket") for measure in typed.derived.brackets_of(name)]
    label = typed.derived.label_of(name)
    if label is not None:
        links.append(DerivedLink(column=label, relation="code"))
    return links


def profile_columns(typed: TypedTable) -> list[ColumnProfile]:
    total = len(typed.frame)
    profiles: list[ColumnProfile] = []
    for name in typed.frame.columns:
        typing = typed.typing[name]
        kind = typing.kind
        series = typed.frame[name]
        present = series.dropna()
        missing = total - len(present)
        missing_pct = clean_float(missing / total * 100) if total else 0.0

        warnings: list[str] = []
        if missing_pct and missing_pct > HIGH_MISSING_PCT and kind != "empty":
            warnings.append("high_missing")
        if kind in ("constant", "empty"):
            warnings.append(kind)
        if typing.unparsed > 0:
            warnings.append("mixed_types")
        if typing.ambiguous_dates:
            warnings.append("ambiguous_dates")

        profiles.append(
            ColumnProfile(
                name=name,
                kind=kind,
                role=ROLE_OF[kind],
                present=len(present),
                missing=missing,
                missing_pct=missing_pct or 0.0,
                distinct=int(present.nunique()),
                top_values=_top_values(present, kind, typing.finest) if kind != "empty" else [],
                numeric=numeric_summary(series) if kind in ("number", "integer") else None,
                temporal=_temporal(series, kind, typing.finest) if kind in ("date", "datetime") else None,
                avg_length=(
                    clean_float(present.astype(str).str.len().mean())
                    if kind in ("text", "category", "id") and len(present)
                    else None
                ),
                decimal_separator=typing.decimal_separator if kind in ("number", "integer") else None,
                overridden=name in typed.overridden,
                warnings=warnings,
                derived_from=_derived_from(typed, name),
                reading=list(typing.reading),
            )
        )
    return profiles


def duplicate_rows(typed: TypedTable) -> int:
    return int(typed.frame.duplicated().sum()) if len(typed.frame) else 0


def dataset_warnings(typed: TypedTable, profiles: list[ColumnProfile], duplicates: int) -> list[DatasetWarning]:
    result: list[DatasetWarning] = []
    if duplicates:
        result.append(
            DatasetWarning(
                code="duplicate_rows", column=None, message=f"{duplicates:,} row(s) are exact copies of another row."
            )
        )
    for profile in profiles:
        unparsed = typed.typing[profile.name].unparsed
        for code in profile.warnings:
            message = _WARNING_TEXT[code].format(pct=int(HIGH_MISSING_PCT), n=unparsed)
            result.append(DatasetWarning(code=code, column=profile.name, message=message))
    return result


def _sales_template(loaded: LoadedTable, filename: str) -> SalesTemplate | None:
    # The sales endpoints (/validate, /analyze, /export) read .csv only, with
    # the header on the first row.
    titled = any(notice.code == "title_rows_skipped" for notice in loaded.notices)
    if not filename.lower().endswith(".csv") or titled:
        return None
    mapping = detect_mapping(list(loaded.frame.columns))
    if all(mapping.get(field) for field in REQUIRED_FIELDS):
        return SalesTemplate(mapping=mapping)
    return None


def profile_typed(loaded: LoadedTable, typed: TypedTable, filename: str) -> ProfileResponse:
    profiles = profile_columns(typed)
    duplicates = duplicate_rows(typed)
    return ProfileResponse(
        filename=filename,
        file_type=loaded.file_type,
        sheets=loaded.sheets,
        sheet=loaded.sheet,
        rows=len(typed.frame),
        columns_count=len(typed.frame.columns),
        duplicate_rows=duplicates,
        columns=profiles,
        warnings=dataset_warnings(typed, profiles, duplicates),
        notices=loaded.notices,
        sales_template=_sales_template(loaded, filename),
    )


def build_profile(
    loaded: LoadedTable, filename: str, overrides: dict | None, typed: TypedTable | None = None
) -> ProfileResponse:
    """`typed`, when given, must equal `type_table(loaded.frame, overrides)` (the cached copy)."""
    return profile_typed(loaded, typed if typed is not None else type_table(loaded.frame, overrides), filename)
