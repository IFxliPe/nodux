import io
import zipfile
from datetime import date, datetime, time

import pytest
from openpyxl import Workbook
from openpyxl.styles import PatternFill

from app.core.errors import AppError
from app.services.tabular import TableLimits, check_xlsx_archive, load_table

LIMITS = TableLimits(max_bytes=5_000_000, max_rows=1000, max_columns=200, max_cells=1_000_000)


def _save(wb: Workbook) -> bytes:
    buffer = io.BytesIO()
    wb.save(buffer)
    return buffer.getvalue()


def _two_sheets() -> bytes:
    wb = Workbook()
    first = wb.active
    first.title = "Responses"
    first.append(["name", "score"])
    first.append(["Ana", 3])
    notes = wb.create_sheet("Notes")
    notes.append(["topic", "text"])
    notes.append(["a", "b"])
    notes.append(["c", "d"])
    return _save(wb)


def test_xlsx_lists_sheets_and_reads_first():
    table = load_table(_two_sheets(), "book.xlsx", LIMITS)
    assert table.file_type == "xlsx"
    assert table.sheets == ["Responses", "Notes"]
    assert table.sheet == "Responses"
    assert list(table.frame.columns) == ["name", "score"]


def test_xlsx_reads_requested_sheet():
    table = load_table(_two_sheets(), "book.xlsx", LIMITS, sheet="Notes")
    assert table.sheet == "Notes"
    assert list(table.frame.columns) == ["topic", "text"]
    assert len(table.frame) == 2


def test_xlsx_unknown_sheet():
    with pytest.raises(AppError) as err:
        load_table(_two_sheets(), "book.xlsx", LIMITS, sheet="Missing")
    assert err.value.status == 422
    assert err.value.code == "unknown_sheet"
    assert "Responses" in err.value.message and "Notes" in err.value.message


def test_xlsx_cell_conversion():
    wb = Workbook()
    ws = wb.active
    ws.append(["int", "float", "day", "moment", "flag", "blank", "whole", "only_date"])
    ws.append([3, 2.5, datetime(2026, 1, 5), datetime(2026, 1, 5, 8, 30), True, None, 4.0, date(2026, 2, 1)])
    ws.append([1, 1, 1, 1, 1, 1, 1, 1])
    row = load_table(_save(wb), "t.xlsx", LIMITS).frame.iloc[0].tolist()
    assert row == ["3", "2.5", "2026-01-05", "2026-01-05T08:30:00", "true", None, "4", "2026-02-01"]


def test_xlsx_type_zoo_matches_previous_reader():
    """Pins how each cell type becomes text, so a reader switch changes nothing."""
    wb = Workbook()
    ws = wb.active
    ws.title = "Data"
    ws.append([None, "int", "float", "bool", "date", "datetime", "time", "text", "neg", "pct"])
    ws.append([None, 42, 3.5, True, date(2024, 3, 1), datetime(2024, 3, 1, 13, 5), time(8, 30), " hi ", -7, 0.25])
    ws.append([None, 1.0, None, False, datetime(2024, 3, 2), None, None, "x", 0, 0.5])
    ws["J2"].number_format = "0%"
    table = load_table(_save(wb), "t.xlsx", LIMITS)
    # Column A has no name and no value: dropped since M15b (it was "column_1").
    assert list(table.frame.columns)[0] == "int"
    assert [n.code for n in table.notices] == ["empty_columns_dropped"]
    assert table.frame.iloc[0].tolist() == ["42", "3.5", "true", "2024-03-01",
                                            "2024-03-01T13:05:00", "08:30:00", "hi", "-7", "0.25"]
    assert table.frame.iloc[1].tolist()[:1] == ["1"]
    assert table.frame.iloc[1]["date"] == "2024-03-02"


def test_xlsx_trims_leading_rows_and_trailing_empty_columns():
    wb = Workbook()
    ws = wb.active
    ws.cell(row=3, column=1, value="a")
    ws.cell(row=3, column=2, value="b")
    ws.cell(row=4, column=1, value=1)
    ws.cell(row=4, column=2, value=2)
    # A formatted but empty cell far to the right widens the sheet.
    ws.cell(row=4, column=6).fill = PatternFill("solid", fgColor="FFFF00")
    ws.cell(row=9, column=1).fill = PatternFill("solid", fgColor="FFFF00")
    table = load_table(_save(wb), "t.xlsx", LIMITS)
    assert list(table.frame.columns) == ["a", "b"]
    assert table.frame.values.tolist() == [["1", "2"]]


def test_xlsx_formula_without_cached_value_is_reported():
    wb = Workbook()
    ws = wb.active
    ws.append(["x", "double"])
    ws.append([2, "=A2*2"])
    table = load_table(_save(wb), "t.xlsx", LIMITS)
    assert table.frame.iloc[0, 1] is None
    assert any("formula" in notice.message.lower() for notice in table.notices)


def test_xlsx_too_many_rows():
    wb = Workbook()
    ws = wb.active
    ws.append(["a", "b"])
    for i in range(6):
        ws.append([i, i])
    limits = TableLimits(max_bytes=5_000_000, max_rows=5, max_columns=200, max_cells=1_000_000)
    with pytest.raises(AppError) as err:
        load_table(_save(wb), "t.xlsx", limits)
    assert err.value.code == "too_many_rows"


def test_xlsx_zip_bomb_rejected():
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("xl/worksheets/sheet1.xml", b"\0" * 2_000_000)
    limits = TableLimits(max_bytes=100_000, max_rows=1000, max_columns=200, max_cells=1_000_000)
    with pytest.raises(AppError) as err:
        load_table(buffer.getvalue(), "bomb.xlsx", limits)
    assert err.value.status == 413
    assert err.value.code == "xlsx_too_large"


def test_xlsx_too_many_entries_rejected():
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        for i in range(5):
            archive.writestr(f"f{i}.xml", b"x")
    with pytest.raises(AppError) as err:
        check_xlsx_archive(buffer.getvalue(), max_uncompressed=1_000_000, max_entries=4)
    assert err.value.code == "xlsx_too_large"


def test_not_a_zip():
    with pytest.raises(AppError) as err:
        load_table(b"hello", "t.xlsx", LIMITS)
    assert err.value.status == 422
    assert err.value.code == "invalid_xlsx"


def test_zip_that_is_not_a_workbook():
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        archive.writestr("hello.txt", b"hi")
    with pytest.raises(AppError) as err:
        load_table(buffer.getvalue(), "t.xlsx", LIMITS)
    assert err.value.code == "invalid_xlsx"


def test_xlsx_empty_sheet():
    with pytest.raises(AppError) as err:
        load_table(_save(Workbook()), "t.xlsx", LIMITS)
    assert err.value.status == 422
    assert err.value.code == "empty_file"


def test_xlsx_cell_cap_stops_reading_early():
    wb = Workbook()
    ws = wb.active
    ws.append(["a", "b", "c"])
    for i in range(10):
        ws.append([i, i, i])
    limits = TableLimits(max_bytes=5_000_000, max_rows=1000, max_columns=200, max_cells=1_000_000, max_xlsx_cells=20)
    with pytest.raises(AppError) as err:
        load_table(_save(wb), "t.xlsx", limits)
    assert err.value.status == 413
    assert err.value.code == "too_many_cells"
    assert "CSV" in err.value.message


def test_xlsx_cell_cap_default_is_lower_than_csv():
    assert LIMITS.max_xlsx_cells < LIMITS.max_cells


def test_xlsx_chart_sheet_is_skipped_or_rejected():
    from openpyxl.chart import BarChart, Reference

    wb = Workbook()
    ws = wb.active
    ws.append(["a", "b"])
    ws.append([1, 2])
    chart = BarChart()
    chart.add_data(Reference(ws, min_col=2, min_row=1, max_row=2))
    wb.create_chartsheet("Chart", 0).add_chart(chart)
    raw = _save(wb)
    table = load_table(raw, "t.xlsx", LIMITS)
    assert table.sheets == ["Chart", "Sheet"]
    assert table.sheet == "Sheet"
    with pytest.raises(AppError) as err:
        load_table(raw, "t.xlsx", LIMITS, sheet="Chart")
    assert err.value.status == 422
    assert err.value.code == "not_a_data_sheet"


def _readme_first(big_rows: int = 30) -> bytes:
    """A real-life layout: a one-column read-me first, a small check table,
    then the data sheet (the biggest table)."""
    wb = Workbook()
    readme = wb.active
    readme.title = "Read me"
    for line in ("Survey file, cleaned", "Prepared by the team", "", "Sheets: checks, data"):
        readme.append([line])
    checks = wb.create_sheet("Checks")
    checks.append(["check", "result"])
    checks.append(["ids unique", "OK"])
    data = wb.create_sheet("Data")
    data.append(["id", "age", "gender"])
    for i in range(big_rows):
        data.append([i, 20 + i % 40, "F" if i % 2 else "M"])
    return _save(wb)


def test_xlsx_one_column_first_sheet_falls_back_to_biggest_table():
    table = load_table(_readme_first(), "book.xlsx", LIMITS)
    assert table.sheets == ["Read me", "Checks", "Data"]
    assert table.sheet == "Data"
    assert list(table.frame.columns) == ["id", "age", "gender"]
    assert len(table.frame) == 30


def test_xlsx_fallback_skips_tables_over_the_cell_cap():
    limits = TableLimits(max_bytes=5_000_000, max_rows=1000, max_columns=200, max_cells=1_000_000, max_xlsx_cells=50)
    table = load_table(_readme_first(big_rows=30), "book.xlsx", limits)
    assert table.sheet == "Checks"


def test_xlsx_requested_one_column_sheet_names_the_sheet():
    with pytest.raises(AppError) as error:
        load_table(_readme_first(), "book.xlsx", LIMITS, "Read me")
    assert error.value.code == "single_column_sheet"
    assert "Read me" in error.value.message


def test_xlsx_only_one_column_sheets():
    wb = Workbook()
    wb.active.append(["just text"])
    wb.active.append(["more text"])
    with pytest.raises(AppError) as error:
        load_table(_save(wb), "book.xlsx", LIMITS)
    assert error.value.code == "single_column_sheet"


def _with_cached_values(raw: bytes, member: str, values: dict[str, str]) -> bytes:
    """Rewrite one sheet part so the given formula cells carry a saved result."""
    import re

    source = zipfile.ZipFile(io.BytesIO(raw))
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as target:
        for info in source.infolist():
            data = source.read(info.filename)
            if info.filename == member:
                text = data.decode("utf-8")
                for ref, value in values.items():
                    pattern = re.compile(rf'(<c r="{ref}"[^>]*>\s*<f>[^<]*</f>)\s*<v\s*/>')
                    text, count = pattern.subn(rf"\g<1><v>{value}</v>", text)
                    assert count == 1, ref
                data = text.encode("utf-8")
            target.writestr(info, data)
    return buffer.getvalue()


def test_xlsx_error_cells_read_as_blank_with_notice():
    wb = Workbook()
    ws = wb.active
    ws.append(["x", "ratio"])
    ws.append([1, "#DIV/0!"])
    ws.append([2, 0.5])
    ws["B2"].data_type = "e"
    table = load_table(_save(wb), "t.xlsx", LIMITS)
    assert table.frame.iloc[0]["ratio"] is None
    assert table.frame.iloc[1]["ratio"] == "0.5"
    assert any("1 cell(s) hold an Excel error" in notice.message for notice in table.notices)


def test_xlsx_mixed_cached_formulas_counted():
    wb = Workbook()
    ws = wb.active
    ws.append(["x", "a", "b", "c"])
    ws.append([1, "=A2*2", "=A2*3", "=A2*4"])
    raw = _with_cached_values(_save(wb), "xl/worksheets/sheet1.xml", {"D2": "2"})
    table = load_table(raw, "t.xlsx", LIMITS)
    assert table.frame.iloc[0]["c"] == "2"
    assert table.frame.iloc[0]["a"] is None
    assert any("2 formula cell(s) have no saved result" in notice.message for notice in table.notices)


# ---------------------------------------------------------------- messy sheets (M15b)

NEW_CODES = {"title_rows_skipped", "total_rows_dropped", "empty_columns_dropped"}


def _messy_sheet() -> bytes:
    wb = Workbook()
    ws = wb.active
    ws.title = "Data"
    ws.cell(row=1, column=2, value="Customer survey 2024")
    ws.cell(row=2, column=2, value="Synthetic data, generated")
    # row 3 blank; column A stays empty everywhere
    for col, name in enumerate(["id", "age", "city"], start=2):
        ws.cell(row=4, column=col, value=name)
    for i in range(30):
        ws.cell(row=5 + i, column=2, value=i + 1)
        ws.cell(row=5 + i, column=3, value=20 + i)
        ws.cell(row=5 + i, column=4, value="Lyon" if i % 2 else "Paris")
    ws.cell(row=35, column=2, value="Total")
    ws.cell(row=35, column=3, value=1035)
    return _save(wb)


def test_xlsx_messy_sheet():
    table = load_table(_messy_sheet(), "messy.xlsx", LIMITS)
    assert list(table.frame.columns) == ["id", "age", "city"]
    assert len(table.frame) == 30
    assert table.frame.iloc[0].tolist() == ["1", "20", "Paris"]
    assert [n.code for n in table.notices] == ["title_rows_skipped", "total_rows_dropped", "empty_columns_dropped"]
    assert [n.params["count"] for n in table.notices] == [2, 1, 1]


def test_xlsx_cell_cap_uses_detected_header_width():
    # 2 title rows then a 3-column table of 10 rows: 30 cells + header fits a cap of 40.
    wb = Workbook()
    ws = wb.active
    ws.append(["Title"])
    ws.append(["Notes"])
    ws.append(["a", "b", "c"])
    for i in range(10):
        ws.append([i, i, i])
    limits = TableLimits(max_bytes=5_000_000, max_rows=1000, max_columns=200, max_cells=1_000_000, max_xlsx_cells=33)
    table = load_table(_save(wb), "t.xlsx", limits)
    assert len(table.frame) == 10
    assert [n.code for n in table.notices] == ["title_rows_skipped"]


def test_clean_xlsx_sample_unchanged():
    from pathlib import Path

    path = Path(__file__).resolve().parents[2] / "frontend" / "public" / "samples" / "nodux-survey-sample-synthetic.xlsx"
    table = load_table(path.read_bytes(), path.name, LIMITS)
    assert len(table.frame) == 600 and len(table.frame.columns) == 11
    assert not {n.code for n in table.notices} & NEW_CODES
