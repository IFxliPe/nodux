"""The second date reader (M22): forms the strptime formats do not cover."""

from datetime import datetime

import pandas as pd
import pytest

from app.services.date_reader import convert_dates, read_dates
from app.services.typing_rules import infer_column


def _column(values) -> pd.Series:
    return pd.Series(list(values), dtype=object)


@pytest.mark.parametrize(
    ("text", "beside", "order", "moment"),
    [
        ("14/03/2025 09:41:22", "01/03/2025 09:00:00", "dmy", "2025-03-14T09:41:22"),
        ("3/14/2025 9:41:22", "3/1/2025 9:00:00", "mdy", "2025-03-14T09:41:22"),
        ("12/1/2010 8:26", "12/28/2010 8:26", "mdy", "2010-12-01T08:26:00"),
        ("3/14/2025 9:41 PM", "3/1/2025 9:00 AM", "mdy", "2025-03-14T21:41:00"),
        ("3/14/2025 12:05 AM", "3/1/2025 12:05 PM", "mdy", "2025-03-14T00:05:00"),
        ("3/1/2025 12:05 p.m.", "3/14/2025 1:05 a.m.", "mdy", "2025-03-01T12:05:00"),
        ("2025-03-14 09:41:22 +0100", "2025-03-01 09:41:22 +0200", "ymd", "2025-03-14T09:41:22"),
        ("2025-03-14T10:00:00Z", "2025-03-01T10:00:00Z", "ymd", "2025-03-14T10:00:00"),
        ("2025-03-14T10:00:00+01:00", "2025-03-01T10:00:00Z", "ymd", "2025-03-14T10:00:00"),
        ("2025/03/14 9:41:22 AM GMT+1", "2025/03/01 9:41:22 AM UTC", "ymd", "2025-03-14T09:41:22"),
        ("2025-03-14 09:41:22.123456", "2025-03-01 09:41:22.5", "ymd", "2025-03-14T09:41:22.123456"),
        ("2025-03-14T09:41:22.1234567", "2025-03-01T09:41:22.5", "ymd", "2025-03-14T09:41:22.123456"),
        ("31/12/25", "01/12/25", "dmy", "2025-12-31"),
        ("31/12/70", "01/12/70", "dmy", "1970-12-31"),
        ("12/31/68", "12/1/68", "mdy", "2068-12-31"),
        ("Jan 5, 2024", "Dec 15, 2023", "dmy", "2024-01-05"),
        ("September 25, 2021", "May 1, 2021", "dmy", "2021-09-25"),
        ("12 janv. 2024", "3 août 2023", "dmy", "2024-01-12"),
        ("1er février 2024", "12 déc. 2023", "dmy", "2024-02-01"),
        ("5 de enero de 2024", "12 de agosto de 2023", "dmy", "2024-01-05"),
        ("12-Jan-24", "01-Dec-23", "dmy", "2024-01-12"),
        ("Mar 3, 2025, 9:41 PM", "Mar 14, 2025, 9:41 AM", "dmy", "2025-03-03T21:41:00"),
    ],
)
def test_reads(text: str, beside: str, order: str, moment: str) -> None:
    values = _column([text] * 30 + [beside] * 30)
    reading = read_dates(values)
    assert reading is not None
    assert (reading.order, reading.rate, reading.ambiguous) == (order, 1.0, False)
    assert reading.has_time == (":" in text)
    dates = convert_dates(values, order)
    assert dates.iloc[0].to_pydatetime() == datetime.fromisoformat(moment)
    assert dates.notna().all()


@pytest.mark.parametrize(
    ("text", "dropped"),
    [("2025-03-14T10:00:00Z", True), ("2025-03-14 10:00:00 -05:00", True), ("2025-03-14 10:00:00.5", False)],
)
def test_zone_is_dropped_and_said(text: str, dropped: bool) -> None:
    assert read_dates(_column([text] * 5)).zone_dropped is dropped


@pytest.mark.parametrize(
    ("values", "kind"),
    [
        ([f"1.{i % 5}.{20 + i % 9}" for i in range(60)], "category"),
        ([f"10.{i % 12 + 1}.22" for i in range(60)], "category"),
        ([f"06 12 34 56 {i:02}" for i in range(60)], "integer"),
        ([f"{i % 3 + 1}/2" for i in range(60)], "category"),
        ([f"2024-T{i % 4 + 1}" for i in range(60)], "category"),
        (["May", "June"] * 30, "category"),
        ([f"A-{i % 12 + 1}-2024" for i in range(60)], "category"),
        (["99/99/2024", "98/99/2024"] * 30, "category"),
        ([f"06-12-{3456 + i}" for i in range(60)], "date"),  # as before M22: the day-first format reads it
        (["2024-02-30 10:00:00 Z", "2023-02-31 10:00:00 Z"] * 30, "category"),
        (["25:10 12/03/2024", "26:10 12/03/2024"] * 30, "category"),
        (["12/13/25 25:00", "12/14/25 26:00"] * 30, "category"),
    ],
)
def test_not_dates(values: list[str], kind: str) -> None:
    reading = read_dates(_column(values))
    assert reading is None or reading.rate < 0.95
    assert infer_column("x", _column(values)).kind == kind


def test_a_tie_is_day_first_and_ambiguous() -> None:
    reading = read_dates(_column(["01/02/25", "03/04/25", "05/06/25"] * 20))
    assert (reading.order, reading.ambiguous) == ("dmy", True)


def test_values_not_read_become_missing() -> None:
    dates = convert_dates(_column(["31/12/25", "soon", "12/31/25", None]), "dmy")
    assert dates.isna().tolist() == [False, True, True, True]


def test_empty_column() -> None:
    assert read_dates(_column([])) is None
