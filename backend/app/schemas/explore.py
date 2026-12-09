"""Response models of the generic explorer (/profile and /explore).

Floats are rounded to 4 decimals and NaN/inf become null before they reach
these models (see services/profiling.clean_float). Percentages are 0-100.
"""

from typing import Literal

from pydantic import BaseModel

from app.services.typing_rules import ColumnKind, Role


class ValueCount(BaseModel):
    value: str
    count: int


class HistogramBin(BaseModel):
    start: float
    end: float
    count: int


class NumericSummary(BaseModel):
    min: float | None
    max: float | None
    mean: float | None
    median: float | None
    std: float | None
    p25: float | None
    p75: float | None
    outliers: int
    histogram: list[HistogramBin]


class TemporalSummary(BaseModel):
    min: str
    max: str
    span_days: int


class ColumnProfile(BaseModel):
    name: str
    kind: ColumnKind
    role: Role
    present: int
    missing: int
    missing_pct: float
    distinct: int
    top_values: list[ValueCount]
    numeric: NumericSummary | None
    temporal: TemporalSummary | None
    avg_length: float | None
    decimal_separator: str | None
    overridden: bool
    warnings: list[str]


class DatasetWarning(BaseModel):
    code: str
    column: str | None
    message: str


class SalesTemplate(BaseModel):
    mapping: dict[str, str | None]


class ProfileResponse(BaseModel):
    filename: str
    file_type: Literal["csv", "xlsx"]
    sheets: list[str]
    sheet: str | None
    rows: int
    columns_count: int
    duplicate_rows: int
    columns: list[ColumnProfile]
    warnings: list[DatasetWarning]
    notices: list[str]
    sales_template: SalesTemplate | None
