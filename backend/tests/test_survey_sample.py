from pathlib import Path

import pytest

from app.services.explore import explore_dataset
from app.services.profiling import build_profile
from app.services.tabular import TableLimits, load_table

SAMPLES = Path(__file__).resolve().parents[2] / "frontend" / "public" / "samples"
CSV = SAMPLES / "nexus-survey-sample-synthetic.csv"
XLSX = SAMPLES / "nexus-survey-sample-synthetic.xlsx"
LIMITS = TableLimits(max_bytes=5_000_000, max_rows=50_000, max_columns=200, max_cells=1_000_000)
KINDS = ["id", "date", "integer", "category", "category", "category", "integer", "integer", "number", "boolean", "text"]
NAMES = [
    "respondent_id", "submitted_at", "age", "gender", "country", "channel",
    "satisfaction", "nps", "monthly_spend", "subscribed", "comment",
]


@pytest.mark.parametrize("path", [CSV, XLSX], ids=["csv", "xlsx"])
def test_survey_kinds(path: Path) -> None:
    loaded = load_table(path.read_bytes(), path.name, LIMITS)
    profile = build_profile(loaded, path.name, None)
    assert profile.rows == 600
    assert [c.name for c in profile.columns] == NAMES
    assert [c.kind for c in profile.columns] == KINDS
    assert profile.sales_template is None


def test_survey_xlsx_sheets() -> None:
    loaded = load_table(XLSX.read_bytes(), XLSX.name, LIMITS)
    assert loaded.sheets == ["Responses", "About"]
    about = load_table(XLSX.read_bytes(), XLSX.name, LIMITS, sheet="About")
    assert "Synthetic data" in " ".join(str(v) for v in about.frame.to_numpy().ravel())


def test_survey_explore() -> None:
    loaded = load_table(CSV.read_bytes(), CSV.name, LIMITS)
    result = explore_dataset(loaded, CSV.name, None, [])
    assert result.time is not None and result.time.grain == "month"
    pairs = [
        {i.params["a"], i.params["b"]} for i in result.insights if i.code == "strong_association"
    ]
    assert {"satisfaction", "nps"} in pairs
    spend = next(c for c in result.profile.columns if c.name == "monthly_spend")
    assert 5 <= spend.missing_pct <= 12
    assert spend.numeric.outliers > 0
    comment = next(c for c in result.profile.columns if c.name == "comment")
    assert 30 <= comment.missing_pct <= 50
    assert len(comment.top_values) == 10

