"""Shared loaders for the dashboard pack tests (M14a)."""

from pathlib import Path

import pandas as pd

from app.services.tabular import TableLimits, load_table
from app.services.typing_rules import TypedTable, type_table

SAMPLES = Path(__file__).resolve().parents[2] / "frontend" / "public" / "samples"
SURVEY = SAMPLES / "nodux-survey-sample-synthetic.csv"
SURVEY_XLSX = SAMPLES / "nodux-survey-sample-synthetic.xlsx"
RETAIL = SAMPLES / "nodux-retail-sample-synthetic.csv"
LIMITS = TableLimits(max_bytes=5_000_000, max_rows=50_000, max_columns=200, max_cells=1_000_000)


def load(path: Path, sheet: str | None = None):
    return load_table(path.read_bytes(), path.name, LIMITS, sheet=sheet)


def typed_sample(path: Path) -> TypedTable:
    return type_table(load(path).frame)


def typed(data: dict, overrides=None) -> TypedTable:
    return type_table(pd.DataFrame(data, dtype=object), overrides)


def typed_derived() -> TypedTable:
    """The synthetic derived-columns case of the parity fixtures (M15b)."""
    from scripts.make_pack_fixtures import DERIVED_NAME, derived_csv

    return type_table(load_table(derived_csv(), DERIVED_NAME, LIMITS).frame)
