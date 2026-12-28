"""Dates in words in a question (M23)."""

import pytest

from app.services.ask_time import BareMonth, Period, TimeRange, read_period, read_time
from app.services.ask_words import fold_words


@pytest.mark.parametrize(
    ("text", "period"),
    [
        ("may 2026", Period("2026-05", "2026-05")),
        ("mayo de 2026", Period("2026-05", "2026-05")),
        ("mai 2026", Period("2026-05", "2026-05")),
        ("sept 2025", Period("2025-09", "2025-09")),
        ("June of 2025", Period("2025-06", "2025-06")),
        ("2025-07", Period("2025-07", "2025-07")),
        ("2025-07-14", Period("2025-07-14", "2025-07-14")),
        ("q1 2025", Period("2025-01", "2025-03")),
        ("T1 2025", Period("2025-01", "2025-03")),
        ("Q4 of 2025", Period("2025-10", "2025-12")),
        ("first quarter of 2025", Period("2025-01", "2025-03")),
        ("primer trimestre de 2025", Period("2025-01", "2025-03")),
        ("premier trimestre 2025", Period("2025-01", "2025-03")),
        ("troisième trimestre 2025", Period("2025-07", "2025-09")),
        ("year 2025", Period("2025", "2025")),
        ("año 2025", Period("2025", "2025")),
        ("march", BareMonth(3)),
        ("month of March 2025", Period("2025-03", "2025-03")),
        ("mes de marzo", BareMonth(3)),
        ("mois de mars", BareMonth(3)),
    ],
)
def test_read_period(text, period):
    words = fold_words(text)
    assert read_period(words, 0) == (period, len(words))


@pytest.mark.parametrize("text", ["q5 2025", "q1", "2025-13", "2025-02-30", "banana 2025", "2025", "first of 2025", ""])
def test_no_period(text):
    assert read_period(fold_words(text), 0) is None


def test_read_time_needs_a_lead_for_short_words():
    assert read_time(("may",), 0, led=False) is None
    assert read_time(("may",), 0, led=True) == (BareMonth(5), 1)
    assert read_time(("2025",), 0, led=False) is None
    assert read_time(("2025",), 0, led=True) == (Period("2025", "2025"), 1)
    assert read_time(("40",), 0, led=True) is None


@pytest.mark.parametrize(
    ("text", "led"),
    [
        ("january to march 2025", False),
        ("enero a marzo de 2025", False),
        ("janvier à mars 2025", False),
        ("january until march 2025", True),
        ("janvier jusqu'en mars 2025", True),
    ],
)
def test_ranges(text, led):
    words = fold_words(text)
    assert read_time(words, 0, led) == (TimeRange(BareMonth(1), Period("2025-03", "2025-03")), len(words))


def test_year_ranges_need_a_lead():
    assert read_time(("1980", "to", "2000"), 0, led=True) == (
        TimeRange(Period("1980", "1980"), Period("2000", "2000")),
        3,
    )
    assert read_time(("1980", "to", "2000"), 0, led=False) is None
