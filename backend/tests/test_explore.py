import random
import statistics
from datetime import date, timedelta

import pandas as pd
import pytest

from app.services.explore import group_comparisons, overview, relationships, time_series
from app.services.typing_rules import type_table


def _typed(data: dict, overrides=None):
    return type_table(pd.DataFrame(data, dtype=object), overrides)


def test_overview_completeness():
    typed = _typed({"a": ["x", None], "b": ["1", "2"]})
    result = overview(typed, 0)
    assert result.rows == 2 and result.columns == 2
    assert result.completeness_pct == 75.0
    assert result.kinds == {"constant": 1, "integer": 1}


def _days(start: date, count: int, step: int) -> list[str]:
    return [(start + timedelta(days=i * step)).isoformat() for i in range(count)]


@pytest.mark.parametrize(
    ("count", "step", "grain", "first_label"),
    [
        (10, 9, "day", "2026-01-05"),  # 81 days
        (12, 60, "month", "2026-01"),  # ~660 days
        (5, 400, "year", "2026"),  # ~1600 days
    ],
)
def test_time_series_grain(count, step, grain, first_label):
    days = _days(date(2026, 1, 5), count, step)
    typed = _typed({"d": days, "v": [str(i) for i in range(count)]})
    series = time_series(typed)
    assert series.column == "d"
    assert series.grain == grain
    assert series.periods[0].period == first_label


def test_time_series_keeps_empty_months():
    typed = _typed({"d": ["2026-01-10", "2026-01-20", "2026-04-02", "2026-06-01"], "v": ["1", "2", "3", "4"]})
    series = time_series(typed)
    assert series.grain == "month"
    labels = [p.period for p in series.periods]
    assert labels == ["2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06"]
    january, february = series.periods[0], series.periods[1]
    assert january.count == 2 and january.sums == {"v": 3.0}
    assert february.count == 0 and february.sums == {"v": None}


def test_time_series_absent_without_time_column():
    assert time_series(_typed({"a": ["x", "y"], "b": ["1", "2"]})) is None


def test_spearman_monotonic_and_small_pairs():
    x = [str(i) for i in range(1, 21)]
    typed = _typed(
        {
            "x": x,
            "y": [str(int(v) ** 3) for v in x],
            "few": [str(i * 1.5) for i in range(5)] + [None] * 15,
        }
    )
    rel = relationships(typed)
    ix, iy, ifew = rel.measures.index("x"), rel.measures.index("y"), rel.measures.index("few")
    assert rel.spearman[ix][iy] == 1.0
    assert rel.spearman[ix][ifew] is None
    assert rel.top_pairs[0].method == "spearman"
    assert {rel.top_pairs[0].a, rel.top_pairs[0].b} == {"x", "y"}
    assert rel.top_pairs[0].n == 20


def test_cramers_v_identical_and_independent():
    rng = random.Random(7)
    first = [rng.choice("abc") for _ in range(900)]
    typed = _typed(
        {
            "first": first,
            # 10 % blanks: too few shared rows for a code/label pair (M15b),
            # still identical where both are present
            "copy": [f"k{v}" if i % 10 else None for i, v in enumerate(first)],
            "noise": [rng.choice("xyz") for _ in range(900)],
            "n": [str(i) for i in range(900)],
        }
    )
    rel = relationships(typed)
    names = rel.dimensions
    v = rel.cramers_v
    assert v[names.index("first")][names.index("copy")] == 1.0
    assert v[names.index("first")][names.index("noise")] < 0.1


def test_relationship_limits():
    data = {f"m{i}": [str(i * j) for j in range(1, 13)] for i in range(1, 18)}
    data.update({f"d{i}": [("a", "b", "c")[(i + j) % 3] for j in range(12)] for i in range(17)})
    data["wide"] = [f"w{j}" for j in range(12)]  # 12 categories: allowed (<= 50)
    rel = relationships(_typed(data))
    assert len(rel.measures) == 15
    assert len(rel.dimensions) == 15
    assert len(rel.top_pairs) <= 5
    for pair in rel.top_pairs:
        assert pair.a != pair.b


def test_top_pairs_unique_and_sorted():
    x = [str(i) for i in range(30)]
    typed = _typed({"x": x, "y": [str(30 - i) for i in range(30)], "z": [str((i * 7) % 11) for i in range(30)]})
    pairs = relationships(typed).top_pairs
    keys = [frozenset((p.a, p.b)) for p in pairs]
    assert len(keys) == len(set(keys))
    values = [abs(p.value) for p in pairs]
    assert values == sorted(values, reverse=True)
    assert pairs[0].value == -1.0


def _survey(rows: int = 200):
    rng = random.Random(3)
    return {
        "region": [rng.choice(["north", "south", "east"]) for _ in range(rows)],
        "member": [rng.choice(["yes", "no"]) for _ in range(rows)],
        "rare": [rng.choice(["a", "b"]) if i % 2 else None for i in range(rows)],
        "spend": [f"{rng.uniform(1, 100):.2f}" for _ in range(rows)],
        "visits": [str(rng.randint(1, 9)) for _ in range(rows)],
        "comment": [f"Free comment number {i} that is long enough to be text here." for i in range(rows)],
    }


def test_group_comparisons_shape():
    comparisons = group_comparisons(_typed(_survey()))
    assert len(comparisons) == 4
    assert {c.dimension for c in comparisons} == {"region", "member"}
    assert {c.measure for c in comparisons} == {"spend", "visits"}
    for comparison in comparisons:
        counts = [g.n for g in comparison.groups]
        assert counts == sorted(counts, reverse=True)
        assert comparison.dimension != "comment"


def test_group_means_cross_check():
    data = _survey()
    comparisons = group_comparisons(_typed(data))
    spend_by_region = next(c for c in comparisons if c.dimension == "region" and c.measure == "spend")
    for group in spend_by_region.groups:
        raw = [float(s) for r, s in zip(data["region"], data["spend"]) if r == group.value]
        assert group.n == len(raw)
        assert group.mean == pytest.approx(statistics.mean(raw), abs=1e-4)
        assert group.median == pytest.approx(statistics.median(raw), abs=1e-4)


def test_small_groups_flagged_and_capped():
    labels = [f"g{i:02d}" for i in range(20)]
    values = labels * 3 + ["g00"] * 40
    typed = _typed({"g": values, "v": [str(i) for i in range(len(values))]})
    groups = group_comparisons(typed)[0].groups
    assert len(groups) == 20
    assert groups[0].value == "g00" and groups[0].small is False
    assert groups[-1].small is True


def _reference_cramers_v(a: pd.Series, b: pd.Series):
    """The crosstab version used before M15a, kept verbatim as the reference."""
    import math

    from app.services.explore import MIN_PAIR_ROWS
    from app.services.profiling import clean_float

    both = pd.DataFrame({"a": a, "b": b}).dropna()
    n = len(both)
    if n < MIN_PAIR_ROWS:
        return None, n
    table = pd.crosstab(both["a"], both["b"]).to_numpy(dtype="float64")
    rows, cols = table.shape
    if min(rows, cols) < 2:
        return None, n
    expected = table.sum(axis=1, keepdims=True) * table.sum(axis=0, keepdims=True) / n
    chi2 = float(((table - expected) ** 2 / expected).sum())
    return clean_float(math.sqrt(chi2 / (n * (min(rows, cols) - 1)))), n


def _cramers_pairs():
    from pathlib import Path

    from app.services.explore import MATRIX_MAX_CATEGORIES, dimensions_of
    from app.services.tabular import TableLimits, load_table

    sample = Path(__file__).resolve().parents[2] / "frontend" / "public" / "samples" / "nodux-survey-sample-synthetic.csv"
    limits = TableLimits(max_bytes=5_000_000, max_rows=50_000, max_columns=200, max_cells=1_000_000)
    typed = type_table(load_table(sample.read_bytes(), sample.name, limits).frame)
    dims = dimensions_of(typed, MATRIX_MAX_CATEGORIES)
    pairs = [(typed.frame[dims[i]], typed.frame[dims[j]]) for i in range(len(dims)) for j in range(i + 1, len(dims))]
    rng = random.Random(7)
    size = 400
    a = [rng.choice("pqrs") if rng.random() > 0.3 else None for _ in range(size)]
    # "z" and "w" only appear on rows where the other side is missing
    b = [("z" if rng.random() < 0.5 else "w") if left is None else rng.choice("xyz"[:2]) for left in a]
    b = [None if rng.random() < 0.3 and value in "xy" else value for value in b]
    pairs.append((pd.Series(a, dtype=object), pd.Series(b, dtype=object)))
    pairs.append((pd.Series(["u"] * 5 + [None] * 20, dtype=object), pd.Series(["v"] * 25, dtype=object)))
    return pairs


def test_cramers_v_matches_crosstab_reference():
    from app.services.explore import cramers_v_codes

    pairs = _cramers_pairs()
    assert len(pairs) >= 4
    for a, b in pairs:
        expected, expected_n = _reference_cramers_v(a, b)
        value, n = cramers_v_codes(pd.factorize(a)[0], pd.factorize(b)[0])
        assert n == expected_n
        if expected is None:
            assert value is None
        else:
            assert value is not None and abs(value - expected) < 1e-12


# ---------------------------------------------------------------- derived columns (M15b)


def test_code_column_not_a_dimension():
    from app.services.explore import dimensions_of
    from tests.pack_helpers import typed_derived

    t = typed_derived()
    dims = dimensions_of(t, 50)
    assert "country_code" not in dims and "country" in dims and "region" in dims
    pairs = {frozenset((p.a, p.b)) for p in relationships(t).top_pairs}
    assert frozenset(("country_code", "country")) not in pairs


def test_group_comparisons_skip_bracket():
    from tests.pack_helpers import typed_derived

    comparisons = group_comparisons(typed_derived())
    assert comparisons
    assert not [c for c in comparisons if (c.measure, c.dimension) == ("age", "age_bracket")]
    assert [c for c in comparisons if (c.measure, c.dimension) == ("spend", "age_bracket")]


def test_derived_ignores_filters():
    from app.schemas.explore import FilterClause
    from app.services.explore import explore_dataset
    from scripts.make_pack_fixtures import DERIVED_NAME, derived_csv
    from tests.pack_helpers import LIMITS
    from app.services.tabular import load_table

    loaded = load_table(derived_csv(), DERIVED_NAME, LIMITS)
    whole = explore_dataset(loaded, DERIVED_NAME, None, [])
    clause = FilterClause(column="age_bracket", op="eq", value="18-29")
    part = explore_dataset(loaded, DERIVED_NAME, None, [clause])
    assert part.overview.rows < whole.overview.rows
    links = {c.name: c.derived_from for c in whole.profile.columns}
    assert {c.name: c.derived_from for c in part.profile.columns} == links
    assert [link.model_dump() for link in links["age_bracket"]] == [{"column": "age", "relation": "bracket"}]
