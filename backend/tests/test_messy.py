"""Messy rows: title rows above the header, totals rows, empty unnamed columns."""

import pytest

from app.services.messy import drop_empty_columns, drop_total_rows, find_header, looks_numeric


@pytest.mark.parametrize("text", ["1", "-2", "+3.5", "1,5", "1 234,56", "1,234.5", "12%", ".5", "1\u00a0000"])
def test_looks_numeric(text):
    assert looks_numeric(text)


@pytest.mark.parametrize("text", ["a", "1a", "2024-01-01", "", "%", "1-2"])
def test_not_numeric(text):
    assert not looks_numeric(text)


def test_title_rows_skipped():
    rows = [["Survey 2024"], ["Source: synthetic", None, "2024-01-01"], ["a", "b", "c"], ["1", "x", "2"], ["2", "y", "3"]]
    assert find_header(rows) == 2


def test_header_on_first_row():
    assert find_header([["a", "b"], ["1", "2"]]) == 0


def test_all_numeric_rows_keep_row0():
    assert find_header([["1", "2"], ["3", "4"], ["5", "6"]]) == 0


def test_partial_header_stays():
    header = ["name", "city", "team", "role"] + [None] * 6  # 4 named of 10: not title-like (> max(2, 2))
    data = [[f"t{i}{j}" for j in range(10)] for i in range(5)]
    assert find_header([header, *data]) == 0
    # Known limit (ledger): a header with only 1-2 named cells over a wide text table
    # cannot be told apart from a title row and is skipped.


def test_header_needs_a_row_after_it():
    assert find_header([["Title"], ["a", "b"]]) == 0


def test_text_rows_before_header_must_be_title_like():
    # Row 0 has 3 filled cells over a 4-wide table: more than max(2, 0.8), so it is not a title.
    rows = [["x", "y", "z"], ["a", "b", "c", "d"], ["1", "2", "3", "4"]]
    assert find_header(rows) == 0


def test_only_first_20_rows_scanned():
    rows = [["note"]] * 20 + [["a", "b"], ["1", "2"]]
    assert find_header(rows) == 0


def test_totals_dropped():
    rows = [["a", "1"], ["b", "2"], ["Total général", "3"]]
    assert drop_total_rows(rows) == (rows[:2], 1)


@pytest.mark.parametrize("label", ["TOTAL", "Totaux", "totales", "Grand total", "Somme", "Suma", "Sum", "Total: all"])
def test_total_words(label):
    rows = [["a", "1"], [label, "3"]]
    assert drop_total_rows(rows)[1] == 1


def test_total_after_numeric_cells():
    rows = [["1", "a", "1"], ["", "Total", "3"]]
    assert drop_total_rows(rows)[1] == 1


def test_totals_near_misses():
    assert drop_total_rows([["Total", "1"], ["b", "2"]])[1] == 0  # middle row stays
    assert drop_total_rows([["a", "1"], ["Totally", "2"]])[1] == 0  # word boundary
    assert drop_total_rows([["a", "1"], ["Summary", "2"]])[1] == 0
    assert drop_total_rows([["a", "1"], ["Total", "n/a"]])[1] == 0  # no number
    assert drop_total_rows([["a", "1"], ["Totals east", "2"]])[1] == 0  # "totals" is not in the list


def test_many_totals_capped_at_three():
    rows = [["a", "1"], ["Total A", "1"], ["Total B", "2"], ["Total C", "3"], ["Total", "6"]]
    kept, dropped = drop_total_rows(rows)
    assert dropped == 3
    assert kept == rows[:2]


def test_totals_never_drop_the_first_row():
    kept, dropped = drop_total_rows([["Total", "1"], ["Total", "2"]])
    assert dropped == 1 and kept == [["Total", "1"]]


def test_empty_unnamed_column_dropped():
    assert drop_empty_columns([None, "a", "b"], [[None, "1", "2"], ["", "3"]]) == (["a", "b"], [["1", "2"], ["3"]], 1)


def test_named_empty_column_kept():
    header = ["a", "notes", "b"]
    rows = [["1", None, "2"], ["3", "", "4"]]
    assert drop_empty_columns(header, rows) == (header, rows, 0)


def test_unnamed_column_with_values_kept():
    header = ["a", None]
    rows = [["1", "x"]]
    assert drop_empty_columns(header, rows) == (header, rows, 0)
