"""Response models of the generic explorer (/profile and /explore).

Floats are rounded to 4 decimals and NaN/inf become null before they reach
these models (see services/profiling.clean_float). Percentages are 0-100.
"""

from typing import Literal

from pydantic import BaseModel, ConfigDict

from app.services.typing_rules import ColumnKind, Role


class Notice(BaseModel):
    """Something the loader changed or could not read. `message` is English;
    the web app rebuilds es/fr text from `code` and `params`."""

    code: str
    params: dict[str, int | str]
    message: str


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


class DerivedLink(BaseModel):
    """This column restates `column` (M15b): its brackets, or its code."""

    column: str
    relation: Literal["bracket", "code"]


ReadingCode = Literal["code", "year", "month", "zone_dropped", "no_answer_words"]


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
    derived_from: list[DerivedLink] = []
    # Rules beyond plain reading that decided this column (M22); empty for a type the visitor chose.
    reading: list[ReadingCode] = []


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
    notices: list[Notice]
    sales_template: SalesTemplate | None
    # Of the file and sheet, as in the dashboard pack; calculated columns do not
    # change it (M20). Set by /profile and /join.
    fingerprint: str | None = None
    # Set by the API when the parsed table is kept in memory (M15a).
    table_token: str | None = None
    table_expires_in: int | None = None


class Overview(BaseModel):
    rows: int
    columns: int
    completeness_pct: float
    duplicate_rows: int
    kinds: dict[str, int]


class Period(BaseModel):
    period: str
    count: int
    sums: dict[str, float | None]


class TimeSeries(BaseModel):
    column: str
    grain: Literal["day", "month", "year"]
    periods: list[Period]


class Pair(BaseModel):
    a: str
    b: str
    method: Literal["spearman", "cramers_v"]
    value: float
    n: int


class Relationships(BaseModel):
    measures: list[str]
    spearman: list[list[float | None]]
    dimensions: list[str]
    cramers_v: list[list[float | None]]
    top_pairs: list[Pair]


class GroupStat(BaseModel):
    value: str
    n: int
    mean: float | None
    median: float | None
    small: bool


class GroupComparison(BaseModel):
    dimension: str
    measure: str
    groups: list[GroupStat]


FilterOp = Literal["eq", "ne", "in", "gt", "gte", "lt", "lte", "between"]


class FilterClause(BaseModel):
    model_config = ConfigDict(extra="forbid")

    column: str
    op: FilterOp
    value: str | float | list[str | float]


class GenericInsight(BaseModel):
    code: str
    params: dict[str, str | float | int | None]


class ExploreResponse(BaseModel):
    profile: ProfileResponse
    overview: Overview
    time: TimeSeries | None
    relationships: Relationships
    groups: list[GroupComparison]
    insights: list[GenericInsight]
    limitations: list[GenericInsight]
    filters: list[FilterClause]
    # Set by the API when the parsed table is kept in memory (M15a).
    table_token: str | None = None
    table_expires_in: int | None = None


class UnmatchedKey(BaseModel):
    """A main key value with no lookup row (original text) and its row count."""

    value: str
    rows: int


class JoinSummary(BaseModel):
    """What a lookup join did. Every count and share is computed in Python."""

    main_key: str
    lookup_key: str
    lookup_filename: str
    main_rows: int
    matched_rows: int
    match_share: str  # matched / main rows, 4 dp half-up
    unmatched_rows: int
    unmatched_examples: list[UnmatchedKey]
    unused_lookup_rows: int
    added_columns: list[str]
    renamed: dict[str, str]  # lookup column -> name in the joined table


class JoinSuggestion(BaseModel):
    """A candidate key pair. `main_rows` counts main rows with a key value."""

    main_key: str
    lookup_key: str
    matched_rows: int
    main_rows: int
    match_share: str
    lookup_unique: bool


class JoinKeysResponse(BaseModel):
    suggestions: list[JoinSuggestion]


class JoinResponse(ProfileResponse):
    """Profile of the joined table (new token) plus what the join did."""

    join: JoinSummary
