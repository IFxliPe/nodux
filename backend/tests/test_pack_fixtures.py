"""The parity fixtures for the browser (M14b) agree with the Python cube."""

import json
import re
from decimal import ROUND_HALF_UP, Decimal

import pytest

from app.schemas.dashboard import Cube
from app.services.dashboard_cube import combine
from scripts.make_pack_fixtures import FIXTURE, build_output, mean_text


@pytest.fixture(scope="module")
def output() -> dict:
    return build_output()


def _where(cube: Cube, check: dict) -> dict[str, set[int]]:
    where = {column: set(codes) for column, codes in check["where"].items()}
    if check["time_range"] is not None:
        start, end = check["time_range"]
        where[cube.dimensions[0].column] = set(range(start, end + 1))
    return where


def _mean(total: str, scale: int, n: int) -> str | None:
    if n == 0:
        return None
    value = Decimal(total) / (Decimal(10) ** scale) / n
    return str(value.quantize(Decimal("0.000001"), rounding=ROUND_HALF_UP))


def test_fixture_has_both_samples_and_about_forty_checks(output):
    samples = [case["sample"] for case in output["cases"]]
    assert samples == [
        "nodux-retail-sample-synthetic.csv",
        "nodux-survey-sample-synthetic.csv",
        "edge-cases-synthetic.csv",
        "derived-synthetic.csv",
    ]
    total = sum(len(case["checks"]) for case in output["cases"])
    assert 36 <= total <= 96
    kinds = {kind for case in output["cases"] for check in case["checks"] for kind in check["covers"]}
    assert kinds >= {"all", "single", "double", "other", "missing", "time_range"}


def test_edge_case_pack_has_the_review_focus_inputs(output):
    edge = output["cases"][2]["pack"]
    region = next(d for d in edge["cube"]["dimensions"] if d["column"] == "region")
    assert region["has_other"] and "__other__" in region["values"] and "México" in region["values"]
    assert any(-1 in cell["k"] for cell in edge["cube"]["cells"])
    amount = next(m for m in edge["cube"]["measures"] if m["column"] == "amount")
    assert amount == {"column": "amount", "scale": 6, "rounded": True}


def test_fixture_checks_match_cube_combine(output):
    for case in output["cases"]:
        cube = Cube.model_validate(case["pack"]["cube"])
        scales = {m.column: m.scale for m in cube.measures}
        names = [m.column for m in cube.measures]
        for check in case["checks"]:
            rows, n, s = combine(cube, _where(cube, check))
            assert rows == check["rows"], (case["sample"], check)
            assert {m: s[i] for i, m in enumerate(names)} == check["sums"]
            assert {m: _mean(s[i], scales[m], n[i]) for i, m in enumerate(names)} == check["means"]
            group = check["group_by"]
            for code, expected in group["rows"].items():
                where = _where(cube, check) | {group["dimension"]: {int(code)}}
                g_rows, g_n, g_s = combine(cube, where)
                i = names.index(group["measure"])
                assert g_rows == expected["rows"]
                assert _mean(g_s[i], scales[group["measure"]], g_n[i]) == expected["mean"]


def _close(a, b) -> bool:
    if isinstance(a, float) or isinstance(b, float):
        return a == pytest.approx(b, rel=1e-9, abs=1e-12)
    if isinstance(a, dict):
        return isinstance(b, dict) and a.keys() == b.keys() and all(_close(a[k], b[k]) for k in a)
    if isinstance(a, list):
        return isinstance(b, list) and len(a) == len(b) and all(_close(x, y) for x, y in zip(a, b, strict=True))
    return a == b


def test_fixture_file_is_current(output):
    # Floats (scores, summaries) may differ in the last bit between platforms;
    # every count, code and scaled sum must match exactly.
    committed = json.loads(FIXTURE.read_text(encoding="utf-8"))
    assert _close(json.loads(json.dumps(output)), committed), "run: python scripts/make_pack_fixtures.py"


def test_fixture_checks_carry_shares_gaps_drivers(output):
    case = output["cases"][1]
    check = next(c for c in case["checks"] if c["where"])
    assert all("share" in g for g in check["group_by"]["rows"].values())
    assert re.fullmatch(r"-?\d+\.\d{6}", check["gap"])
    assert check["drivers"]  # {dimension: {code: "x.xxxxxx"}}
    for codes in check["drivers"].values():
        assert all(re.fullmatch(r"-?\d+\.\d{6}", v) and v != "-0.000000" for v in codes.values())


def test_all_check_has_no_gap(output):
    first = output["cases"][0]["checks"][0]
    assert first["covers"] == ["all"] and "gap" not in first and "drivers" not in first


def test_mean_text_has_no_negative_zero():
    assert mean_text(-1, 6, 10) == "0.000000"


def test_pack_fixture_has_derived_case(output):
    case = next(c for c in output["cases"] if c["sample"] == "derived-synthetic.csv")
    pack = case["pack"]
    for block in pack["layout"]:
        ids = block["id"] if isinstance(block, dict) else block
        assert not ("age" in ids.split(":") and "age_bracket" in ids.split(":")), ids
    assert "country_code" not in {d["column"] for d in pack["cube"]["dimensions"]}
