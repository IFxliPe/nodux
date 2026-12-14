import io
import json
from pathlib import Path

import pandas as pd
from openpyxl import Workbook

from app.schemas.explore import ProfileResponse
from app.services.profiling import build_profile, clean_float, dataset_warnings, profile_columns
from app.services.tabular import LoadedTable, TableLimits, load_table
from app.services.typing_rules import type_table

SAMPLE = Path(__file__).resolve().parents[2] / "frontend" / "public" / "samples" / "nodux-retail-sample-synthetic.csv"
LIMITS = TableLimits(max_bytes=5_000_000, max_rows=50_000, max_columns=200, max_cells=1_000_000)


def _profiles(data: dict, overrides=None):
    typed = type_table(pd.DataFrame(data, dtype=object), overrides)
    return typed, {p.name: p for p in profile_columns(typed)}


def test_clean_float():
    assert clean_float(1.234567) == 1.2346
    assert clean_float(float("nan")) is None
    assert clean_float(float("inf")) is None
    assert clean_float(None) is None


def test_numeric_summary():
    _, profiles = _profiles({"v": ["1", "2", "3", "4", "100"], "k": list("abcde")})
    numeric = profiles["v"].numeric
    assert (numeric.min, numeric.max, numeric.median, numeric.p25, numeric.p75) == (1, 100, 3, 2, 4)
    assert numeric.outliers == 1
    assert 1 <= len(numeric.histogram) <= 20
    assert sum(b.count for b in numeric.histogram) == 5
    assert profiles["v"].role == "measure"


def test_missing_and_top_values():
    _, profiles = _profiles({"c": ["b", "a", None, "b"], "k": ["1", "2", "3", "4"]})
    column = profiles["c"]
    assert column.missing == 1 and column.present == 3
    assert column.missing_pct == 25.0
    assert [(v.value, v.count) for v in column.top_values] == [("b", 2), ("a", 1)]


def test_top_values_capped_and_tie_sorted():
    values = [f"v{i:02d}" for i in range(15)] * 2
    _, profiles = _profiles({"c": values, "k": [str(i) for i in range(30)]})
    top = profiles["c"].top_values
    assert len(top) == 10
    assert [v.value for v in top] == sorted(v.value for v in top)


def test_temporal_summary():
    _, profiles = _profiles({"d": ["2026-01-05", "2026-02-01", "2026-03-01"], "k": ["a", "b", "c"]})
    temporal = profiles["d"].temporal
    assert (temporal.min, temporal.max, temporal.span_days) == ("2026-01-05", "2026-03-01", 55)


def test_text_column_profile():
    comments = [f"Comment number {i:04d} with enough words to be free text here." for i in range(600)]
    _, profiles = _profiles({"comment": comments, "k": ["a", "b"] * 300})
    column = profiles["comment"]
    assert column.kind == "text"
    assert column.avg_length is not None and column.avg_length > 40
    assert len(column.top_values) == 10
    assert column.numeric is None


def test_column_warnings():
    typed, profiles = _profiles(
        {
            "sparse": ["1", None, None, "4", "5"],
            "same": ["x"] * 5,
            "dates": ["01/02/2026", "03/04/2026", "05/06/2026", "07/08/2026", "09/10/2026"],
            "k": list("abcde"),
        }
    )
    assert "high_missing" in profiles["sparse"].warnings
    assert "constant" in profiles["same"].warnings
    assert "ambiguous_dates" in profiles["dates"].warnings


def test_mixed_types_warning():
    _, profiles = _profiles({"n": [str(i) for i in range(19)] + ["abc"], "k": ["a"] * 10 + ["b"] * 10})
    assert "mixed_types" in profiles["n"].warnings


def test_duplicate_rows_warning():
    loaded = LoadedTable(frame=pd.DataFrame({"a": ["1", "1", "2"], "b": ["x", "x", "y"]}, dtype=object), file_type="csv")
    profile = build_profile(loaded, "d.csv", None)
    assert profile.duplicate_rows == 1
    assert any(w.code == "duplicate_rows" for w in profile.warnings)


def test_overridden_flag():
    _, profiles = _profiles({"zip": ["75001", "75002"], "k": ["a", "b"]}, {"zip": "category"})
    assert profiles["zip"].overridden is True
    assert profiles["k"].overridden is False


def test_sales_template_detected_on_sales_csv():
    loaded = load_table(SAMPLE.read_bytes(), SAMPLE.name, LIMITS)
    profile = build_profile(loaded, SAMPLE.name, None)
    assert profile.sales_template is not None
    assert profile.sales_template.mapping["order_id"] is not None
    assert profile.rows == len(loaded.frame)


def test_no_sales_template_on_survey_or_xlsx():
    survey = LoadedTable(
        frame=pd.DataFrame({"age": ["20", "30"], "answer": ["yes", "no"]}, dtype=object), file_type="csv"
    )
    assert build_profile(survey, "s.csv", None).sales_template is None

    wb = Workbook()
    ws = wb.active
    header = SAMPLE.read_text(encoding="utf-8-sig").splitlines()[0].split(",")
    ws.append(header)
    ws.append(["1"] * len(header))
    buffer = io.BytesIO()
    wb.save(buffer)
    loaded = load_table(buffer.getvalue(), "sales.xlsx", LIMITS)
    assert build_profile(loaded, "sales.xlsx", None).sales_template is None


def test_no_nan_reaches_json():
    loaded = LoadedTable(frame=pd.DataFrame({"n": [None, None], "k": ["a", "b"]}, dtype=object), file_type="csv")
    profile = build_profile(loaded, "d.csv", {"n": "number"})
    assert isinstance(profile, ProfileResponse)
    payload = json.loads(profile.model_dump_json())
    assert payload["columns"][0]["numeric"]["mean"] is None


def test_duplicate_rows_counted_once(monkeypatch):
    import app.services.explore as explore_module
    import app.services.profiling as profiling_module

    calls = []
    real = profiling_module.duplicate_rows

    def spy(typed):
        calls.append(1)
        return real(typed)

    monkeypatch.setattr(profiling_module, "duplicate_rows", spy)
    monkeypatch.setattr(explore_module, "duplicate_rows", spy, raising=False)
    loaded = LoadedTable(frame=pd.DataFrame({"a": ["1", "1", "2"], "b": ["x", "x", "y"]}, dtype=object), file_type="csv")
    result = explore_module.explore_dataset(loaded, "d.csv", None, [])
    assert len(calls) == 1
    assert result.overview.duplicate_rows == 1 == result.profile.duplicate_rows


def test_profile_derived_from():
    from tests.pack_helpers import typed_derived

    by_name = {c.name: c for c in profile_columns(typed_derived())}
    assert [d.model_dump() for d in by_name["age_bracket"].derived_from] == [{"column": "age", "relation": "bracket"}]
    assert [d.model_dump() for d in by_name["country_code"].derived_from] == [{"column": "country", "relation": "code"}]
    assert by_name["country"].derived_from == [] and by_name["age"].derived_from == []
