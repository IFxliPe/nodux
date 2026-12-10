import pytest

from app.core.errors import AppError
from app.services.tabular import TableLimits, load_table, unique_headers

LIMITS = TableLimits(max_bytes=5_000_000, max_rows=1000, max_columns=200, max_cells=1_000_000)


def _load(text: str, limits: TableLimits = LIMITS, name: str = "data.csv"):
    return load_table(text.encode("utf-8"), name, limits)


def test_unique_headers_renames_empty_and_duplicates():
    names, notices = unique_headers(["name", "", "name", "age"])
    assert names == ["name", "column_2", "name_2", "age"]
    assert len(notices) == 2


def test_unique_headers_avoids_collision_with_existing_name():
    names, _ = unique_headers(["a", "a", "a_2"])
    assert len(set(names)) == 3


def test_load_csv_returns_string_frame():
    table = load_table(b"a;b\n1,5;x\n;y\n", "data.csv", LIMITS)
    assert table.file_type == "csv"
    assert list(table.frame.columns) == ["a", "b"]
    assert table.frame.iloc[0, 0] == "1,5"
    assert table.frame.iloc[1, 0] is None
    assert table.sheets == []
    assert table.sheet is None


def test_load_csv_too_many_columns():
    header = ",".join(f"c{i}" for i in range(201))
    row = ",".join("1" for _ in range(201))
    with pytest.raises(AppError) as err:
        _load(f"{header}\n{row}\n")
    assert err.value.code == "too_many_columns"


def test_load_csv_too_many_cells():
    limits = TableLimits(max_bytes=5_000_000, max_rows=1000, max_columns=200, max_cells=10)
    with pytest.raises(AppError) as err:
        _load("a,b,c\n1,2,3\n1,2,3\n1,2,3\n1,2,3\n", limits)
    assert err.value.status == 413
    assert err.value.code == "too_many_cells"


def test_load_csv_single_column():
    with pytest.raises(AppError) as err:
        _load("a\n1\n2\n")
    assert err.value.code == "single_column"


def test_load_csv_header_only():
    with pytest.raises(AppError) as err:
        _load("a,b\n")
    assert err.value.code == "no_data_rows"


def test_long_cell_is_truncated():
    table = _load("a,b\n" + "x" * 1500 + ",1\n")
    assert len(table.frame.iloc[0, 0]) == 1000
    assert len(table.notices) == 1
    assert "1000" in table.notices[0].message


def test_short_rows_are_padded():
    table = _load("a,b,c\n1,2\n4,5,6\n")
    assert table.frame.iloc[0, 2] is None
    assert table.frame.iloc[1, 2] == "6"


def test_long_row_is_rejected_with_line():
    with pytest.raises(AppError) as err:
        _load("a,b\n1,2\n1,2,3\n")
    assert err.value.code == "ragged_row"
    assert "3" in err.value.message


def test_unsupported_extension():
    with pytest.raises(AppError) as err:
        _load("a,b\n1,2\n", name="data.txt")
    assert err.value.status == 415
    assert err.value.code == "unsupported_file_type"


# ---------------------------------------------------------------- messy files (M15b)

from pathlib import Path  # noqa: E402

SAMPLES = Path(__file__).resolve().parents[2] / "frontend" / "public" / "samples"
NEW_CODES = {"title_rows_skipped", "total_rows_dropped", "empty_columns_dropped"}


def test_csv_title_rows_and_total():
    table = _load("Report;;\n\nx;y;z\n1;a;2\nTotal;;3\n")
    assert list(table.frame.columns) == ["x", "y", "z"]
    assert table.frame.values.tolist() == [["1", "a", "2"]]
    assert [n.code for n in table.notices] == ["title_rows_skipped", "total_rows_dropped"]
    assert [n.params for n in table.notices] == [{"count": 1}, {"count": 1}]
    assert table.notices[0].message == "1 row(s) above the header were skipped (titles or notes)."
    assert table.notices[1].message == "1 total row(s) at the bottom were dropped so they are not counted twice."


def test_csv_empty_unnamed_column_dropped():
    table = _load("a,,b\n1,,2\n3,,4\n")
    assert list(table.frame.columns) == ["a", "b"]
    assert [n.code for n in table.notices] == ["empty_columns_dropped"]
    assert table.notices[0].message == "1 empty column(s) without a name were dropped."


def test_csv_ragged_check_uses_detected_header():
    # The title row is wider than nothing; rows after the header are checked against it.
    with pytest.raises(AppError) as err:
        _load("Report\na,b\n1,2\n3,4,5\n")
    assert err.value.code == "ragged_row"
    assert "Line 4" in err.value.message


@pytest.mark.parametrize("name", ["nodux-retail-sample-synthetic.csv", "nodux-survey-sample-synthetic.csv"])
def test_clean_samples_unchanged(name):
    raw = (SAMPLES / name).read_bytes()
    table = load_table(raw, name, LIMITS if name.startswith("nodux-survey") else TableLimits(
        max_bytes=5_000_000, max_rows=50_000, max_columns=200, max_cells=1_000_000))
    header = raw.decode("utf-8-sig").splitlines()[0]
    assert ",".join(table.frame.columns) == header or ";".join(table.frame.columns) == header
    lines = [line for line in raw.decode("utf-8-sig").splitlines()[1:] if line.strip()]
    assert len(table.frame) == len(lines)
    assert not {n.code for n in table.notices} & NEW_CODES


def test_existing_notice_messages_unchanged():
    table = _load("name,name,\n" + "x" * 1500 + ",1,2\n")
    assert [n.code for n in table.notices] == ["column_renamed", "column_unnamed", "cells_truncated"]
    assert [n.message for n in table.notices] == [
        "Column 2 repeats the name 'name'; it is called 'name_2'.",
        "Column 3 had no name; it is called 'column_3'.",
        "1 cell(s) were longer than 1000 characters and were cut.",
    ]
    assert table.notices[0].params == {"position": 2, "raw": "name", "name": "name_2"}
    assert table.notices[2].params == {"count": 1, "max": 1000}
