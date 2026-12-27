"""Dashboard pack assembly: layout, KPIs, associations, extras, weak files."""

import json
import random

import pandas as pd
import pytest

from app.schemas.dashboard import BlockCandidate, DashboardPack
from app.services.calculated import extend_table, parse_calculated
from app.services.dashboard_candidates import KeyColumns
from app.services.dashboard_pack import LAYOUT_SIZE, MAX_POINTS, build_pack, pick_kpis, pick_layout
from app.services.tabular import LoadedTable
from app.services.typing_rules import type_table
from tests.pack_helpers import RETAIL, SURVEY, load, wide_data


def _pack(path, sheet=None, overrides=None) -> DashboardPack:
    return build_pack(load(path, sheet), path.name, path.read_bytes(), sheet, overrides)


def _loaded(data: dict) -> LoadedTable:
    return LoadedTable(frame=pd.DataFrame(data, dtype=object), file_type="csv")


def _build(data: dict, raw: bytes = b"x") -> DashboardPack:
    return build_pack(_loaded(data), "t.csv", raw, None, None)


def _cand(type_, score, measure=None, dimension=None, second=None) -> BlockCandidate:
    return BlockCandidate(
        id=f"{type_}:{measure or '-'}:{dimension or '-'}:{second or '-'}",
        type=type_,
        measure=measure,
        dimension=dimension,
        second=second,
        score=score,
    )


def test_survey_pack_layout_rules():
    p = _pack(SURVEY)
    assert 1 <= len(p.layout) <= LAYOUT_SIZE and p.headline == p.layout[0]
    by_id = {c.id: c for c in p.candidates}
    types = [by_id[i].type for i in p.layout]
    assert types.count("association") <= 1
    dims = [by_id[i].dimension for i in p.layout]
    assert all(a is None or a != b for a, b in zip(dims, dims[1:], strict=False))
    assert p.facts.rows == 600 and p.facts.columns == 11
    assert (p.facts.time_column, p.facts.grain) == ("submitted_at", "month")
    assert set(p.extras) == {m.column for m in p.cube.measures}


def test_candidates_only_name_cube_columns():
    p = _pack(SURVEY)
    known = {d.column for d in p.cube.dimensions} | {m.column for m in p.cube.measures}
    for c in p.candidates:
        assert {x for x in (c.measure, c.dimension, c.second) if x} <= known


def test_pick_layout_skips_repeated_dimension_and_second_association():
    cands = [
        _cand("rank_bars", 0.9, "a", "g"),
        _cand("rank_bars", 0.8, "b", "g"),
        _cand("association", 0.7, "a", second="b"),
        _cand("association", 0.6, "a", second="c"),
        _cand("share", 0.5, dimension="h"),
        _cand("distribution", 0.3, "a"),
        _cand("distribution", 0.2, "b"),
        _cand("distribution", 0.1, "c"),
        _cand("distribution", 0.05, "d"),
    ]
    assert pick_layout(cands) == [
        "rank_bars:a:g:-",
        "association:a:-:b",
        "share:-:h:-",
        "distribution:a:-:-",
        "distribution:b:-:-",
    ]  # third and fourth distribution dropped by the variety cap


def test_kpis_start_with_rows_max_five():
    cands = [
        _cand("rank_bars", 0.9, "a", "g"),
        _cand("trend", 0.8, "a"),
        _cand("share", 0.7, dimension="b"),
        _cand("share", 0.65, dimension="c"),
        _cand("distribution", 0.6, "d"),
        _cand("distribution", 0.5, "e"),
        _cand("distribution", 0.4, "f"),
    ]
    keys = KeyColumns(dimensions=[("g", "category"), ("b", "boolean"), ("c", "category")], measures=[], time=None)
    kpis = pick_kpis(cands, keys)
    assert [(k.type, k.measure, k.dimension, k.value) for k in kpis] == [
        ("rows", None, None, None),
        ("mean", "a", None, None),
        ("share", None, "b", "true"),
        ("mean", "d", None, None),
        ("mean", "e", None, None),
    ]
    assert len(_pack(SURVEY).kpis) <= 5 and _pack(SURVEY).kpis[0].type == "rows"


def test_fingerprint_changes_with_sheet_and_bytes():
    data = {"v": ["1", "2", "3"]}
    a = build_pack(_loaded(data), "t.csv", b"abc", None, None).facts.fingerprint
    b = build_pack(_loaded(data), "t.csv", b"abd", None, None).facts.fingerprint
    loaded = LoadedTable(frame=pd.DataFrame(data, dtype=object), file_type="xlsx", sheets=["S1", "S2"], sheet="S2")
    c = build_pack(loaded, "t.xlsx", b"abc", "S2", None).facts.fingerprint
    assert len({a, b, c}) == 3 and len(a) == 32
    assert a == build_pack(_loaded(data), "other.csv", b"abc", None, None).facts.fingerprint


def test_association_points_capped_and_deterministic():
    rng = random.Random(9)
    x = [rng.gauss(0, 1) for _ in range(3000)]
    data = {"x": [str(v) for v in x], "y": [str(v + rng.gauss(0, 0.4)) for v in x]}
    p1, p2 = _build(data), _build(data)
    assert len(p1.associations) == 1
    a = p1.associations[0]
    assert (a.a, a.b, a.method, a.n) == ("x", "y", "spearman", 3000)
    assert a.value > 0.85 and len(a.points) == MAX_POINTS
    assert a.points == sorted(a.points) and a.points == p2.associations[0].points
    assert any(c.type == "association" for c in p1.candidates)


def test_weak_file_only_text_columns():
    p = _build({"note": [f"free text number {i} here" for i in range(30)]})
    assert p.headline == "overview:-:-:-"
    assert p.layout == ["overview:-:-:-"]
    assert p.cube.dimensions == [] and p.cube.cells[0].k == [] and p.cube.cells[0].rows == 30
    assert p.kpis[0].type == "rows" and p.associations == [] and p.extras == {}
    DashboardPack.model_validate(p.model_dump())


def test_weak_file_single_measure_no_dimension():
    rng = random.Random(2)
    p = _build({"v": [str(rng.random()) for _ in range(50)]})
    assert p.layout == ["overview:-:-:-", "distribution:v:-:-"]
    assert p.headline == "overview:-:-:-"
    assert set(p.extras) == {"v"}


def test_empty_frame_builds():
    p = _build({"v": []})
    assert p.facts.rows == 0 and p.layout == ["overview:-:-:-"]


def test_sales_sample_pack_builds():
    p = _pack(RETAIL)
    assert any(c.type == "rank_bars" and c.dimension == "category" for c in p.candidates)
    assert p.facts.time_column == "order_date"


def test_layout_caps_repeated_types():
    # survey: distributions (0.3/0.15) used to fill 4 of 6 slots
    types = [c.split(":")[0] for c in _pack(SURVEY).layout]
    assert all(types.count(t) <= 2 for t in set(types) - {"rank_bars"})
    assert "rank_bars" in types


def test_layout_keeps_retail_order():
    assert _pack(RETAIL).layout[0] == "rank_bars:unit_cost:product:-"


def test_pick_layout_type_cap_skips_third_of_a_kind():
    cands = [_cand("distribution", 0.9 - i / 10, measure=f"m{i}") for i in range(3)]
    cands.append(_cand("rank_bars", 0.1, measure="m0", dimension="d"))
    assert [c.split(":")[0] for c in pick_layout(cands)] == ["distribution", "distribution", "rank_bars"]


# --- M20: every calculated column gets a block ---------------------------------


def test_pick_layout_gives_each_calculated_column_a_block():
    cands = [_cand("rank_bars", 0.9 - i / 100, "abcdefg"[i], "gh"[i % 2]) for i in range(7)]
    cands += [
        _cand("share", 0.05, dimension="weekday"),
        _cand("rank_bars", 0.03, "a", "weekday"),
        _cand("rank_bars", 0.02, "revenue", "weekday"),
        _cand("distribution", 0.01, "revenue"),
        _cand("rank_bars", 0.005, "a", "band"),
    ]
    plain = [c.id for c in cands[:6]]
    assert pick_layout(cands) == plain
    # a comparison first, and one that uses both columns before the rest;
    # it takes the last places, the headline stays
    assert pick_layout(cands, ("revenue", "weekday")) == plain[:5] + ["rank_bars:revenue:weekday:-"]
    assert pick_layout(cands, ("weekday", "band")) == plain[:4] + ["rank_bars:a:weekday:-", "rank_bars:a:band:-"]
    # a column no candidate uses changes nothing
    assert pick_layout(cands, ("ghost",)) == plain


def test_pick_layout_fills_free_places_before_replacing():
    cands = [_cand("distribution", 0.9 - i / 10, measure=f"m{i}") for i in range(4)]
    assert pick_layout(cands, ("m3",)) == [cands[0].id, cands[1].id, cands[3].id]


@pytest.mark.parametrize(
    ("path", "definitions", "block"),
    [
        (
            RETAIL,
            [
                {"type": "formula", "name": "revenue", "formula": "quantity * unit_price"},
                {"type": "date_part", "name": "weekday", "column": "order_date", "part": "weekday", "locale": "en"},
            ],
            ("rank_bars", "revenue", "weekday"),
        ),
        (SURVEY, [{"type": "ranges", "name": "age range", "column": "age", "edges": ["30", "45"]}], ("share", "-", "age range")),
    ],
)
def test_added_dimension_is_on_the_dashboard(path, definitions, block):
    loaded = load(path, None)
    typed = extend_table(type_table(loaded.frame, None), parse_calculated(json.dumps(definitions)))
    pack = build_pack(loaded, path.name, path.read_bytes(), None, None, typed=typed)
    assert len(pack.layout) == LAYOUT_SIZE == len(set(pack.layout))
    assert ":".join((*block, "-")) in pack.layout


# --- M18: chosen keys -------------------------------------------------------


def _keyed(keys, path=SURVEY) -> DashboardPack:
    return build_pack(load(path), path.name, path.read_bytes(), None, None, keys=keys)


def test_pack_key_options_auto():
    p = _pack(SURVEY)
    assert p.keys_source == "auto"
    in_use = [o.column for o in p.key_options if o.in_use]
    assert in_use == ["subscribed", "gender", "country"]
    assert {o.kind for o in p.key_options} <= {"category", "boolean", "scale"}


def test_chosen_keys_order_kept():
    p = _keyed(["country", "channel"])
    assert [d.column for d in p.cube.dimensions] == ["submitted_at", "country", "channel"]
    assert p.keys_source == "user"
    assert [o.column for o in p.key_options if o.in_use] == ["country", "channel"]


def test_explicit_auto_keys_same_pack():
    auto = _pack(SURVEY)
    user = _keyed(["subscribed", "gender", "country"])
    assert user.keys_source == "user"
    assert user.cube == auto.cube and user.layout == auto.layout and user.headline == auto.headline
    assert user.kpis == auto.kpis and user.candidates == auto.candidates
    assert user.facts == auto.facts


def test_scale_key_allowed():
    p = _keyed(["satisfaction", "country"])
    kinds = {d.column: d.kind for d in p.cube.dimensions}
    assert kinds["satisfaction"] == "scale" and kinds["country"] == "category"


def test_auto_pack_unchanged():
    import json
    from pathlib import Path

    fixture = Path(__file__).resolve().parents[2] / "frontend" / "src" / "lib" / "pack" / "__fixtures__" / "packs.json"
    cases = json.loads(fixture.read_text(encoding="utf-8"))["cases"]
    stored = next(c["pack"] for c in cases if c["pack"]["facts"]["filename"] == SURVEY.name)
    new_fields = {"key_options", "keys_source", "measure_options", "measures_source"}
    fresh = _pack(SURVEY).model_dump(mode="json", exclude={"table_token", "table_expires_in"} | new_fields)
    stored = {k: v for k, v in stored.items() if k not in new_fields}
    # The fixture script reads the CSV with LF line ends: another fingerprint.
    fresh["facts"].pop("fingerprint")
    stored["facts"] = {k: v for k, v in stored["facts"].items() if k != "fingerprint"}
    assert fresh == stored


# --- M21: chosen measures ---------------------------------------------------


def _measured(measures, data=None, keys=None) -> DashboardPack:
    return build_pack(_loaded(data or wide_data()), "t.csv", b"x", None, None, keys=keys, measures=measures)


def _measures(pack: DashboardPack) -> list[str]:
    return [m.column for m in pack.cube.measures]


def test_measure_options():
    data = wide_data()
    data["m1"] = ["" if i % 4 == 0 else v for i, v in enumerate(data["m1"])]  # 25 % missing: last and weak
    data["m2"] = [str(i % 90 + 3) for i in range(len(data["m2"]))]
    p = _build(data)
    assert p.measures_source == "auto"
    assert [o.column for o in p.measure_options] == [f"m{i}" for i in range(2, 9)] + ["m1"]
    assert [o.in_use for o in p.measure_options] == [True] * 6 + [False] * 2
    assert [o.weak for o in p.measure_options] == [False] * 7 + [True]
    assert [o.kind for o in p.measure_options] == ["integer"] + ["number"] * 7


def test_added_measure_has_block_and_kpi():
    p = _measured(["m1", "m2", "m3", "m4", "m5", "m8"])
    assert p.measures_source == "user" and p.keys_source == "auto"
    assert _measures(p) == ["m1", "m2", "m3", "m4", "m5", "m8"]
    by_id = {c.id: c for c in p.candidates}
    assert any("m8" in (by_id[i].measure, by_id[i].second) for i in p.layout)
    assert len(p.layout) == LAYOUT_SIZE == len(set(p.layout))
    assert p.kpis[0].type == "rows"
    assert (p.kpis[1].type, p.kpis[1].measure) == ("mean", "m8")
    assert [o.column for o in p.measure_options if o.in_use] == ["m1", "m2", "m3", "m4", "m5", "m8"]


def test_choice_equal_to_automatic():
    auto, user = _measured(None), _measured([f"m{i}" for i in range(1, 7)])
    assert user.measures_source == "user"
    assert user.cube == auto.cube and user.candidates == auto.candidates
    assert user.layout == auto.layout and user.headline == auto.headline and user.kpis == auto.kpis
    assert user.key_options == auto.key_options and user.facts == auto.facts


def test_chosen_measures_and_keys_together():
    p = _measured(["m8"], keys=["h"])
    assert _measures(p) == ["m8"] and [d.column for d in p.cube.dimensions] == ["h"]
    assert (p.keys_source, p.measures_source) == ("user", "user")


def test_unticked_calculated_measure():
    loaded = _loaded(wide_data())
    definition = [{"type": "formula", "name": "total", "formula": "m1 + m2"}]
    typed = extend_table(type_table(loaded.frame, None), parse_calculated(json.dumps(definition)))
    p = build_pack(loaded, "t.csv", b"x", None, None, typed=typed, measures=["m3"])
    assert not [c for c in p.candidates if "total" in (c.measure, c.second)]
    assert p.measure_options[0].column == "total" and not p.measure_options[0].in_use
    assert p.layout


def test_one_measure_no_dimension():
    data = {k: v for k, v in wide_data().items() if k.startswith("m")}
    p = _measured(["m8"], data)
    assert _measures(p) == ["m8"]
    assert p.layout == ["overview:-:-:-", "distribution:m8:-:-"]


def test_pick_kpis_added_measures_first():
    cands = [_cand("rank_bars", 0.9 - i / 10, f"m{i}", "g") for i in range(5)]
    keys = KeyColumns(dimensions=[("g", "category")], measures=[f"m{i}" for i in range(5)], time=None)
    assert [k.measure for k in pick_kpis(cands, keys, ("m4", "m1"))] == [None, "m4", "m1", "m0", "m2"]
