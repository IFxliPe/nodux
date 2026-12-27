"""Response model of POST /datasets/dashboard: the dashboard pack (M14a).

The pack holds codes and numbers only, no sentences: the frontend writes the
text in en/es/fr. Sums are exact integers scaled by 10**scale, sent as
strings. Encoding and caps: docs/METRICS.md, "Dashboard pack".
"""

from typing import Literal

from pydantic import BaseModel

from app.schemas.explore import NumericSummary


class CubeDimension(BaseModel):
    """Code i < len(values) is values[i]; code len(values) is Other (only when
    has_other); code -1 is a missing value."""

    column: str
    kind: Literal["category", "boolean", "scale", "time"]
    values: list[str]
    has_other: bool
    other_distinct: int


class CubeMeasure(BaseModel):
    column: str
    scale: int
    rounded: bool


class CubeCell(BaseModel):
    k: list[int]  # one code per dimension
    rows: int
    n: list[int]  # non-null count per measure
    s: list[str]  # scaled integer sum per measure


class Cube(BaseModel):
    dimensions: list[CubeDimension]
    measures: list[CubeMeasure]
    cells: list[CubeCell]
    dropped_dimensions: list[str]


BlockType = Literal["rank_bars", "trend", "distribution", "share", "association", "overview"]


class BlockCandidate(BaseModel):
    id: str  # f"{type}:{measure or '-'}:{dimension or '-'}:{second or '-'}"
    type: BlockType
    measure: str | None
    dimension: str | None
    second: str | None
    score: float


class KpiSpec(BaseModel):
    type: Literal["rows", "mean", "share"]
    measure: str | None = None
    dimension: str | None = None
    value: str | None = None


class AssociationData(BaseModel):
    a: str
    b: str
    method: Literal["spearman"]
    value: float
    n: int
    points: list[tuple[float, float]]


class DatasetFacts(BaseModel):
    filename: str
    sheet: str | None
    rows: int
    columns: int
    fingerprint: str
    time_column: str | None
    grain: Literal["day", "month", "year"] | None


class KeyOption(BaseModel):
    """A column that may be a cube key dimension (M18), in ranking order."""

    column: str
    kind: Literal["category", "boolean", "scale"]
    in_use: bool
    weak: bool


class MeasureOption(BaseModel):
    """A number column the Dashboard may measure (M21), in automatic order."""

    column: str
    kind: Literal["number", "integer"]
    in_use: bool
    weak: bool  # many missing values


class DashboardPack(BaseModel):
    facts: DatasetFacts
    cube: Cube
    candidates: list[BlockCandidate]
    layout: list[str]
    headline: str | None
    kpis: list[KpiSpec]
    associations: list[AssociationData]
    extras: dict[str, NumericSummary]
    key_options: list[KeyOption] = []
    keys_source: Literal["auto", "user"] = "auto"
    measure_options: list[MeasureOption] = []
    measures_source: Literal["auto", "user"] = "auto"
    # Set by the API when the parsed table is kept in memory (M15a).
    table_token: str | None = None
    table_expires_in: int | None = None
