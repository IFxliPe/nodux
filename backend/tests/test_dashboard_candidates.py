"""Candidate scoring and key column selection for the dashboard pack."""

import random

import pytest

from app.services.dashboard_candidates import (
    MAX_KEY_DIMENSIONS,
    MAX_MEASURES,
    KeyColumns,
    score_candidates,
    select_keys,
)
from tests.pack_helpers import SURVEY, typed, typed_sample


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
