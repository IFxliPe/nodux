"""Rank the findings a dashboard can show and pick the cube's key columns.

Every score is computed here, in Python, from the typed rows. Formulas and
thresholds: docs/METRICS.md, "Dashboard pack".
"""

from dataclasses import dataclass

import pandas as pd

from app.schemas.dashboard import BlockCandidate, BlockType
from app.services.explore import dimensions_of, measures_of, periods_of, relationships, time_key
from app.services.typing_rules import TypedTable

MAX_KEY_DIMENSIONS = 4
MAX_MEASURES = 6
DIM_MIN = 2
DIM_MAX = 30
SCALE_MAX_DISTINCT = 11
MIN_GROUP_ROWS = 5
ASSOCIATION_MIN = 0.3

MIN_TREND_PERIODS = 3
TREND_WEIGHT = 0.8
COUNT_TREND_SCORE = 0.1
SCALE_DISTRIBUTION_SCORE = 0.3
DISTRIBUTION_SCORE = 0.15
SHARE_MAX_VALUES = 6


@dataclass(frozen=True)
class KeyColumns:
    dimensions: list[tuple[str, str]]  # (column, "category" | "boolean" | "scale"), priority order
    measures: list[str]
    time: tuple[str, str] | None  # (column, "day" | "month" | "year")


def _candidate(
    type_: BlockType, score: float, measure: str | None = None, dimension: str | None = None, second: str | None = None
) -> BlockCandidate:
    return BlockCandidate(
        id=f"{type_}:{measure or '-'}:{dimension or '-'}:{second or '-'}",
        type=type_,
        measure=measure,
        dimension=dimension,
        second=second,
        score=float(score),
    )


def is_scale(typed: TypedTable, column: str) -> bool:
    """An integer measure with few distinct values (a rating scale)."""
    if typed.typing[column].kind != "integer":
        return False
    return DIM_MIN <= typed.frame[column].nunique(dropna=True) <= SCALE_MAX_DISTINCT


def eta_squared(typed: TypedTable, dimension: str, measure: str) -> float | None:
    """SS_between / SS_total over rows with both values, in groups of >= MIN_GROUP_ROWS rows."""
    pairs = pd.DataFrame({"g": typed.frame[dimension], "v": typed.frame[measure]}).dropna()
    pairs["v"] = pairs["v"].astype("float64")
    sizes = pairs.groupby("g")["v"].transform("size")
    pairs = pairs[sizes >= MIN_GROUP_ROWS]
    if pairs["g"].nunique() < 2 or pairs["v"].nunique() < 2:
        return None
    mean = pairs["v"].mean()
    ss_total = float(((pairs["v"] - mean) ** 2).sum())
    stats = pairs.groupby("g")["v"].agg(["count", "mean"])
    ss_between = float((stats["count"] * (stats["mean"] - mean) ** 2).sum())
    return ss_between / ss_total


def _rank_bars(typed: TypedTable, keys: KeyColumns) -> list[BlockCandidate]:
    result = []
    for dimension, _ in keys.dimensions:
        for measure in keys.measures:
            if measure == dimension:
                continue
            score = eta_squared(typed, dimension, measure)
            if score is not None:
                result.append(_candidate("rank_bars", score, measure, dimension))
    return result


def _trends(typed: TypedTable, keys: KeyColumns) -> list[BlockCandidate]:
    if keys.time is None:
        return []
    column, grain = keys.time
    periods = periods_of(typed.frame[column], grain)
    rows = typed.frame.loc[periods.index]
    result = []
    for measure in keys.measures:
        values = rows[measure].astype("float64")
        stats = values.groupby(periods).agg(["count", "mean"]).sort_index()
        stats = stats[stats["count"] >= MIN_GROUP_ROWS]
        spread = typed.frame[measure].astype("float64").std()
        if len(stats) < MIN_TREND_PERIODS or not spread > 0:
            continue
        change = abs(stats["mean"].iloc[-1] - stats["mean"].iloc[0])
        result.append(_candidate("trend", TREND_WEIGHT * min(1.0, change / spread), measure))
    if not result and periods.nunique() >= 2:
        result.append(_candidate("trend", COUNT_TREND_SCORE))
    return result


def _distributions(typed: TypedTable, keys: KeyColumns) -> list[BlockCandidate]:
    return [
        _candidate("distribution", SCALE_DISTRIBUTION_SCORE if is_scale(typed, m) else DISTRIBUTION_SCORE, m)
        for m in keys.measures
        if typed.frame[m].notna().any()
    ]


def _shares(typed: TypedTable, keys: KeyColumns) -> list[BlockCandidate]:
    result = []
    for dimension, kind in keys.dimensions:
        if kind not in ("category", "boolean"):
            continue
        counts = typed.frame[dimension].value_counts(dropna=True)
        k = len(counts)
        if DIM_MIN <= k <= SHARE_MAX_VALUES:
            result.append(_candidate("share", counts.iloc[0] / counts.sum() - 1 / k, dimension=dimension))
    return result


def _associations(typed: TypedTable, keys: KeyColumns) -> list[BlockCandidate]:
    measures = set(keys.measures)
    if len(measures) < 2:
        return []
    return [
        _candidate("association", abs(pair.value), pair.a, second=pair.b)
        for pair in relationships(typed).top_pairs
        if pair.method == "spearman" and abs(pair.value) >= ASSOCIATION_MIN and {pair.a, pair.b} <= measures
    ]


def score_candidates(typed: TypedTable, keys: KeyColumns) -> list[BlockCandidate]:
    candidates = (
        _rank_bars(typed, keys)
        + _trends(typed, keys)
        + _distributions(typed, keys)
        + _shares(typed, keys)
        + _associations(typed, keys)
    )
    return sorted(candidates, key=lambda c: (-c.score, c.id))


def select_keys(typed: TypedTable) -> KeyColumns:
    """Key dimensions, up to 6 measures, the time column.

    Dimension-role columns come first, ranked by their best rank_bars score;
    rating scales only fill the slots left (a scale against another scale
    repeats their Spearman association).
    """
    measures = measures_of(typed)[:MAX_MEASURES]
    options = [(name, typed.typing[name].kind) for name in dimensions_of(typed, DIM_MAX)]
    options += [(name, "scale") for name in measures_of(typed) if is_scale(typed, name)]

    def best(option: tuple[str, str]) -> float:
        scores = [eta_squared(typed, option[0], m) for m in measures if m != option[0]]
        return max((s for s in scores if s is not None), default=0.0)

    order = {option: i for i, option in enumerate(options)}
    ranked = sorted(options, key=lambda option: (option[1] == "scale", -best(option), order[option]))
    time = time_key(typed)
    room = MAX_KEY_DIMENSIONS - (1 if time else 0)
    return KeyColumns(dimensions=ranked[:room], measures=measures, time=time)
