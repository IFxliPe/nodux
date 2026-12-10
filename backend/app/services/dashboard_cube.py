"""Exact sparse cube of the dashboard pack.

Each cell is one combination of key-dimension codes with its row count and,
per key measure, the non-null count and the exact scaled sum. The browser
only adds cells and divides (number rule, docs/METRICS.md "Dashboard pack").
"""

import numpy as np
import pandas as pd

from app.schemas.dashboard import Cube, CubeCell, CubeDimension, CubeMeasure
from app.services.dashboard_candidates import KeyColumns
from app.services.explore import periods_of
from app.services.pack_numbers import scale_of, scaled
from app.services.profiling import value_label
from app.services.typing_rules import TypedTable

TOP_VALUES = 12
MAX_CELLS = 20_000
MISSING = -1

# Scaled values below 10**18 are split into two parts below 10**9 so pandas
# can add them as float64: every partial sum stays an integer under 2**53
# (1M rows x 10**9), hence exact. Larger values take the slow Python path.
_SPLIT = 10**9
_FAST_LIMIT = 10**18


def _time_dimension(series: pd.Series, grain: str) -> tuple[CubeDimension, pd.Series]:
    present = periods_of(series, grain)
    values: list[str] = []
    codes = pd.Series(MISSING, index=series.index, dtype="int64")
    if not present.empty:
        full = pd.period_range(present.min(), present.max())
        position = {period: i for i, period in enumerate(full)}
        codes.loc[present.index] = present.map(position).astype("int64")
        values = [str(period) for period in full]
    dimension = CubeDimension(column=str(series.name), kind="time", values=values, has_other=False, other_distinct=0)
    return dimension, codes


def _value_dimension(series: pd.Series, kind: str) -> tuple[CubeDimension, pd.Series]:
    label_kind = "integer" if kind == "scale" else kind
    labels: dict[object, str] = {}
    counts: dict[str, int] = {}
    for value, count in series.value_counts(dropna=True).items():
        label = value_label(value, label_kind)
        labels[value] = label
        counts[label] = counts.get(label, 0) + int(count)
    ordered = [label for label, _ in sorted(counts.items(), key=lambda item: (-item[1], item[0]))]
    kept, folded = ordered[:TOP_VALUES], ordered[TOP_VALUES:]
    code_of = {label: i for i, label in enumerate(kept)}
    other = len(kept)
    mapping = {value: code_of.get(label, other) for value, label in labels.items()}
    codes = series.map(mapping).fillna(MISSING).astype("int64")
    dimension = CubeDimension(
        column=str(series.name), kind=kind, values=kept, has_other=bool(folded), other_distinct=len(folded)
    )
    return dimension, codes


def _measure_sums(column: pd.Series, scale: int, codes: pd.DataFrame, names: list[str]) -> pd.Series:
    """Exact scaled sum per group, as Python ints, indexed like the groupby."""
    present = column.dropna()
    exact = {value: scaled(value, scale) for value in present.unique()}
    if all(abs(number) < _FAST_LIMIT for number in exact.values()):
        parts = {value: divmod(number, _SPLIT) for value, number in exact.items()}
        frame = codes.assign(
            hi=column.map({v: p[0] for v, p in parts.items()}).fillna(0.0),
            lo=column.map({v: p[1] for v, p in parts.items()}).fillna(0.0),
        )
        sums = frame.groupby(names, sort=True)[["hi", "lo"]].sum()
        return pd.Series(
            [int(hi) * _SPLIT + int(lo) for hi, lo in zip(sums["hi"], sums["lo"], strict=True)], index=sums.index
        )
    frame = codes.assign(v=column.map(exact).astype(object))
    return frame.groupby(names, sort=True)["v"].agg(lambda s: sum(int(x) for x in s.dropna()))


def _build(typed: TypedTable, keys: KeyColumns, dimensions: list[tuple[str, str]], limit: int | None) -> Cube | None:
    """The cube, or None when it would hold more than ``limit`` cells."""
    frame = typed.frame
    built = []
    if keys.time:
        built.append(_time_dimension(frame[keys.time[0]], keys.time[1]))
    built += [_value_dimension(frame[name], kind) for name, kind in dimensions]
    names = [f"d{i}" for i in range(len(built))]
    codes = pd.DataFrame({name: codes for name, (_, codes) in zip(names, built, strict=True)}, index=frame.index)
    if not names:  # no dimension: one cell holding the totals
        names = ["_all"]
        codes = pd.DataFrame({"_all": np.zeros(len(frame), dtype="int64")}, index=frame.index)
    grouped = codes.groupby(names, sort=True)
    if limit is not None and grouped.ngroups > limit:
        return None

    sizes = grouped.size()
    measures, counts, sums = [], [], []
    for name in keys.measures:
        column = frame[name].astype("float64")
        scale, rounded = scale_of(column.dropna())
        measures.append(CubeMeasure(column=name, scale=scale, rounded=rounded))
        counts.append(column.notna().groupby([codes[n] for n in names], sort=True).sum().reindex(sizes.index))
        sums.append(_measure_sums(column, scale, codes, names).reindex(sizes.index))

    # Plain lists: one .iloc per cell and measure was most of the time.
    row_sizes = sizes.tolist()
    count_lists = [count.tolist() for count in counts]
    sum_lists = [total.tolist() for total in sums]
    cells = []
    for position, key in enumerate(sizes.index):
        k = [] if names == ["_all"] else [int(code) for code in (key if isinstance(key, tuple) else (key,))]
        cells.append(
            CubeCell(
                k=k,
                rows=int(row_sizes[position]),
                n=[int(count[position]) for count in count_lists],
                s=[str(int(total[position])) for total in sum_lists],
            )
        )
    return Cube(dimensions=[dim for dim, _ in built], measures=measures, cells=cells, dropped_dimensions=[])


def build_cube(typed: TypedTable, keys: KeyColumns) -> Cube:
    """Cube over the time key (first) and the key dimensions, under MAX_CELLS.

    Over the cap, the last (lowest-priority) non-time dimension is dropped
    and the cube rebuilt; dropped names are recorded in order.
    """
    dimensions = list(keys.dimensions)
    dropped: list[str] = []
    while True:
        # The time key alone is never folded nor dropped, whatever its size.
        cube = _build(typed, keys, dimensions, MAX_CELLS if dimensions else None)
        if cube is not None:
            cube.dropped_dimensions = dropped
            return cube
        dropped.append(dimensions.pop()[0])


def combine(cube: Cube, where: dict[str, set[int]]) -> tuple[int, list[int], list[str]]:
    """Rows, non-null count and scaled sum per measure of the cells matching ``where``.

    The browser does the same additions with BigInt (M14b); parity fixtures
    are built from this function.
    """
    index = {dim.column: i for i, dim in enumerate(cube.dimensions)}
    tests = [(index[column], codes) for column, codes in where.items()]
    rows = 0
    counts = [0] * len(cube.measures)
    sums = [0] * len(cube.measures)
    for cell in cube.cells:
        if all(cell.k[i] in codes for i, codes in tests):
            rows += cell.rows
            for j in range(len(cube.measures)):
                counts[j] += cell.n[j]
                sums[j] += int(cell.s[j])
    return rows, counts, [str(total) for total in sums]
