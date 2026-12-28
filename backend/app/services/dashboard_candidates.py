"""Rank the findings a dashboard can show and pick the cube's key columns.

Every score is computed here, in Python, from the typed rows. Formulas and
thresholds: docs/METRICS.md, "Dashboard pack".
"""

from dataclasses import dataclass

import numpy as np
import pandas as pd

from app.core.errors import AppError
from app.schemas.dashboard import BlockCandidate, BlockType
from app.schemas.errors import ErrorDetail
from app.services.explore import dimensions_of, measures_of, periods_of, relationships, time_key
from app.services.typing_rules import TypedTable

MAX_KEY_DIMENSIONS = 4
MAX_MEASURES = 6
DIM_MIN = 2
DIM_MAX = 30
# Columns with more values (countries, cities) can be chosen, never picked by
# default: a block shows the most frequent ones and folds the rest into Other.
DIM_OFFER_MAX = 1000
SCALE_MAX_DISTINCT = 11
MIN_GROUP_ROWS = 5
ASSOCIATION_MIN = 0.3

MIN_TREND_PERIODS = 3
TREND_WEIGHT = 0.8
COUNT_TREND_SCORE = 0.1
SCALE_DISTRIBUTION_SCORE = 0.3
DISTRIBUTION_SCORE = 0.15
SHARE_MAX_VALUES = 6
# Weak dimension (M15b): many blanks or nearly one value per row.
WEAK_MISSING_SHARE = 0.2
WEAK_DISTINCT_RATIO = 0.5
WEAK_DIMENSION_WEIGHT = 0.5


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


def has_many_missing(typed: TypedTable, column: str) -> bool:
    """More than 20 % blank, or nothing at all."""
    series = typed.frame[column]
    present = int(series.notna().sum())
    return not present or (len(series) - present) / len(series) > WEAK_MISSING_SHARE


def is_weak(typed: TypedTable, column: str) -> bool:
    """More than 20 % blank, or more than one distinct value per two present rows."""
    if has_many_missing(typed, column):
        return True
    series = typed.frame[column]
    return series.nunique(dropna=True) / int(series.notna().sum()) > WEAK_DISTINCT_RATIO


class EtaScorer:
    """eta² of (dimension, measure) pairs over one typed table.

    Each column is factorised or converted once and each pair is scored
    once, however often key selection and candidate scoring ask for it.
    Group order and every pandas reduction match the plain group-by
    version, so scores are bit-for-bit the same.
    """

    def __init__(self, typed: TypedTable) -> None:
        self.typed = typed
        self._codes: dict[str, np.ndarray] = {}
        self._values: dict[str, np.ndarray] = {}
        self._scores: dict[tuple[str, str], float | None] = {}

    def _codes_of(self, column: str) -> np.ndarray:
        if column not in self._codes:
            # sort=True: codes follow the sorted values, like groupby's groups
            self._codes[column] = pd.factorize(self.typed.frame[column], sort=True, use_na_sentinel=True)[0]
        return self._codes[column]

    def _values_of(self, column: str) -> np.ndarray:
        if column not in self._values:
            self._values[column] = self.typed.frame[column].astype("float64").to_numpy()
        return self._values[column]

    def score(self, dimension: str, measure: str) -> float | None:
        key = (dimension, measure)
        if key not in self._scores:
            self._scores[key] = self._score(dimension, measure)
        return self._scores[key]

    def _score(self, dimension: str, measure: str) -> float | None:
        codes, values = self._codes_of(dimension), self._values_of(measure)
        keep = (codes >= 0) & ~np.isnan(values)
        codes, values = codes[keep], values[keep]
        if not len(codes):
            return None
        sizes = np.bincount(codes)
        big = sizes >= MIN_GROUP_ROWS
        rows = big[codes]
        codes, values = codes[rows], values[rows]
        if int(big.sum()) < 2 or np.unique(values).size < 2:
            return None
        series = pd.Series(values)
        mean = series.mean()
        ss_total = float(((series - mean) ** 2).sum())
        stats = series.groupby(codes).agg(["count", "mean"])
        ss_between = float((stats["count"] * (stats["mean"] - mean) ** 2).sum())
        return ss_between / ss_total


def eta_squared(typed: TypedTable, dimension: str, measure: str) -> float | None:
    """SS_between / SS_total over rows with both values, in groups of >= MIN_GROUP_ROWS rows."""
    return EtaScorer(typed).score(dimension, measure)


def _rank_bars(typed: TypedTable, keys: KeyColumns, scorer: EtaScorer) -> list[BlockCandidate]:
    result = []
    brackets = typed.derived.brackets
    for dimension, _ in keys.dimensions:
        weight = WEAK_DIMENSION_WEIGHT if is_weak(typed, dimension) else 1.0
        for measure in keys.measures:
            if measure == dimension or (measure, dimension) in brackets:
                continue
            score = scorer.score(dimension, measure)
            if score is not None:
                result.append(_candidate("rank_bars", weight * score, measure, dimension))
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


def score_candidates(
    typed: TypedTable, keys: KeyColumns, scorer: EtaScorer | None = None
) -> list[BlockCandidate]:
    """`scorer` lets build_pack reuse the eta² already computed by select_keys."""
    candidates = (
        _rank_bars(typed, keys, scorer or EtaScorer(typed))
        + _trends(typed, keys)
        + _distributions(typed, keys)
        + _shares(typed, keys)
        + _associations(typed, keys)
    )
    return sorted(candidates, key=lambda c: (-c.score, c.id))


def ordered_measures(typed: TypedTable) -> list[str]:
    """Every column that can be measured: calculated ones first (the visitor
    asked for them), then the fewest missing values."""
    measures = measures_of(typed)
    first = [name for name in measures if name in typed.calculated]
    return first + [name for name in measures if name not in typed.calculated]


def key_measures(typed: TypedTable) -> list[str]:
    """The measures of the automatic cube, 6 in all."""
    return ordered_measures(typed)[:MAX_MEASURES]


def chosen_measures(typed: TypedTable, chosen: list[str]) -> list[str]:
    """The visitor's measures (M21), validated, in their order."""
    if len(chosen) > MAX_MEASURES:
        raise AppError(
            422,
            "invalid_measures",
            f"At most {MAX_MEASURES} columns can be measured.",
            [ErrorDetail(field="measures", message=f"{len(chosen)} > {MAX_MEASURES}")],
        )
    known = set(measures_of(typed))
    for i, name in enumerate(chosen):
        if name not in known or name in chosen[:i]:
            reason = "cannot be measured" if name not in known else "is chosen twice"
            raise AppError(
                422,
                "invalid_measures",
                f"Column {name!r} {reason}.",
                [ErrorDetail(field="column", message=name)],
            )
    return list(chosen)


def _has_many_values(typed: TypedTable, column: str) -> bool:
    return typed.frame[column].nunique(dropna=True) > DIM_MAX


def _ranked_options(
    typed: TypedTable, measures: list[str], scorer: EtaScorer
) -> list[tuple[str, str, bool]]:
    options = [(name, typed.typing[name].kind) for name in dimensions_of(typed, DIM_OFFER_MAX)]
    options += [(name, "scale") for name in measures_of(typed) if is_scale(typed, name)]

    brackets = typed.derived.brackets

    def best(option: tuple[str, str]) -> float:
        scores = [scorer.score(option[0], m) for m in measures if m != option[0] and (m, option[0]) not in brackets]
        return max((s for s in scores if s is not None), default=0.0)

    order = {option: i for i, option in enumerate(options)}
    weak = {option: is_weak(typed, option[0]) for option in options}
    many = {option: _has_many_values(typed, option[0]) for option in options}
    added = {option: option[1] != "scale" and option[0] in typed.calculated for option in options}
    ranked = sorted(
        options,
        key=lambda option: (not added[option], many[option], option[1] == "scale", weak[option], -best(option), order[option]),
    )
    return [(name, kind, weak[(name, kind)]) for name, kind in ranked]


def key_options(typed: TypedTable, scorer: EtaScorer | None = None) -> list[tuple[str, str, bool]]:
    """Every column that may be a key dimension: (column, kind, weak), best first.

    Dimension-role columns come first, ranked by their best rank_bars score;
    rating scales come after them (a scale against another scale repeats
    their Spearman association). Weak dimensions (M15b) come after every
    other dimension; a measure's own brackets do not count as a score.
    Columns with more than DIM_MAX values (M22) close the list.
    Calculated dimensions (M20) come before all others.
    """
    scorer = scorer or EtaScorer(typed)
    return _ranked_options(typed, key_measures(typed), scorer)


def _chosen_dimensions(
    options: list[tuple[str, str, bool]], chosen: list[str], time: tuple[str, str] | None, room: int
) -> list[tuple[str, str]]:
    """The visitor's key columns (M18), validated, in their order."""
    if len(chosen) > room:
        raise AppError(
            422,
            "invalid_keys",
            f"At most {room} key column(s) can be chosen.",
            [ErrorDetail(field="keys", message=f"{len(chosen)} > {room}")],
        )
    kinds = {name: kind for name, kind, _ in options}
    seen: set[str] = set()
    dimensions: list[tuple[str, str]] = []
    for name in chosen:
        if name in seen or name not in kinds or (time is not None and name == time[0]):
            reason = "is chosen twice" if name in seen else "cannot be a key column"
            raise AppError(
                422,
                "invalid_keys",
                f"Column {name!r} {reason}.",
                [ErrorDetail(field="column", message=name)],
            )
        seen.add(name)
        dimensions.append((name, kinds[name]))
    return dimensions


def select_keys(
    typed: TypedTable,
    scorer: EtaScorer | None = None,
    chosen: list[str] | None = None,
    options: list[tuple[str, str, bool]] | None = None,
    measures: list[str] | None = None,
) -> KeyColumns:
    """Key dimensions, up to 6 measures, the time column.

    Automatic: the best `key_options` fill the free slots. With `chosen`
    (non-empty, M18) those columns are validated and used in their order;
    any problem raises 422 invalid_keys. `options`, when given, must be
    key_options(typed), so the ranking is not computed twice. `measures`
    comes from chosen_measures; it does not change the dimensions (M21).
    """
    scorer = scorer or EtaScorer(typed)
    if options is None:
        options = key_options(typed, scorer)
    time = time_key(typed)
    room = MAX_KEY_DIMENSIONS - (1 if time else 0)
    if chosen:
        dimensions = _chosen_dimensions(options, chosen, time, room)
    else:
        dimensions = [(name, kind) for name, kind, _ in options if not _has_many_values(typed, name)][:room]
    return KeyColumns(dimensions=dimensions, measures=measures or key_measures(typed), time=time)
