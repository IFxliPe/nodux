"""Loading, typing and profiling must stay identical while they are rewritten.

Golden records come from scripts/make_typing_golden.py (recorded 2026-12-14,
before M15c). The per-value helpers are also checked against the frozen copy
in tests/reference_typing.py on random strings and odd cells.
"""

import json
import random
from datetime import date, datetime, time

import pandas as pd
import pytest
from pandas.testing import assert_series_equal

from app.services import tabular, typing_rules
from scripts.make_typing_golden import GOLDEN, build_all
from tests import reference_typing as reference

STORED = json.loads(GOLDEN.read_text(encoding="utf-8"))


@pytest.fixture(scope="module")
def rebuilt() -> dict:
    return build_all()


def test_corpus_has_every_record(rebuilt: dict) -> None:
    assert len(STORED) >= 12
    assert sorted(rebuilt) == sorted(STORED)


@pytest.mark.parametrize("key", sorted(STORED))
def test_golden_records_match(rebuilt: dict, key: str) -> None:
    assert rebuilt[key] == STORED[key]


ALPHABET = "0123456789.,-+ %$€£e ()"


def random_strings(count: int) -> list[str]:
    rng = random.Random(1514)
    return ["".join(rng.choice(ALPHABET) for _ in range(rng.randint(0, 14))) for _ in range(count)]


EDGE_STRINGS = [
    "1,234.50", "-$1,234.50", "€12", "12%", "12 %", ".5", "-0", "1e5", "00123", "12345678901234567890",
    "1 234,5", "1.234,5", "12,5", "3,0 %", "1 000", "inf", "nan", "-inf", "1e400", "", "%", "$",
    "1.234.567,89", "12,345,678.9", "+.5e-3", "1,2,3", "١٢٣",
]


@pytest.mark.parametrize("separator", [".", ","])
def test_numbers_match_reference_on_random_strings(separator: str) -> None:
    values = pd.Series(random_strings(5000) + EDGE_STRINGS, dtype=object)
    got, got_marker = typing_rules._numbers(values, separator)
    want, want_marker = reference._numbers(values, separator)
    assert_series_equal(got, want)
    assert got_marker == want_marker


def test_vote_separator_matches_reference() -> None:
    strings = random_strings(5000) + EDGE_STRINGS
    rng = random.Random(7)
    for _ in range(200):
        chunk = pd.Series(rng.sample(strings, rng.randint(1, 60)), dtype=object)
        assert typing_rules._vote_separator(chunk) == reference._vote_separator(chunk)
    whole = pd.Series(strings, dtype=object)
    assert typing_rules._vote_separator(whole) == reference._vote_separator(whole)


def test_missing_mask_matches_reference() -> None:
    markers = ["", " ", "NA", "n/a", " N/A ", "Null", "NONE", "-", "—", "nan", "NaN", "#N/A", "#n/a", "x", "0"]
    values = pd.Series(random_strings(2000) + markers + [None, float("nan")], dtype=object)
    assert_series_equal(typing_rules._missing_mask(values), reference._missing_mask(values))


ODD_CELLS = [
    None, "", " x ", "  ", 1.0, 2.5, 1e16, 1e15, -1e15 + 1, -0.0, float("nan"), True, False, 3, -7,
    date(2024, 2, 29), datetime(2024, 1, 2), datetime(2024, 1, 2, 10, 30), time(9, 15),
    "a" * (reference.MAX_CELL_CHARS + 5), "  " + "b" * reference.MAX_CELL_CHARS + " ",
]


def test_cells_match_reference() -> None:
    for value in ODD_CELLS:
        assert tabular._xlsx_cell(value) == reference._xlsx_cell(value), value
    rows = [tuple(ODD_CELLS), (1.0, "", None, " "), (), ("", None), ("a", 2.0, None)]
    for row in rows:
        assert tabular._trim(row) == reference._trim(row), row
    texts = [cell for cell in ODD_CELLS if cell is None or isinstance(cell, str)]
    column = tuple(texts * 3 + [" y", "y ", "y", "\u00a0z\u00a0"] + random_strings(500))
    want_counter = [0]
    want = [reference._clean_cell(value, want_counter) for value in column]
    got, truncated = tabular._clean_column(column)
    assert got.tolist() == want
    assert truncated == want_counter[0] == 3
    empty, none_cut = tabular._clean_column((None, None))
    assert empty.tolist() == [None, None] and none_cut == 0
