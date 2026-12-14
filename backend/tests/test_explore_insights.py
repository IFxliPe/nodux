import random
from datetime import date, timedelta

import pandas as pd

from app.services.explore import relationships, time_series
from app.services.explore_insights import build_insights
from app.services.profiling import profile_columns
from app.services.typing_rules import type_table


def _run(data: dict):
    typed = type_table(pd.DataFrame(data, dtype=object))
    insights, limitations = build_insights(
        typed, profile_columns(typed), relationships(typed), time_series(typed)
    )
    return {i.code: i for i in insights}, {l.code: l for l in limitations}, insights


def _codes(data: dict) -> set[str]:
    return set(_run(data)[0])


def _filler(n: int) -> list[str]:
    return [("a", "b")[i % 2] for i in range(n)]


# ------------------------------------------------------------ strong_association


def test_strong_spearman_fires():
    x = list(range(40))
    insights, _, _ = _run({"x": [str(v) for v in x], "y": [str(v * 2) for v in x]})
    found = insights["strong_association"]
    assert {found.params["a"], found.params["b"]} == {"x", "y"}
    assert found.params["method"] == "spearman"
    assert found.params["value"] == 1.0


def test_weak_spearman_does_not_fire():
    rng = random.Random(1)
    x = [rng.random() for _ in range(200)]
    y = [rng.random() for _ in range(200)]
    assert "strong_association" not in _codes({"x": [f"{v:.4f}" for v in x], "y": [f"{v:.4f}" for v in y]})


def test_cramers_v_threshold():
    rng = random.Random(5)
    first = [rng.choice("abc") for _ in range(300)]
    # 10 % blanks: not a code/label pair (M15b), identical where both present
    copy = [f"k{v}" if i % 10 else None for i, v in enumerate(first)]
    noise = [rng.choice("xyz") for _ in range(300)]
    assert "strong_association" in _codes({"first": first, "copy": copy})
    # a full 1:1 code column only restates its label: no finding
    assert "strong_association" not in _codes({"first": first, "code": [f"k{v}" for v in first]})
    assert "strong_association" not in _codes({"first": first, "noise": noise})


# ------------------------------------------------------------ dominant_category


def test_dominant_category_fires_at_half():
    values = ["a"] * 10 + ["b"] * 5 + ["c"] * 5
    insights, _, _ = _run({"c": values, "n": [str(i % 7) for i in range(20)]})
    found = insights["dominant_category"]
    assert found.params == {"column": "c", "value": "a", "share_pct": 50.0}


def test_dominant_category_below_half_or_two_categories():
    assert "dominant_category" not in _codes({"c": ["a"] * 9 + ["b"] * 6 + ["c"] * 5, "n": _filler(20)})
    assert "dominant_category" not in _codes({"c": ["a"] * 15 + ["b"] * 5, "n": [str(i % 7) for i in range(20)]})


# ------------------------------------------------------------ outliers


def test_outliers_fire_at_five_percent():
    values = [str(10 + i % 5) for i in range(19)] + ["1000"]
    insights, _, _ = _run({"v": values, "k": _filler(20)})
    assert insights["outliers"].params == {"column": "v", "outliers": 1, "share_pct": 5.0}


def test_outliers_below_five_percent():
    values = [str(10 + i % 5) for i in range(21)] + ["1000"]
    assert "outliers" not in _codes({"v": values, "k": _filler(22)})


# ------------------------------------------------------------ high_missing


def test_high_missing_threshold():
    fires = ["1", "2", "3", None, None, "4", "5", "6", "7", "8"]  # 20 % is not > 20 %
    assert "high_missing" not in _codes({"v": fires, "k": _filler(10)})
    fires[0] = None  # 30 %
    insights, _, _ = _run({"v": fires, "k": _filler(10)})
    assert insights["high_missing"].params == {"column": "v", "missing_pct": 30.0}


# ------------------------------------------------------------ period_change


def _monthly(counts: list[int]) -> dict:
    days: list[str] = []
    for month, count in enumerate(counts, start=1):
        days += [date(2026, month, 1 + (i % 28)).isoformat() for i in range(count)]
    return {"d": days, "k": _filler(len(days))}


def test_period_change_fires_at_twenty_percent():
    insights, _, _ = _run(_monthly([10, 10, 10, 12]))
    found = insights["period_change"]
    assert found.params == {"column": "d", "from": "2026-03", "to": "2026-04", "change_pct": 20.0}


def test_period_change_below_threshold_or_few_periods():
    assert "period_change" not in _codes(_monthly([10, 10, 10, 11]))
    assert "period_change" not in _codes(_monthly([10, 20]))


# ------------------------------------------------------------ limits and limitations


def test_insights_capped_at_eight():
    rng = random.Random(9)
    data = {}
    for i in range(6):
        base = [rng.random() for _ in range(60)]
        data[f"m{i}"] = [f"{v:.4f}" for v in base]
        data[f"n{i}"] = [f"{v * 3:.4f}" if j % 3 else None for j, v in enumerate(base)]
    _, _, insights = _run(data)
    assert len(insights) == 8


def test_limitations():
    _, limitations, _ = _run({"d": ["01/02/2026", "03/04/2026"], "k": ["a", "b"]})
    assert "small_sample" in limitations
    assert limitations["ambiguous_dates"].params == {"column": "d"}

    typed = type_table(pd.DataFrame({"a": ["1", "2"], "b": ["x", "y"]}, dtype=object))
    empty = typed.__class__(frame=typed.frame.iloc[0:0], typing=typed.typing, overridden=[])
    _, limits = build_insights(empty, profile_columns(empty), relationships(empty), time_series(empty))
    assert [l.code for l in limits] == ["no_rows_after_filters"]


def test_no_small_sample_at_thirty_rows():
    _, limitations, _ = _run({"v": [str(i % 4) for i in range(30)], "k": _filler(30)})
    assert "small_sample" not in limitations
