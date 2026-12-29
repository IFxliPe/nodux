"""Models for Ask: a structured query that Python executes on one file.

The query is data, never code. Column names are checked against the file's
own columns before anything runs (services/ask_query.py). Format: docs/ASK.md.
"""

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.explore import FilterClause

Agg = Literal["count", "sum", "mean", "median", "min", "max", "distinct"]
TimeGrain = Literal["day", "month", "year"]
SortOrder = Literal["asc", "desc"]
ChartHint = Literal["number", "bar", "line", "table"]

MAX_GROUP_BY = 2
MAX_QUERY_FILTERS = 20
MAX_LIMIT = 50
MAX_PART = 5


class Measure(BaseModel):
    model_config = ConfigDict(extra="forbid")

    agg: Agg
    column: str | None = None


class Share(BaseModel):
    """The answer as a percentage: of each group's rows, those that match
    `part`; with no part, each group out of all of them (docs/ASK.md)."""

    model_config = ConfigDict(extra="forbid")

    part: list[FilterClause] = Field(default_factory=list, max_length=MAX_PART)


class Compare(BaseModel):
    """Two sides of the same rows: the answer is side minus base (docs/ASK.md)."""

    model_config = ConfigDict(extra="forbid")

    side: list[FilterClause] = Field(default_factory=list, max_length=MAX_PART)
    base: list[FilterClause] = Field(default_factory=list, max_length=MAX_PART)


class AskQuery(BaseModel):
    model_config = ConfigDict(extra="forbid")

    measure: Measure
    group_by: list[str] = Field(default_factory=list, max_length=MAX_GROUP_BY)
    time_grain: TimeGrain | None = None
    filters: list[FilterClause] = Field(default_factory=list, max_length=MAX_QUERY_FILTERS)
    sort: SortOrder | None = None
    limit: int | None = Field(default=None, ge=1, le=MAX_LIMIT)
    share: Share | None = None
    compare: Compare | None = None


class QueryDraft(BaseModel):
    """What was understood so far; the guided builder starts from it."""

    model_config = ConfigDict(extra="forbid")

    agg: Agg | None = None
    column: str | None = None
    group_by: list[str] = Field(default_factory=list)
    time_grain: TimeGrain | None = None
    filters: list[FilterClause] = Field(default_factory=list)
    sort: SortOrder | None = None
    limit: int | None = None
    share: Share | None = None
    compare: Compare | None = None

    def to_query(self) -> AskQuery:
        """Raise pydantic.ValidationError when the draft is incomplete."""
        return AskQuery.model_validate(
            {
                "measure": {"agg": self.agg, "column": self.column},
                "group_by": self.group_by,
                "time_grain": self.time_grain,
                "filters": [f.model_dump() for f in self.filters],
                "sort": self.sort,
                "limit": self.limit,
                "share": self.share.model_dump() if self.share else None,
                "compare": self.compare.model_dump() if self.compare else None,
            }
        )

    @classmethod
    def from_query(cls, query: AskQuery) -> "QueryDraft":
        return cls(
            agg=query.measure.agg,
            column=query.measure.column,
            group_by=list(query.group_by),
            time_grain=query.time_grain,
            filters=list(query.filters),
            sort=query.sort,
            limit=query.limit,
            share=query.share,
            compare=query.compare,
        )


class ReadAs(BaseModel):
    """One thing Ask assumed about a question; the answer shows it."""

    model_config = ConfigDict(extra="forbid")

    code: Literal["column", "label", "agg", "month", "age", "previous"]
    words: str  # as folded in the question; for "previous" the period asked, and value the one before
    value: str


class PartialPeriod(BaseModel):
    """A period of a comparison that the file has only in part."""

    which: Literal["side", "base"]
    first: str  # first and last day of the column in the whole file
    last: str


class Compared(BaseModel):
    """What stands behind the two figures of a comparison."""

    side_rows: int
    base_rows: int
    partial: list[PartialPeriod] = []


class QueryResult(BaseModel):
    columns: list[str]
    rows: list[list[str | int | float | None]]
    rows_used: int
    rows_missing: int = 0  # a percentage leaves out the rows without a value in its columns
    compared: Compared | None = None  # comparisons only


class QueryResponse(BaseModel):
    """Answer to one Ask request. Numbers only when status is "answered"."""

    status: Literal["answered", "needs_builder"]
    query: AskQuery | None
    draft: QueryDraft
    interpretation: str | None
    confidence: float
    language: Literal["en", "es", "fr"] | None
    recognised: list[str]
    unknown: list[str]
    read_as: list[ReadAs] = []  # what a question left open and Ask assumed; empty for a query
    result: QueryResult | None
    chart_hint: ChartHint | None
    # Set by the API when the parsed table is kept in memory (M15a).
    table_token: str | None = None
    table_expires_in: int | None = None
