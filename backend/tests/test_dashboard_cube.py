"""Exact sparse cube of the dashboard pack: totals, slices, folding, caps."""

from decimal import Decimal

import pandas as pd

from app.services import dashboard_cube
from app.services.dashboard_candidates import KeyColumns, select_keys
from app.services.dashboard_cube import TOP_VALUES, build_cube, combine
from app.services.pack_numbers import decimal_of
from tests.pack_helpers import SURVEY, typed, typed_sample


def _exact(values: pd.Series) -> Decimal:
    return sum((decimal_of(v) for v in values.dropna()), Decimal(0))


def _value(cube, measure: str, s: list[str]) -> Decimal:
    i = [m.column for m in cube.measures].index(measure)
    return Decimal(s[i]) / 10 ** cube.measures[i].scale


def _codes(cube, column: str, *labels: str) -> set[int]:
    dim = next(d for d in cube.dimensions if d.column == column)
    return {dim.values.index(label) for label in labels}


def test_cube_totals_equal_pandas_on_survey():
    t = typed_sample(SURVEY)
    keys = select_keys(t)
    cube = build_cube(t, keys)
    rows, n, s = combine(cube, {})
    assert rows == len(t.frame)
    for i, m in enumerate(cube.measures):
        assert n[i] == int(t.frame[m.column].notna().sum())
        assert _value(cube, m.column, s) == _exact(t.frame[m.column])
    assert [m.column for m in cube.measures] == keys.measures
    assert cube.dimensions[0].column == "submitted_at" and cube.dimensions[0].kind == "time"
    assert cube.measures[[m.column for m in cube.measures].index("monthly_spend")].scale == 2


def test_filtered_slice_equals_pandas():
    t = typed_sample(SURVEY)
    cube = build_cube(t, select_keys(t))
    where = {"country": _codes(cube, "country", "Colombia"), "subscribed": _codes(cube, "subscribed", "true")}
    rows, n, s = combine(cube, where)
    mask = (t.frame["country"] == "Colombia") & (t.frame["subscribed"] == True)  # noqa: E712
    assert rows == int(mask.sum()) and rows > 0
    assert _value(cube, "monthly_spend", s) == _exact(t.frame.loc[mask, "monthly_spend"])
    assert n[cube.measures.index(next(m for m in cube.measures if m.column == "age"))] == int(
        t.frame.loc[mask, "age"].notna().sum()
    )


def test_time_range_slice_equals_pandas():
    t = typed_sample(SURVEY)
    cube = build_cube(t, select_keys(t))
    time = cube.dimensions[0]
    picked = set(range(1, 3))
    rows, _, s = combine(cube, {"submitted_at": picked})
    periods = t.frame["submitted_at"].dt.to_period("M").astype(str)
    mask = periods.isin([time.values[i] for i in picked])
    assert rows == int(mask.sum())
    assert _value(cube, "monthly_spend", s) == _exact(t.frame.loc[mask, "monthly_spend"])


def test_other_is_flag_not_label():
    # 14 distinct values; the literal "__other__" is the most frequent real value.
    values = ["__other__"] * 30 + [f"v{i:02d}" for i in range(13) for _ in range(20 - i)]
    t = typed({"c": values, "y": [str(i % 7) for i in range(len(values))]})
    keys = KeyColumns(dimensions=[("c", "category")], measures=["y"], time=None)
    cube = build_cube(t, keys)
    d = cube.dimensions[0]
    assert d.has_other and d.other_distinct == 2 and len(d.values) == TOP_VALUES
    assert d.values[0] == "__other__"
    rows, _, _ = combine(cube, {"c": {TOP_VALUES}})
    assert rows == (20 - 11) + (20 - 12)  # v11 and v12 folded
    assert combine(cube, {"c": {0}})[0] == 30


def test_top_values_ties_broken_by_label():
    values = [f"v{i:02d}" for i in range(14) for _ in range(5)]
    t = typed({"c": list(reversed(values))})
    cube = build_cube(t, KeyColumns(dimensions=[("c", "category")], measures=[], time=None))
    assert cube.dimensions[0].values == [f"v{i:02d}" for i in range(12)]


def test_missing_dimension_value_code_minus_one():
    t = typed({"c": ["a", "b", None, "a", None, "b"], "y": ["1", "2", "3", "4", "5", "6"]})
    cube = build_cube(t, KeyColumns(dimensions=[("c", "category")], measures=["y"], time=None))
    missing = [cell for cell in cube.cells if cell.k == [-1]]
    assert len(missing) == 1 and missing[0].rows == 2 and missing[0].s == ["8"]
    assert combine(cube, {})[0] == 6
    assert not cube.dimensions[0].has_other


def test_missing_measure_counts_rows_not_n():
    t = typed({"c": ["a", "a", "b"], "y": ["1.5", None, "2"]})
    cube = build_cube(t, KeyColumns(dimensions=[("c", "category")], measures=["y"], time=None))
    a = next(cell for cell in cube.cells if cell.k == [0])
    assert (a.rows, a.n, a.s) == (2, [1], ["15"])


def test_scale_and_boolean_labels():
    t = typed({"r": ["1", "2", "2", "3"] * 5, "b": ["yes", "no", "yes", "yes"] * 5})
    keys = KeyColumns(dimensions=[("r", "scale"), ("b", "boolean")], measures=[], time=None)
    cube = build_cube(t, keys)
    assert cube.dimensions[0].values == ["2", "1", "3"]
    assert cube.dimensions[1].values == ["true", "false"]
    assert cube.dimensions[0].kind == "scale"


def test_huge_values_stay_exact():
    t = typed({"c": ["a", "a", "b"], "y": ["1e300", "1e300", "-2.5"]})
    cube = build_cube(t, KeyColumns(dimensions=[("c", "category")], measures=["y"], time=None))
    assert cube.measures[0].scale == 1
    a = next(cell for cell in cube.cells if cell.k == [0])
    assert Decimal(a.s[0]) == Decimal("2e301")
    assert combine(cube, {})[2] == [str(int(Decimal("2e301")) - 25)]


def test_cell_cap_drops_lowest_priority_dimension(monkeypatch):
    monkeypatch.setattr(dashboard_cube, "MAX_CELLS", 50)
    t = typed_sample(SURVEY)
    keys = select_keys(t)
    cube = build_cube(t, keys)
    names = [c for c, _ in keys.dimensions]
    assert cube.dropped_dimensions and cube.dropped_dimensions[0] == names[-1]
    assert cube.dropped_dimensions == list(reversed(names))[: len(cube.dropped_dimensions)]
    assert len(cube.cells) <= 50
    assert cube.dimensions[0].kind == "time"
    assert combine(cube, {})[0] == len(t.frame)


def test_time_never_folded():
    months = [f"{2024 + (m // 12)}-{m % 12 + 1:02d}-15" for m in range(20)]
    t = typed({"d": months, "y": [str(m) for m in range(20)]})
    keys = KeyColumns(dimensions=[], measures=["y"], time=("d", "month"))
    cube = build_cube(t, keys)
    d = cube.dimensions[0]
    assert d.kind == "time" and len(d.values) == 20 and not d.has_other
    assert d.values[0] == "2024-01" and d.values[-1] == "2025-08"


def test_time_range_fills_empty_periods():
    t = typed({"d": ["2026-01-10", "2026-04-10", "2026-04-11"]})
    cube = build_cube(t, KeyColumns(dimensions=[], measures=[], time=("d", "month")))
    assert cube.dimensions[0].values == ["2026-01", "2026-02", "2026-03", "2026-04"]
    assert sorted(cell.k[0] for cell in cube.cells) == [0, 3]
