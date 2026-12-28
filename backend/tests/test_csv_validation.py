import pytest

from app.core.errors import AppError
from app.services.csv_validation import (
    UploadLimits,
    check_value,
    decode_csv_bytes,
    detect_delimiter,
    detect_mapping,
    validate_dataset,
)
from app.services.dataset_schema import FIELDS_BY_NAME, normalize_header

LIMITS = UploadLimits(max_bytes=1024 * 1024, max_rows=1000, max_columns=20)
HEADER = "order_id,order_date,category,product,region,quantity,unit_price,unit_cost\n"
GOOD_ROW = "A-1,2025-03-01,Home,Lamp,North,2,39.00,20.00\n"


def run(text: str, mapping: dict[str, str | None] | None = None, limits: UploadLimits = LIMITS):
    return validate_dataset(text.encode("utf-8"), "data.csv", limits, mapping)


def error_code(text: str, limits: UploadLimits = LIMITS) -> str:
    with pytest.raises(AppError) as caught:
        run(text, limits=limits)
    return caught.value.code


# ------------------------------------------------------------ valid files


def test_valid_file_is_accepted_with_detected_mapping() -> None:
    report = run(HEADER + GOOD_ROW * 3)

    assert report.status == "valid"
    assert report.mapping_source == "detected"
    assert report.missing_required == []
    assert report.mapping["unit_cost"] == "unit_cost"
    assert report.quality.total_rows == 3
    assert report.quality.valid_rows == 3
    assert report.quality.invalid_rows == 0
    assert report.quality.duplicate_rows == 2
    assert report.quality.distinct_order_ids == 1
    assert len(report.preview) == 3


def test_semicolon_and_windows_1252_file_from_excel() -> None:
    text = "Order ID;Date;Category;Qty;Price;Cost\r\nA-1;2025-03-01;Café;1;2.50;1.00\r\n"
    report = validate_dataset(text.encode("cp1252"), "excel.csv", LIMITS)

    assert report.file.delimiter == ";"
    assert report.file.encoding == "windows-1252"
    assert report.preview[0][2] == "Café"
    assert report.status == "valid"
    assert any("Windows-1252" in notice for notice in report.notices)


def test_utf8_bom_is_removed_from_first_column_name() -> None:
    report = validate_dataset(b"\xef\xbb\xbf" + (HEADER + GOOD_ROW).encode(), "bom.csv", LIMITS)

    assert report.columns[0] == "order_id"
    assert report.file.encoding == "utf-8"


def test_quoted_fields_with_delimiter_and_newline() -> None:
    row = 'A-1,2025-03-01,Home,"Lamp, large\nwhite",North,1,39.00,20.00\n'
    report = run(HEADER + row + GOOD_ROW)

    assert report.status == "valid"
    assert report.preview[0][3] == "Lamp, large\nwhite"
    assert report.quality.total_rows == 2


# ------------------------------------------------------------ rejected files


@pytest.mark.parametrize(
    ("text", "code"),
    [
        ("", "empty_file"),
        ("   \n\n", "empty_file"),
        (HEADER, "no_data_rows"),
        ("only_one_column\n1\n", "single_column"),
        ("a,,c\n1,2,3\n", "empty_column_name"),
        ("a,b,a\n1,2,3\n", "duplicate_column_names"),
        ('a,b\n"unclosed,2\n', "malformed_csv"),
    ],
)
def test_bad_files_are_rejected_with_clear_codes(text: str, code: str) -> None:
    assert error_code(text) == code


def test_binary_files_are_rejected_and_utf16_is_read() -> None:
    with pytest.raises(AppError) as binary:
        validate_dataset(b"PK\x03\x04\x00\x00binary", "x.csv", LIMITS)
    assert binary.value.code == "binary_file"
    with pytest.raises(AppError) as utf16:
        validate_dataset(HEADER.encode("utf-16"), "x.csv", LIMITS)
    assert utf16.value.code == "no_data_rows"  # decoded: the header alone is the problem


def test_size_row_and_column_limits() -> None:
    small = UploadLimits(max_bytes=50, max_rows=2, max_columns=3)
    assert error_code(HEADER + GOOD_ROW, small) == "file_too_large"
    assert error_code("a,b\n1,2\n1,2\n1,2\n", UploadLimits(1000, 2, 5)) == "too_many_rows"
    assert error_code("a,b,c,d\n1,2,3,4\n", UploadLimits(1000, 5, 3)) == "too_many_columns"


# ------------------------------------------------------------ row issues


def test_invalid_rows_are_counted_not_dropped() -> None:
    rows = (
        GOOD_ROW
        + "A-2,03/01/2025,Home,Lamp,North,2,39.00,20.00\n"  # wrong date format
        + "A-3,2025-02-30,Home,Lamp,North,2,39.00,20.00\n"  # impossible date
        + "A-4,2025-03-01,Home,Lamp,North,0,39.00,20.00\n"  # quantity below 1
        + "A-5,2025-03-01,Home,Lamp,North,1.5,39.00,20.00\n"  # not whole
        + "A-6,2025-03-01,Home,Lamp,North,1,\"39,50\",20.00\n"  # decimal comma
        + "A-7,2025-03-01,,Lamp,North,1,39.00,-1\n"  # missing category, negative cost
        + "A-8,2025-03-01,Home\n"  # short row
    )
    report = run(HEADER + rows)

    assert report.status == "has_errors"
    assert report.quality.total_rows == 8
    assert report.quality.valid_rows == 1
    assert report.quality.invalid_rows == 7
    codes = [(issue.row, issue.code) for issue in report.issues]
    assert (2, "invalid_date") in codes
    assert (3, "invalid_date") in codes
    assert (4, "out_of_range") in codes
    assert (5, "invalid_integer") in codes
    assert (6, "invalid_decimal") in codes
    assert (7, "missing_value") in codes and (7, "out_of_range") in codes
    assert (8, "wrong_column_count") in codes
    assert report.issues[0].line == 3  # header is line 1, first data row line 2


def test_blank_lines_are_reported() -> None:
    report = run(HEADER + GOOD_ROW + "\n,,,,,,,\n" + GOOD_ROW)

    assert report.quality.total_rows == 2
    assert report.quality.blank_lines_skipped == 2
    assert any("blank line" in notice for notice in report.notices)


def test_formula_like_text_is_kept_and_warned() -> None:
    row = "A-1,2025-03-01,Home,=HYPERLINK(\"x\"),North,2,39.00,20.00\n"
    report = run(HEADER + row)

    assert report.status == "valid"
    assert report.preview[0][3] == '=HYPERLINK("x")'
    assert report.quality.warning_count == 1
    assert report.issues[0].code == "formula_like_value"


def test_issue_list_is_capped_but_counts_are_complete() -> None:
    bad = "A-1,bad-date,Home,Lamp,North,2,39.00,20.00\n" * 300
    report = run(HEADER + bad)

    assert report.quality.error_count == 300
    assert len(report.issues) == 200
    assert report.issues_truncated is True


# ------------------------------------------------------------ mapping


def test_missing_required_columns_need_mapping() -> None:
    report = run("ref,when,group,n,amount,spend\nA-1,2025-03-01,Home,1,2.00,1.00\n")

    assert report.status == "needs_mapping"
    assert report.quality.valid_rows is None
    assert set(report.missing_required) == {
        "order_id", "order_date", "category", "quantity", "unit_price", "unit_cost",
    }


def test_manual_mapping_makes_file_valid() -> None:
    mapping = {
        "order_id": "ref", "order_date": "when", "category": "group",
        "quantity": "n", "unit_price": "amount", "unit_cost": "spend",
    }
    report = run("ref,when,group,n,amount,spend\nA-1,2025-03-01,Home,1,2.00,1.00\n", mapping)

    assert report.status == "valid"
    assert report.mapping_source == "manual"
    assert report.mapping["product"] is None


@pytest.mark.parametrize(
    "mapping",
    [
        {"not_a_field": "a"},
        {"order_id": "missing_column"},
        {"order_id": "a", "category": "a"},
    ],
)
def test_bad_manual_mapping_is_rejected(mapping: dict[str, str | None]) -> None:
    with pytest.raises(AppError) as caught:
        run("a,b\n1,2\n", mapping)
    assert caught.value.code == "invalid_mapping"


# ------------------------------------------------------------ helpers


def test_helpers() -> None:
    assert normalize_header("  Unit Price ") == "unit_price"
    assert detect_delimiter("a\tb\tc\n1\t2\t3") == "\t"
    assert detect_delimiter("single") == ","
    assert decode_csv_bytes("ñ".encode())[1] == "utf-8"
    assert detect_mapping(["Qty", "PRICE", "price"])["unit_price"] == "PRICE"
    assert check_value(FIELDS_BY_NAME["product"], "") is None
    assert check_value(FIELDS_BY_NAME["unit_price"], "1e5") is not None
    assert check_value(FIELDS_BY_NAME["unit_price"], "NaN") is not None
