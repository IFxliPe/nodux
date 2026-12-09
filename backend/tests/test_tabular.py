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
    assert "1000" in table.notices[0]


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
