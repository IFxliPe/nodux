"""Candidate scoring and key column selection for the dashboard pack."""

import json
import random

import pandas as pd
import pytest

from app.services.calculated import extend_table, parse_calculated
from app.services.dashboard_candidates import (
    MAX_KEY_DIMENSIONS,
    MAX_MEASURES,
    KeyColumns,
    key_measures,
    key_options,
    score_candidates,
    select_keys,
)
from app.services.explore import measures_of
from tests.pack_helpers import SURVEY, typed, typed_sample, wide_data


def test_survey_keys():
    keys = select_keys(typed_sample(SURVEY))
    assert keys.time == ("submitted_at", "month")
    # time takes one of the 4 slots; the 3 dimensions with the strongest
    # rank_bars effect win (channel has the weakest, eta² 0.004).
    assert keys.dimensions == [("subscribed", "boolean"), ("gender", "category"), ("country", "category")]
    assert len(keys.dimensions) + (1 if keys.time else 0) <= MAX_KEY_DIMENSIONS
    assert "satisfaction" in keys.measures and len(keys.measures) <= MAX_MEASURES


def test_eta_squared_matches_hand_computation():
    t = typed({"g": ["a"] * 5 + ["b"] * 5, "y": [str(i) for i in range(1, 11)]})
    keys = KeyColumns(dimensions=[("g", "category")], measures=["y"], time=None)
    c = next(c for c in score_candidates(t, keys) if c.type == "rank_bars")
    assert c.id == "rank_bars:y:g:-"
    assert c.score == pytest.approx(62.5 / 82.5)


def test_small_groups_skipped():
    t = typed({"g": ["a"] * 4 + ["b"] * 4, "y": [str(i) for i in range(1, 9)]})
    keys = KeyColumns(dimensions=[("g", "category")], measures=["y"], time=None)
    assert not [c for c in score_candidates(t, keys) if c.type == "rank_bars"]


def test_scale_column_offered_as_dimension():
    rng = random.Random(1)
    t = typed({"r": [str(rng.randint(1, 5)) for _ in range(200)], "v": [str(rng.random()) for _ in range(200)]})
    keys = select_keys(t)
    assert ("r", "scale") in keys.dimensions
    cands = score_candidates(t, keys)
    assert not [c for c in cands if c.type == "rank_bars" and c.measure == c.dimension]


def test_share_score_dominant_category():
    t = typed({"b": ["yes"] * 90 + ["no"] * 10})
    keys = KeyColumns(dimensions=[("b", "boolean")], measures=[], time=None)
    share = next(c for c in score_candidates(t, keys) if c.type == "share")
    assert share.score == pytest.approx(0.4)


def test_share_needs_two_to_six_values():
    t = typed({"c": [f"v{i % 7}" for i in range(70)]})
    keys = KeyColumns(dimensions=[("c", "category")], measures=[], time=None)
    assert not [c for c in score_candidates(t, keys) if c.type == "share"]


def test_association_only_spearman_above_threshold():
    rng = random.Random(3)
    x = [rng.random() for _ in range(100)]
    t = typed(
        {
            "x": [str(v) for v in x],
            "y": [str(v * 2 + rng.random() * 0.1) for v in x],
            "z": [str(rng.random()) for _ in range(100)],
            "g": [rng.choice(["a", "b"]) for _ in range(100)],
            "h": [rng.choice(["a", "b"]) for _ in range(100)],
        }
    )
    keys = select_keys(t)
    assoc = [c for c in score_candidates(t, keys) if c.type == "association"]
    assert [(c.measure, c.second) for c in assoc] == [("x", "y")]
    assert assoc[0].score >= 0.3


def test_trend_scores_change_over_std():
    days = [f"2026-01-{d:02d}" for d in range(1, 31)]
    t = typed({"d": days, "v": [str(i // 10) for i in range(30)]})
    keys = select_keys(t)
    assert keys.time == ("d", "day")
    trend = [c for c in score_candidates(t, keys) if c.type == "trend"]
    # day grain: 30 periods of 1 row each, none has 5 rows -> no measure
    # trend, so the row-count trend stands in.
    assert [c.id for c in trend] == ["trend:-:-:-"]


def test_trend_with_enough_rows_per_period():
    months = [f"2026-{m:02d}-{d:02d}" for m in (1, 2, 3, 4) for d in range(1, 11)]
    values = [str(m) for m in (1, 2, 3, 4) for _ in range(10)]
    t = typed({"d": months, "v": values})
    keys = select_keys(t)
    assert keys.time == ("d", "month")  # span 99 days > 90
    keys = KeyColumns(dimensions=[], measures=["v"], time=("d", "month"))
    trend = next(c for c in score_candidates(t, keys) if c.type == "trend")
    assert trend.id == "trend:v:-:-"
    assert trend.score == pytest.approx(0.8)  # |4-1| / std > 1 -> capped


def test_trend_row_counts_when_no_measure():
    months = [f"2026-{m:02d}-01" for m in range(1, 13)]
    keys = KeyColumns(dimensions=[], measures=[], time=("d", "month"))
    cands = score_candidates(typed({"d": months}), keys)
    assert [(c.id, c.score) for c in cands if c.type == "trend"] == [("trend:-:-:-", 0.1)]


def test_distribution_scores():
    rng = random.Random(5)
    t = typed({"r": [str(rng.randint(1, 5)) for _ in range(50)], "v": [str(rng.random()) for _ in range(50)]})
    keys = KeyColumns(dimensions=[], measures=["r", "v"], time=None)
    dist = {c.measure: c.score for c in score_candidates(t, keys) if c.type == "distribution"}
    assert dist == {"r": 0.3, "v": 0.15}


def test_candidates_sorted_deterministically():
    rng = random.Random(7)
    t = typed({"a": [str(rng.random()) for _ in range(400)], "b": [str(rng.random()) for _ in range(400)]})
    keys = KeyColumns(dimensions=[], measures=["b", "a"], time=None)
    cands = score_candidates(t, keys)
    assert [c.id for c in cands] == ["distribution:a:-:-", "distribution:b:-:-"]
    assert cands == score_candidates(t, keys)


def _reference_eta(t, dimension, measure):
    """The pandas group-by version used before M15a, kept verbatim."""
    from app.services.dashboard_candidates import MIN_GROUP_ROWS

    pairs = pd.DataFrame({"g": t.frame[dimension], "v": t.frame[measure]}).dropna()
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


def test_eta_scorer_equals_reference_exactly():
    from pathlib import Path

    from app.services.dashboard_candidates import DIM_MAX, EtaScorer, is_scale
    from app.services.explore import dimensions_of, measures_of
    from app.services.tabular import TableLimits, load_table
    from app.services.typing_rules import type_table

    sample = Path(__file__).resolve().parents[2] / "frontend" / "public" / "samples" / "nodux-survey-sample-synthetic.csv"
    limits = TableLimits(max_bytes=5_000_000, max_rows=50_000, max_columns=200, max_cells=1_000_000)
    t = type_table(load_table(sample.read_bytes(), sample.name, limits).frame)
    measures = measures_of(t)
    options = dimensions_of(t, DIM_MAX) + [m for m in measures if is_scale(t, m)]
    scorer = EtaScorer(t)
    checked = 0
    for dimension in options:
        for measure in measures:
            if measure != dimension:
                assert scorer.score(dimension, measure) == _reference_eta(t, dimension, measure)
                checked += 1
    assert checked >= 10
    small = typed({"g": ["a"] * 4 + ["b"] * 6 + [None] * 3, "y": [str(i) for i in range(1, 13)] + [None]})
    assert EtaScorer(small).score("g", "y") == _reference_eta(small, "g", "y")


# ---------------------------------------------------------------- derived columns (M15b)


def test_bracket_pair_not_a_candidate():
    from tests.pack_helpers import typed_derived

    t = typed_derived()
    keys = KeyColumns(
        dimensions=[("age_bracket", "category"), ("country", "category")], measures=["age", "spend"], time=None
    )
    ids = {c.id for c in score_candidates(t, keys)}
    assert "rank_bars:age:age_bracket:-" not in ids
    assert "rank_bars:spend:age_bracket:-" in ids


def test_bracket_pair_not_a_kpi_reason():
    from app.services.dashboard_pack import pick_kpis
    from tests.pack_helpers import typed_derived

    t = typed_derived()
    keys = select_keys(t)
    candidates = score_candidates(t, keys)
    brackets = t.derived.brackets
    assert not [c for c in candidates if c.type == "rank_bars" and (c.measure, c.dimension) in brackets]
    # age is only bracketed by age_bracket: its mean KPI, if any, comes from another candidate.
    for kpi in pick_kpis(candidates, keys):
        if kpi.type == "mean":
            assert any(c.measure == kpi.measure and (c.measure, c.dimension) not in brackets for c in candidates)


def _weak_table():
    rng = random.Random(4)
    rows = 300
    strong = [rng.choice(["a", "b", "c"]) for _ in range(rows)]
    # groups overlap, so notes_cat is not a bracket of y
    y = [{"a": 10, "b": 50, "c": 90}[g] + rng.uniform(-30, 30) for g in strong]
    notes = [g if i % 5 == 0 else None for i, g in enumerate(strong)]  # 80 % missing, same groups
    plain = [rng.choice(["x", "z"]) for _ in range(rows)]
    return typed({"notes_cat": notes, "plain": plain, "y": [f"{v:.3f}" for v in y]})


def test_weak_dimension_ranks_last():
    from app.services.dashboard_candidates import is_weak

    t = _weak_table()
    assert is_weak(t, "notes_cat") and not is_weak(t, "plain")
    keys = select_keys(t)
    names = [name for name, _ in keys.dimensions]
    assert names == ["plain", "notes_cat"]


def test_weak_rank_bars_weighted():
    from app.services.dashboard_candidates import WEAK_DIMENSION_WEIGHT, eta_squared

    t = _weak_table()
    keys = KeyColumns(dimensions=[("notes_cat", "category")], measures=["y"], time=None)
    c = next(c for c in score_candidates(t, keys) if c.type == "rank_bars")
    assert WEAK_DIMENSION_WEIGHT == 0.5
    assert c.score == pytest.approx(0.5 * eta_squared(t, "notes_cat", "y"))


def test_high_cardinality_dimension_is_weak():
    from app.services.dashboard_candidates import is_weak

    t = typed({"d": [f"v{i % 20}" for i in range(30)], "y": [str(i) for i in range(30)]})
    assert is_weak(t, "d")  # 20 distinct / 30 present > 0.5


# --- M18: chosen keys and key options -------------------------------------


def test_key_options_rank_order():
    from app.services.dashboard_candidates import key_options

    options = key_options(typed_sample(SURVEY))
    names = [name for name, _, _ in options]
    assert names[:3] == ["subscribed", "gender", "country"]
    kinds = [kind for _, kind, _ in options]
    first_scale = kinds.index("scale")
    assert all(kind == "scale" for kind in kinds[first_scale:])
    assert "submitted_at" not in names and "monthly_spend" not in names


def test_chosen_keys_validated_and_ordered():
    keys = select_keys(typed_sample(SURVEY), chosen=["country", "channel"])
    assert keys.dimensions == [("country", "category"), ("channel", "category")]
    assert keys.time == ("submitted_at", "month")


def test_empty_chosen_is_automatic():
    t = typed_sample(SURVEY)
    assert select_keys(t, chosen=[]) == select_keys(t)


@pytest.mark.parametrize(
    "chosen, field",
    [
        (["nope"], "column"),
        (["country", "country"], "column"),
        (["submitted_at"], "column"),
        (["monthly_spend"], "column"),
        (["country", "gender", "channel", "subscribed"], "keys"),
    ],
)
def test_invalid_keys(chosen, field):
    from app.core.errors import AppError

    with pytest.raises(AppError) as info:
        select_keys(typed_sample(SURVEY), chosen=chosen)
    assert info.value.status == 422 and info.value.code == "invalid_keys"
    assert info.value.details[0].field == field


def _extend(table, *definitions):
    return extend_table(table, parse_calculated(json.dumps(list(definitions))))


def test_calculated_measure_always_in():
    rng = random.Random(3)
    data = {f"m{i}": [str(rng.randint(1, 900) / 10) for _ in range(60)] for i in range(8)}
    data["zero"] = ["0" if i % 2 else "1.5" for i in range(60)]
    table = _extend(typed(data), {"type": "formula", "name": "ratio", "formula": "m0/zero"})
    assert table.frame["ratio"].isna().sum() == 30
    keys = select_keys(table)
    assert len(keys.measures) == MAX_MEASURES
    assert keys.measures[0] == "ratio"
    assert keys.measures[1:] == measures_of(table)[: MAX_MEASURES - 1]


def test_calculated_dimension_is_a_key():
    table = _extend(
        typed_sample(SURVEY),
        {"type": "date_part", "name": "weekday", "column": "submitted_at", "part": "weekday", "locale": "en"},
    )
    assert key_options(table)[0][:2] == ("weekday", "category")
    assert select_keys(table).dimensions[0] == ("weekday", "category")


def test_no_calculated_same_options():
    table = typed_sample(SURVEY)
    assert key_measures(table) == measures_of(table)[:MAX_MEASURES]
    assert [name for name, _, _ in key_options(table)][:3] == ["subscribed", "gender", "country"]


# --- M21: chosen measures ---------------------------------------------------


def test_ordered_measures_is_not_cut():
    from app.services.dashboard_candidates import ordered_measures

    t = _extend(typed(wide_data()), {"type": "formula", "name": "total", "formula": "m1 + m2"})
    assert ordered_measures(t) == ["total"] + [f"m{i}" for i in range(1, 9)]
    assert key_measures(t) == ordered_measures(t)[:MAX_MEASURES]


def test_chosen_measures_order():
    from app.services.dashboard_candidates import chosen_measures

    assert chosen_measures(typed(wide_data()), ["m8", "m2"]) == ["m8", "m2"]


@pytest.mark.parametrize(
    "chosen, field, message",
    [
        (["m1", "m1"], "column", "m1"),
        (["ghost"], "column", "ghost"),
        (["g"], "column", "g"),
        ([f"m{i}" for i in range(1, 8)], "measures", "7 > 6"),
    ],
)
def test_invalid_measures(chosen, field, message):
    from app.core.errors import AppError
    from app.services.dashboard_candidates import chosen_measures

    with pytest.raises(AppError) as info:
        chosen_measures(typed(wide_data()), chosen)
    assert info.value.status == 422 and info.value.code == "invalid_measures"
    assert (info.value.details[0].field, info.value.details[0].message) == (field, message)


def test_choice_keeps_dimensions():
    # m8 depends on h only, so ranking the dimensions by m8 would put h first
    # (the groups overlap: disjoint ones would be brackets of their measure)
    data = wide_data()
    data["m1"] = [str(10 * "north south west".split().index(g) + i % 17 + 0.5) for i, g in enumerate(data["g"])]
    data["m8"] = [str(10 * "abcd".index(h) + i % 17 + 0.5) for i, h in enumerate(data["h"])]
    t = typed(data)
    auto, user = select_keys(t), select_keys(t, measures=["m8"])
    assert auto.dimensions[0] == ("g", "category")
    assert user.measures == ["m8"]
    assert (user.dimensions, user.time) == (auto.dimensions, auto.time)


def test_many_values_are_offered_last_and_never_picked():
    # M22: 40 towns explain the measure better than two regions, yet the block
    # would show ten of them and a big "Other": offered, not picked
    rows = 400
    data = {
        "town": [f"T{i % 40}" for i in range(rows)],
        "region": ["north", "south"] * (rows // 2),
        "x": [f"{i % 40}.5" for i in range(rows)],
    }
    options = key_options(typed(data))
    assert [name for name, _, _ in options] == ["region", "town"]
    assert [name for name, _ in select_keys(typed(data)).dimensions] == ["region"]
    assert [name for name, _ in select_keys(typed(data), chosen=["town"]).dimensions] == ["town"]
    only = {"town": data["town"], "x": data["x"]}
    assert select_keys(typed(only)).dimensions == []


def test_over_a_thousand_values_are_not_offered():
    def table(distinct):
        rows = distinct * 6
        return typed({"name": [f"N{i % distinct}" for i in range(rows)], "x": [f"{i % 7}.5" for i in range(rows)]})

    assert [name for name, _, _ in key_options(table(1000))] == ["name"]
    assert key_options(table(1001)) == []
