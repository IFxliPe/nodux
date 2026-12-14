"""Write the dashboard-pack parity fixtures for the browser tests (M14b).

For each sample file: the full pack, plus filter checks whose answers are
computed directly from the pandas rows (not from the cube). The browser
must combine the pack's cells into exactly the same strings; CI fails on
any mismatch. That is how the number rule is enforced (docs/METRICS.md,
"Dashboard pack").

Run from backend/:  .venv\\Scripts\\python.exe scripts/make_pack_fixtures.py
"""

import json
import random
import sys
from decimal import ROUND_HALF_UP, Decimal
from fractions import Fraction
from itertools import combinations
from pathlib import Path

import pandas as pd

BACKEND = Path(__file__).resolve().parents[1]
if str(BACKEND) not in sys.path:  # run as a script
    sys.path.insert(0, str(BACKEND))

from app.schemas.dashboard import CubeDimension, DashboardPack  # noqa: E402
from app.services.dashboard_pack import build_pack  # noqa: E402
from app.services.pack_numbers import scaled  # noqa: E402
from app.services.profiling import value_label  # noqa: E402
from app.services.tabular import TableLimits, load_table  # noqa: E402
from app.services.typing_rules import type_table  # noqa: E402

REPO = BACKEND.parent
SAMPLES = REPO / "frontend" / "public" / "samples"
FIXTURE = REPO / "frontend" / "src" / "lib" / "pack" / "__fixtures__" / "packs.json"
SAMPLE_FILES = ("nodux-retail-sample-synthetic.csv", "nodux-survey-sample-synthetic.csv")
EDGE_NAME = "edge-cases-synthetic.csv"
DERIVED_NAME = "derived-synthetic.csv"
DERIVED_COUNTRIES = [("DE", "Germany", "Europe"), ("FR", "France", "Europe"), ("CO", "Colombia", "Americas"),
                     ("MX", "Mexico", "Americas"), ("JP", "Japan", "Asia")]
EDGE_REGIONS = ["__other__", "México", "Perú", "Bogotá"] + [f"r{i:02d}" for i in range(10)]
LIMITS = TableLimits(max_bytes=5_000_000, max_rows=50_000, max_columns=200, max_cells=1_000_000)
MEAN_PLACES = Decimal("0.000001")
_FREQ = {"day": "D", "month": "M", "year": "Y"}


def edge_csv() -> bytes:
    """Synthetic edge cases: blanks, Other, a literal "__other__", accents,
    negatives and values with more than 6 decimals (rounded scale)."""
    rng = random.Random(14)
    lines = ["day,region,flag,amount,qty"]
    for i in range(400):
        region = "" if i % 23 == 0 else EDGE_REGIONS[min(int(rng.expovariate(0.35)), len(EDGE_REGIONS) - 1)]
        flag = "" if i % 31 == 0 else rng.choice(["yes", "no"])
        amount = "" if i % 17 == 0 else f"{rng.uniform(-500, 500):.{rng.choice([2, 7])}f}"
        lines.append(f"2026-{1 + i % 5:02d}-{1 + i % 28:02d},{region},{flag},{amount},{rng.randint(1, 9)}")
    return ("\n".join(lines) + "\n").encode()


def age_bracket(age: int) -> str:
    return "18-29" if age < 30 else "30-44" if age < 45 else "45-59" if age < 60 else "60+"


def derived_csv() -> bytes:
    """Synthetic derived columns (M15b): an age bracket of age, a country
    code 1:1 with the country name, a region above country (a real
    hierarchy) and a weak dimension (80 % blank)."""
    rng = random.Random(15)
    lines = ["respondent,age,age_bracket,country_code,country,region,spend,satisfaction,notes_cat"]
    for i in range(300):
        age = rng.randint(18, 75)
        code, name, region = DERIVED_COUNTRIES[rng.randrange(len(DERIVED_COUNTRIES))]
        spend = 20 + age * 1.5 + (30 if region == "Europe" else 0) + rng.uniform(-25, 25)
        satisfaction = min(5, max(1, round(2.5 + (spend - 90) / 40 + rng.uniform(-1, 1))))
        notes = rng.choice(["price", "delivery", "quality"]) if rng.random() < 0.2 else ""
        lines.append(f"R{i + 1:04d},{age},{age_bracket(age)},{code},{name},{region},{spend:.2f},{satisfaction},{notes}")
    return ("\n".join(lines) + "\n").encode()


def read_sample(name: str) -> bytes:
    if name == EDGE_NAME:
        return edge_csv()
    if name == DERIVED_NAME:
        return derived_csv()
    # Git may check CSVs out with CRLF on Windows; LF keeps the fingerprint
    # identical to CI and to the file the site serves.
    return (SAMPLES / name).read_bytes().replace(b"\r\n", b"\n")


def mean_text(total: int, scale: int, n: int) -> str | None:
    """sum / n, half-up to 6 decimals, as a string; None when n is 0."""
    if n == 0:
        return None
    value = (Decimal(total) / (Decimal(10) ** scale) / n).quantize(MEAN_PLACES, rounding=ROUND_HALF_UP)
    if value == 0:
        value = abs(value)  # never "-0.000000"
    return str(value)


def fraction_text(value: Fraction, places: int = 6) -> str:
    """Exact fraction, half-up away from zero, `places` decimals, no negative zero."""
    q, r = divmod(abs(value.numerator) * 10**places, value.denominator)
    if 2 * r >= value.denominator:
        q += 1
    sign = "-" if value < 0 and q != 0 else ""
    digits = str(q).rjust(places + 1, "0")
    return f"{sign}{digits[:-places]}.{digits[-places:]}"


def _codes(frame: pd.DataFrame, dim: CubeDimension, kind: str, grain: str | None) -> pd.Series:
    """Code of every row for one dimension, derived from the row values."""
    column = frame[dim.column]
    if dim.kind == "time":
        position = {label: i for i, label in enumerate(dim.values)}
        labels = column.dt.to_period(_FREQ[grain or "day"]).astype(str)
        return pd.Series([position.get(x, -1) if pd.notna(v) else -1 for x, v in zip(labels, column, strict=True)],
                         index=frame.index)
    label_kind = "integer" if dim.kind == "scale" else kind
    other = len(dim.values)

    def code(value: object) -> int:
        if pd.isna(value):
            return -1
        label = value_label(value, label_kind)
        if label in dim.values:
            return dim.values.index(label)
        assert dim.has_other, (dim.column, label)
        return other

    return column.map(code).astype("int64")


def _answer(frame, codes, pack: DashboardPack, where: dict, time_range, group: tuple[str, str]) -> dict:
    mask = pd.Series(True, index=frame.index)
    for column, picked in where.items():
        mask &= codes[column].isin(picked)
    if time_range is not None:
        time = codes[pack.cube.dimensions[0].column]
        mask &= time.between(time_range[0], time_range[1])
    rows = frame[mask]

    def totals(part: pd.DataFrame) -> dict[str, tuple[int, int, int]]:
        result = {}
        for measure in pack.cube.measures:
            present = part[measure.column].dropna().astype("float64")
            total = sum(scaled(v, measure.scale) for v in present)
            result[measure.column] = (total, len(present), measure.scale)
        return result

    all_totals = totals(rows)
    dimension, measure = group
    by_code = {}
    group_codes = codes[dimension].loc[rows.index]
    for code in sorted(set(group_codes)):
        part = rows[group_codes == code]
        total, n, scale = totals(part)[measure]
        share = fraction_text(Fraction(len(part), len(rows)))
        by_code[str(int(code))] = {"rows": len(part), "mean": mean_text(total, scale, n), "share": share}
    answer = {
        "where": {column: sorted(picked) for column, picked in where.items()},
        "time_range": list(time_range) if time_range is not None else None,
        "rows": len(rows),
        "sums": {m: str(t[0]) for m, t in all_totals.items()},
        "means": {m: mean_text(total, scale, n) for m, (total, n, scale) in all_totals.items()},
        "group_by": {"dimension": dimension, "measure": measure, "rows": by_code},
    }
    if where or time_range is not None:
        answer |= _gap_drivers(frame, codes, pack, rows, measure, where, time_range)
    return answer


def _gap_drivers(frame, codes, pack: DashboardPack, rows, measure: str, where: dict, time_range) -> dict:
    """Slice mean minus all-rows mean and each group's exact share of that gap
    (docs/METRICS.md, "Parity fixtures"). Computed from the rows, not the cube."""
    s_s, n_s, scale = _totals_of(rows, pack, measure)
    s_r, n_r, _ = _totals_of(frame, pack, measure)
    if n_s == 0 or n_r == 0:
        return {}
    unit = n_s * n_r * 10**scale
    gap = Fraction(s_s * n_r - s_r * n_s, unit)
    dims = pack.cube.dimensions
    time = dims[0].column if dims and dims[0].kind == "time" else None
    drivers: dict[str, dict[str, str]] = {}
    for dim in pack.cube.dimensions:
        if dim.column in where or (dim.column == time and time_range is not None):
            continue
        group_codes = codes[dim.column].loc[rows.index]
        by_code = {}
        for code in sorted(set(group_codes)):
            s_i, n_i, _ = _totals_of(rows[group_codes == code], pack, measure)
            by_code[str(int(code))] = fraction_text(Fraction(s_i * n_r - n_i * s_r, unit))
        drivers[dim.column] = by_code
    return {"gap": fraction_text(gap), "drivers": drivers}


def _totals_of(part: pd.DataFrame, pack: DashboardPack, measure: str) -> tuple[int, int, int]:
    scale = next(m.scale for m in pack.cube.measures if m.column == measure)
    present = part[measure].dropna().astype("float64")
    return sum(scaled(v, scale) for v in present), len(present), scale


def _plan(pack: DashboardPack, codes: dict[str, pd.Series]) -> list[tuple[list[str], dict, tuple | None]]:
    """(covers, where, time_range) for every check of one sample."""
    dims = [d for d in pack.cube.dimensions if d.kind != "time"]
    time = pack.cube.dimensions[0] if pack.cube.dimensions and pack.cube.dimensions[0].kind == "time" else None
    plan: list[tuple[list[str], dict, tuple | None]] = [(["all"], {}, None)]
    for dim in dims:
        last = len(dim.values) - 1
        plan += [(["single"], {dim.column: {0}}, None), (["single"], {dim.column: {last}}, None)]
        plan.append((["single"], {dim.column: {0, 1}}, None))
        if dim.has_other:
            plan += [(["other"], {dim.column: {last + 1}}, None), (["other"], {dim.column: {0, last + 1}}, None)]
        if (codes[dim.column] == -1).any():
            plan += [(["missing"], {dim.column: {-1}}, None), (["missing"], {dim.column: {-1, 0}}, None)]
    for a, b in combinations(dims, 2):
        plan.append((["double"], {a.column: {0}, b.column: {1}}, None))
    if time is not None and len(time.values) >= 4:
        end = len(time.values) - 1
        plan += [(["time_range"], {}, (0, 2)), (["time_range"], {}, (end - 2, end))]
        if dims:
            plan.append((["time_range", "single"], {dims[0].column: {0}}, (1, end - 1)))
    return plan


SIM_VALUES = ("0", "3.25", "-1.5", "1234.5")
SIM_PCTS = (-50, -5, 25, 100)


def _simulations(frame, codes, pack: DashboardPack) -> list[dict]:
    """What-if answers (M14c simulator), computed from the rows with exact
    fractions: the overall mean if one group's mean were v, or if its size
    changed by k % (docs/METRICS.md, "Simulator")."""
    dims = [d for d in pack.cube.dimensions if d.kind != "time"]
    if not dims or not pack.cube.measures:
        return []
    slices = [{}]
    if len(dims) > 1:
        slices.append({dims[1].column: {0}})
    result = []
    for i, measure in enumerate(pack.cube.measures):
        dim = dims[i % len(dims)]
        for where in slices:
            if dim.column in where:
                continue
            mask = pd.Series(True, index=frame.index)
            for column, picked in where.items():
                mask &= codes[column].isin(picked)
            rows = frame[mask]
            s, n, scale = _totals_of(rows, pack, measure.column)
            if n == 0:
                continue
            group_codes = codes[dim.column].loc[rows.index]
            for code in sorted(set(group_codes))[:2]:
                sg, ng, _ = _totals_of(rows[group_codes == code], pack, measure.column)
                unit = 10**scale
                average = {
                    v: fraction_text(Fraction(s - sg, unit * n) + Fraction(v) * Fraction(ng, n)) for v in SIM_VALUES
                }
                size = {str(k): fraction_text(Fraction(100 * s + k * sg, unit * (100 * n + k * ng))) for k in SIM_PCTS}
                result.append({
                    "measure": measure.column,
                    "dimension": dim.column,
                    "code": int(code),
                    "where": {column: sorted(picked) for column, picked in where.items()},
                    "now": fraction_text(Fraction(s, unit * n)),
                    "average": average,
                    "size": size,
                })
    return result


def build_case(name: str) -> dict:
    raw = read_sample(name)
    loaded = load_table(raw, name, LIMITS)
    pack = build_pack(loaded, name, raw, None, None)
    typed = type_table(loaded.frame)
    frame = typed.frame
    codes = {
        d.column: _codes(frame, d, typed.typing[d.column].kind, pack.facts.grain) for d in pack.cube.dimensions
    }
    dims = [d.column for d in pack.cube.dimensions if d.kind != "time"] or [pack.cube.dimensions[0].column]
    measures = [m.column for m in pack.cube.measures]
    checks = []
    for i, (covers, where, time_range) in enumerate(_plan(pack, codes)):
        free = [d for d in dims if d not in where] or dims
        group = (free[i % len(free)], measures[i % len(measures)])
        checks.append({"covers": covers, **_answer(frame, codes, pack, where, time_range, group)})
    return {
        "sample": name,
        "pack": pack.model_dump(mode="json", exclude={"table_token", "table_expires_in"}),
        "checks": checks,
        "simulations": _simulations(frame, codes, pack),
    }


def build_output() -> dict:
    return {"cases": [build_case(name) for name in (*SAMPLE_FILES, EDGE_NAME, DERIVED_NAME)]}


def main() -> None:
    FIXTURE.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(build_output(), sort_keys=True, indent=1, ensure_ascii=False) + "\n"
    FIXTURE.write_text(text, encoding="utf-8", newline="\n")
    print(f"wrote {FIXTURE.relative_to(REPO)} ({len(text):,} bytes)")


if __name__ == "__main__":
    main()
