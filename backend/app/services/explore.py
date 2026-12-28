"""Automatic analysis of a typed table: overview, trend, relationships, groups.

Everything is computed with pandas/numpy on the typed frame. Relationships
are associations (Spearman between measures, Cramér's V between
dimensions), never causation. Thresholds: docs/METRICS.md, "Generic explorer".
"""

import math

import numpy as np
import pandas as pd

from app.schemas.explore import (
    ExploreResponse,
    FilterClause,
    GroupComparison,
    GroupStat,
    Overview,
    Pair,
    Period,
    Relationships,
    TimeSeries,
)
from app.services.explore_insights import build_insights
from app.services.filters import apply_filters
from app.services.profiling import clean_float, profile_typed, value_label
from app.services.tabular import LoadedTable
from app.services.typing_rules import ROLE_OF, ColumnKind, Grain, TypedTable, type_table

MIN_PAIR_ROWS = 10
MAX_MATRIX_COLUMNS = 15
MATRIX_MAX_CATEGORIES = 50
TOP_PAIRS = 5
DAY_GRAIN_MAX_DAYS = 90
MONTH_GRAIN_MAX_DAYS = 3 * 365
GROUP_DIMENSIONS = 2
GROUP_MEASURES = 2
GROUP_MAX_CATEGORIES = 20
MAX_GROUPS = 20
SMALL_GROUP = 5

_GRAIN_CODE = {"day": "D", "month": "M", "year": "Y"}
_GRAINS: tuple[Grain, ...] = ("day", "month", "year")  # finest first


def coarser(one: Grain, other: Grain) -> Grain:
    return max(one, other, key=_GRAINS.index)


def _columns_with_role(typed: TypedTable, role: str) -> list[str]:
    return [name for name in typed.frame.columns if ROLE_OF[typed.typing[name].kind] == role]


def _by_fewest_missing(typed: TypedTable, columns: list[str]) -> list[str]:
    missing = typed.frame[columns].isna().sum() if columns else pd.Series(dtype=int)
    return sorted(columns, key=lambda name: (int(missing[name]), columns.index(name)))


def dimensions_of(typed: TypedTable, max_categories: int) -> list[str]:
    """Dimension columns with 2..max_categories values, fewest missing first.

    A code column that only restates a label column (M15b) is left out: the
    label speaks for both. Filters and Ask still accept it by name.
    """
    result = []
    codes = typed.derived.code_columns
    for name in _columns_with_role(typed, "dimension"):
        if name in codes:
            continue
        distinct = typed.frame[name].nunique(dropna=True)
        if 2 <= distinct <= max_categories:
            result.append(name)
    return _by_fewest_missing(typed, result)


def measures_of(typed: TypedTable) -> list[str]:
    return _by_fewest_missing(typed, _columns_with_role(typed, "measure"))


# ---------------------------------------------------------------- overview


def overview(typed: TypedTable, duplicates: int) -> Overview:
    frame = typed.frame
    cells = frame.size
    kinds: dict[str, int] = {}
    for typing in typed.typing.values():
        kinds[typing.kind] = kinds.get(typing.kind, 0) + 1
    return Overview(
        rows=len(frame),
        columns=len(frame.columns),
        completeness_pct=clean_float(int(frame.notna().sum().sum()) / cells * 100) if cells else 0.0,
        duplicate_rows=duplicates,
        kinds=dict(sorted(kinds.items())),
    )


# ---------------------------------------------------------------- time


def time_key(typed: TypedTable) -> tuple[str, str] | None:
    """(time column, grain) or None. The first column with full dates, else the
    first year or month column. The grain follows the span and is never finer
    than the column."""
    time_columns = _columns_with_role(typed, "time")
    if not time_columns:
        return None
    column = next((name for name in time_columns if typed.typing[name].finest == "day"), time_columns[0])
    present = typed.frame[column].dropna()
    if present.empty:
        return None
    span = (present.max() - present.min()).days
    grain = "day" if span <= DAY_GRAIN_MAX_DAYS else ("month" if span <= MONTH_GRAIN_MAX_DAYS else "year")
    return column, coarser(grain, typed.typing[column].finest)


def periods_of(moments: pd.Series, grain: str) -> pd.Series:
    """Period of each present moment at the grain (missing moments dropped)."""
    return moments.dropna().dt.to_period(_GRAIN_CODE[grain])


def period_axis(present: pd.PeriodIndex | pd.Series, grain: str) -> pd.PeriodIndex:
    """Every period from the first to the last one present. Years that are
    evenly spaced by more than one (a panel every five years) list only those
    years: the others are not gaps in the data."""
    full = pd.period_range(present.min(), present.max(), freq=_GRAIN_CODE[grain])
    if grain != "year":
        return full
    years = sorted({period.year for period in present})
    if len(years) < 3:
        return full
    return full[:: math.gcd(*(after - before for before, after in zip(years, years[1:])))]


def time_series(typed: TypedTable) -> TimeSeries | None:
    key = time_key(typed)
    if key is None:
        return None
    column, grain = key
    present = typed.frame[column].dropna()
    code = _GRAIN_CODE[grain]

    rows = typed.frame.loc[present.index]
    periods = present.dt.to_period(code)
    full = period_axis(periods, grain)
    counts = periods.value_counts().reindex(full, fill_value=0)
    measures = _columns_with_role(typed, "measure")
    sums = {
        name: rows[name].groupby(periods).sum(min_count=1).reindex(full) for name in measures
    }
    return TimeSeries(
        column=column,
        grain=grain,
        periods=[
            Period(
                period=str(period),
                count=int(counts[period]),
                sums={name: clean_float(sums[name][period]) for name in measures},
            )
            for period in full
        ],
    )


# ---------------------------------------------------------------- relationships


def cramers_v_codes(a: np.ndarray, b: np.ndarray) -> tuple[float | None, int]:
    """Cramér's V of two factorised columns (int codes, -1 = missing).

    Same result as a pandas crosstab of the rows where both sides are
    present, computed with one bincount instead of a group-by.
    """
    keep = (a >= 0) & (b >= 0)
    n = int(keep.sum())
    if n < MIN_PAIR_ROWS:
        return None, n
    left, right = a[keep].astype(np.int64), b[keep].astype(np.int64)
    width = int(right.max()) + 1
    height = int(left.max()) + 1
    table = np.bincount(left * width + right, minlength=height * width).reshape(height, width)
    # A crosstab only lists categories present in these rows.
    table = table[table.any(axis=1)][:, table.any(axis=0)].astype("float64")
    rows, cols = table.shape
    if min(rows, cols) < 2:
        return None, n
    expected = table.sum(axis=1, keepdims=True) * table.sum(axis=0, keepdims=True) / n
    chi2 = float(((table - expected) ** 2 / expected).sum())
    return clean_float(math.sqrt(chi2 / (n * (min(rows, cols) - 1)))), n


def relationships(typed: TypedTable) -> Relationships:
    frame = typed.frame
    measures = measures_of(typed)[:MAX_MATRIX_COLUMNS]
    dimensions = dimensions_of(typed, MATRIX_MAX_CATEGORIES)[:MAX_MATRIX_COLUMNS]
    candidates: list[Pair] = []

    spearman: list[list[float | None]] = []
    if measures:
        numeric = frame[measures].astype("float64")
        matrix = numeric.corr(method="spearman", min_periods=MIN_PAIR_ROWS)
        spearman = [[clean_float(matrix.iloc[i, j]) for j in range(len(measures))] for i in range(len(measures))]
        present = numeric.notna()
        for i in range(len(measures)):
            for j in range(i + 1, len(measures)):
                value = spearman[i][j]
                pair = (measures[i], measures[j])
                if pair in typed.formula_pairs or pair[::-1] in typed.formula_pairs:
                    continue  # a formula goes with its own columns by construction
                if value is not None:
                    n = int((present.iloc[:, i] & present.iloc[:, j]).sum())
                    candidates.append(Pair(a=measures[i], b=measures[j], method="spearman", value=value, n=n))

    size = len(dimensions)
    cramers: list[list[float | None]] = [[None] * size for _ in range(size)]
    codes = [pd.factorize(frame[name], use_na_sentinel=True)[0] for name in dimensions]
    for i in range(size):
        cramers[i][i] = 1.0 if frame[dimensions[i]].notna().sum() >= MIN_PAIR_ROWS else None
        for j in range(i + 1, size):
            value, n = cramers_v_codes(codes[i], codes[j])
            cramers[i][j] = cramers[j][i] = value
            if value is not None:
                candidates.append(Pair(a=dimensions[i], b=dimensions[j], method="cramers_v", value=value, n=n))

    candidates.sort(key=lambda pair: -abs(pair.value))
    return Relationships(
        measures=measures,
        spearman=spearman,
        dimensions=dimensions,
        cramers_v=cramers,
        top_pairs=candidates[:TOP_PAIRS],
    )


# ---------------------------------------------------------------- groups


def group_comparisons(typed: TypedTable) -> list[GroupComparison]:
    frame = typed.frame
    dimensions = dimensions_of(typed, GROUP_MAX_CATEGORIES)[:GROUP_DIMENSIONS]
    measures = measures_of(typed)[:GROUP_MEASURES]
    result: list[GroupComparison] = []
    for dimension in dimensions:
        kind = typed.typing[dimension].kind
        for measure in measures:
            if (measure, dimension) in typed.derived.brackets:
                continue  # the brackets of a measure restate it
            pairs = pd.DataFrame({"g": frame[dimension], "v": frame[measure]}).dropna()
            pairs["v"] = pairs["v"].astype("float64")
            stats = pairs.groupby("g")["v"].agg(["count", "mean", "median"])
            groups = [
                GroupStat(
                    value=value_label(value, kind),
                    n=int(row["count"]),
                    mean=clean_float(row["mean"]),
                    median=clean_float(row["median"]),
                    small=int(row["count"]) < SMALL_GROUP,
                )
                for value, row in stats.iterrows()
            ]
            groups.sort(key=lambda group: (-group.n, group.value))
            result.append(GroupComparison(dimension=dimension, measure=measure, groups=groups[:MAX_GROUPS]))
    return result


# ---------------------------------------------------------------- entry point


def explore_dataset(
    loaded: LoadedTable,
    filename: str,
    overrides: dict[str, ColumnKind] | None,
    clauses: list[FilterClause],
    typed: TypedTable | None = None,
) -> ExploreResponse:
    """Type the whole file, then filter, then analyse what is left.

    Types are inferred before filtering so a column keeps its kind whatever
    the filters keep. `typed`, when given, must equal
    `type_table(loaded.frame, overrides)` (the cached copy); it is not changed.
    """
    whole = typed if typed is not None else type_table(loaded.frame, overrides)
    typed = apply_filters(whole, clauses)
    profile = profile_typed(loaded, typed, filename)
    rel = relationships(typed)
    time = time_series(typed)
    insights, limitations = build_insights(typed, profile.columns, rel, time)
    return ExploreResponse(
        profile=profile,
        overview=overview(typed, profile.duplicate_rows),
        time=time,
        relationships=rel,
        groups=group_comparisons(typed),
        insights=insights,
        limitations=limitations,
        filters=clauses,
    )
