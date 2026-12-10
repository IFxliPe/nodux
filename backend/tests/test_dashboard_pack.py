"""Dashboard pack assembly: layout, KPIs, associations, extras, weak files."""

import random

import pandas as pd

from app.schemas.dashboard import BlockCandidate, DashboardPack
from app.services.dashboard_candidates import KeyColumns
from app.services.dashboard_pack import LAYOUT_SIZE, MAX_POINTS, build_pack, pick_kpis, pick_layout
from app.services.tabular import LoadedTable
from tests.pack_helpers import RETAIL, SURVEY, load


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
