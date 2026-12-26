"""Columns that only restate another column (M15b).

Two kinds, both found once per typing on the whole file (filters never
change them):

- **Bracket:** a dimension D brackets a measure M when, over the rows where
  both are present (>= 95 % of the rows where D is present), D has >= 2
  groups, M has >= 2 distinct values, and the groups' [min, max] ranges of M
  follow each other without overlap (equal endpoints allowed). "Age bracket"
  against "Age" says nothing new; the pair is not a finding. When every
  group holds a single value, M must be whole numbers (a numeric code of D,
  1 = Low, 2 = Mid): a decimal per group is a lookup (a product's unit
  cost), a real attribute that stays.
- **Code <-> label:** two dimensions whose values map one to one, both ways
  ("DE" <-> "Germany"), on the rows where both are present (>= 95 % of the
  rows where either is). They are one concept: only the most readable column
  is kept. Many-to-one (country -> region) is a real hierarchy and stays.

Rules are strict: a real relationship must never be flagged.
"""

from dataclasses import dataclass, field

import numpy as np
import pandas as pd

BRACKET_COVERAGE = 0.95
BRACKET_MAX_GROUPS = 30
CODE_COVERAGE = 0.95
# Below this many rows a perfect pattern can be chance.
MIN_ROWS = 20


@dataclass(frozen=True)
class DerivedColumns:
    brackets: frozenset[tuple[str, str]] = frozenset()  # (measure, dimension)
    codes: tuple[tuple[str, str], ...] = ()  # (code column dropped, label column kept)
    # Column order of the file, so lists come out in that order.
    order: tuple[str, ...] = field(default=(), compare=False)

    @property
    def code_columns(self) -> frozenset[str]:
        return frozenset(code for code, _ in self.codes)

    def label_of(self, column: str) -> str | None:
        return next((label for code, label in self.codes if code == column), None)

    def brackets_of(self, dimension: str) -> list[str]:
        measures = [m for m, d in self.brackets if d == dimension]
        position = {name: i for i, name in enumerate(self.order)}
        return sorted(measures, key=lambda m: (position.get(m, len(position)), m))


def _codes(series: pd.Series) -> tuple[np.ndarray, int]:
    codes, uniques = pd.factorize(series, use_na_sentinel=True)
    return codes, len(uniques)


def _is_bracket(order: np.ndarray, starts: np.ndarray, values: np.ndarray, whole: bool) -> bool:
    """`order` = rows where D is present, sorted by D's code; `starts` = first
    position of each group in it; `values` = M as float64 (NaN = missing);
    `whole` = every present value of M is a whole number."""
    m = values[order]
    present = ~np.isnan(m)
    kept = int(present.sum())
    if kept < MIN_ROWS or kept < BRACKET_COVERAGE * len(order):
        return False
    counts = np.add.reduceat(present.astype(np.int64), starts)
    mins = np.minimum.reduceat(np.where(present, m, np.inf), starts)[counts > 0]
    maxs = np.maximum.reduceat(np.where(present, m, -np.inf), starts)[counts > 0]
    if len(mins) < 2 or mins.min() == maxs.max():
        return False
    if not whole and np.array_equal(mins, maxs):
        return False  # one decimal per group: a lookup, not ranges
    by_range = np.lexsort((maxs, mins))
    mins, maxs = mins[by_range], maxs[by_range]
    return bool(np.all(mins[1:] >= maxs[:-1]) and np.all(maxs[1:] > maxs[:-1]))


Factorised = dict[str, tuple[np.ndarray, int]]


def _find_brackets(frame: pd.DataFrame, factorised: Factorised, measures: list[str]) -> set[tuple[str, str]]:
    found: set[tuple[str, str]] = set()
    if not measures:
        return found
    values = {m: frame[m].to_numpy(dtype="float64", na_value=np.nan) for m in measures}
    whole = {m: bool(np.all(np.isnan(v) | (v == np.floor(v)))) for m, v in values.items()}
    for dimension, (codes, width) in factorised.items():
        if not 2 <= width <= BRACKET_MAX_GROUPS:
            continue
        rows = np.flatnonzero(codes >= 0)
        order = rows[np.argsort(codes[rows], kind="stable")]
        sorted_codes = codes[order]
        starts = np.flatnonzero(np.r_[True, sorted_codes[1:] != sorted_codes[:-1]])
        for measure in measures:
            if _is_bracket(order, starts, values[measure], whole[measure]):
                found.add((measure, dimension))
    return found


def _maps(a: np.ndarray, b: np.ndarray, width_a: int) -> bool:
    """True when every value of `a` meets a single value of `b`."""
    seen = np.full(width_a, -1, dtype=np.int64)
    seen[a] = b
    return bool(np.array_equal(seen[a], b))


def _one_to_one(a: np.ndarray, width_a: int, b: np.ndarray, width_b: int) -> bool:
    both = (a >= 0) & (b >= 0)
    kept = int(both.sum())
    either = int(((a >= 0) | (b >= 0)).sum())
    if kept < MIN_ROWS or kept < CODE_COVERAGE * either:
        return False
    a, b = a[both], b[both]
    if np.count_nonzero(np.bincount(a, minlength=width_a)) != np.count_nonzero(np.bincount(b, minlength=width_b)):
        return False
    return _maps(a, b, width_a) and _maps(b, a, width_b)


def _readability(series: pd.Series) -> tuple[float, float]:
    """Sort key, smaller = more readable: digit share, then longer text first."""
    distinct = [str(value) for value in series.dropna().unique()]
    chars = sum(len(text) for text in distinct)
    digits = sum(ch.isdigit() for text in distinct for ch in text)
    return (digits / chars if chars else 1.0, -(chars / len(distinct)) if distinct else 0.0)


def _find_codes(
    frame: pd.DataFrame, factorised: Factorised, prefer: frozenset[str] = frozenset()
) -> tuple[tuple[str, str], ...]:
    dimensions = list(factorised)
    # Without blanks, a 1:1 pair must have the same number of values: a free first check.
    complete = {d: bool((codes >= 0).all()) for d, (codes, _) in factorised.items()}
    parent = {d: d for d in dimensions}

    def root(name: str) -> str:
        while parent[name] != name:
            parent[name] = parent[parent[name]]
            name = parent[name]
        return name

    for i, first in enumerate(dimensions):
        a, width_a = factorised[first]
        for second in dimensions[i + 1 :]:
            b, width_b = factorised[second]
            if complete[first] and complete[second] and width_a != width_b:
                continue
            if root(first) != root(second) and _one_to_one(a, width_a, b, width_b):
                parent[root(second)] = root(first)

    groups: dict[str, list[str]] = {}
    for name in dimensions:
        groups.setdefault(root(name), []).append(name)
    position = {name: i for i, name in enumerate(dimensions)}
    pairs: list[tuple[str, str]] = []
    for members in groups.values():
        if len(members) < 2:
            continue
        label = min(members, key=lambda m: (m not in prefer, *_readability(frame[m]), position[m]))
        pairs.extend((member, label) for member in members if member != label)
    return tuple(sorted(pairs, key=lambda pair: position[pair[0]]))


def find_derived(
    frame: pd.DataFrame, dimensions: list[str], measures: list[str], prefer: frozenset[str] = frozenset()
) -> DerivedColumns:
    """`frame` is the typed frame; `dimensions` (>= 2 distinct values) and
    `measures` are in column order. A column in `prefer` (one the visitor
    calculated) is kept before a more readable one that maps to it."""
    if len(frame) < MIN_ROWS:
        return DerivedColumns(order=tuple(frame.columns))
    factorised = {d: _codes(frame[d]) for d in dimensions}
    return DerivedColumns(
        brackets=frozenset(_find_brackets(frame, factorised, measures)),
        codes=_find_codes(frame, factorised, prefer),
        order=tuple(frame.columns),
    )
