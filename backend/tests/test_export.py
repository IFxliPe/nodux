import csv
import io
import json

import pytest
from fastapi.testclient import TestClient

from app.services.report import escape_cell, report_filename
from tests.test_datasets_api import SAMPLE, assert_error

URL = "/api/v1/datasets/export"
ANALYZE_URL = "/api/v1/datasets/analyze"
HEADER = "order_id,order_date,category,region,quantity,unit_price,unit_cost"


def post(client: TestClient, url: str, content: bytes, name: str = "data.csv", **data: str):
    return client.post(url, files={"file": (name, content, "text/csv")}, data=data or None)


def rows_of(response) -> list[list[str]]:
    assert response.content.startswith(b"\xef\xbb\xbf")  # BOM, so Excel reads UTF-8
    return list(csv.reader(io.StringIO(response.content.decode("utf-8-sig"))))


def table(rows: list[list[str]], first_header: str) -> list[dict[str, str]]:
    """Rows of the block that starts with the header row `first_header`."""
    start = next(i for i, row in enumerate(rows) if row and row[0] == first_header)
    header = rows[start]
    block = []
    for row in rows[start + 1:]:
        if not row:
            break
        block.append(dict(zip(header, row, strict=True)))
    return block


def meta(rows: list[list[str]]) -> dict[str, str]:
    return {row[0]: row[1] for row in rows if len(row) == 2}


@pytest.mark.parametrize(
    ("value", "expected"),
    [
        ("=1+1", "'=1+1"),
        ("+SUM(A1)", "'+SUM(A1)"),
        ("-2+3", "'-2+3"),
        ("@cmd", "'@cmd"),
        ("\t=x", "'\t=x"),
        ("\r=x", "'\r=x"),
        ("  =HYPERLINK(\"x\")", "'  =HYPERLINK(\"x\")"),
        ("＝1+1", "'＝1+1"),
        ("Home", "Home"),
        ("Café & Co", "Café & Co"),
        ("", ""),
    ],
)
def test_escape_cell(value: str, expected: str) -> None:
    assert escape_cell(value) == expected


@pytest.mark.parametrize(
    ("source", "expected"),
    [
        ("sales 2025.csv", "sales-2025-summary.csv"),
        ('evil";\r\nX: y.csv', "evil-X-y-summary.csv"),
        ("ventas_año.csv", "ventas_a-o-summary.csv"),
        ("###.csv", "dataset-summary.csv"),
        ("x" * 300 + ".csv", "x" * 60 + "-summary.csv"),
    ],
)
def test_report_filename_is_header_safe(source: str, expected: str) -> None:
    assert report_filename(source) == expected


def test_export_matches_the_analysis(client: TestClient) -> None:
    raw = SAMPLE.read_bytes()
    analysis = post(client, ANALYZE_URL, raw, SAMPLE.name).json()
    response = post(client, URL, raw, SAMPLE.name)

    assert response.status_code == 200
    assert response.headers["content-type"] == "text/csv; charset=utf-8"
    assert response.headers["content-disposition"] == (
        'attachment; filename="nodux-retail-sample-synthetic-summary.csv"'
    )
    assert response.headers["cache-control"] == "no-store"
    rows = rows_of(response)
    assert rows[0] == ["Nodux Studio summary report"]
    info = meta(rows)
    assert info["Calculated by"].startswith("Nodux Studio backend")
    assert info["Source file"] == SAMPLE.name  # keeps the "synthetic" label
    assert info["Rows used"] == str(analysis["rows"]["used"])
    assert info["Categories"] == "All"

    metrics = table(rows, "section")
    summary = metrics[0]
    assert summary["section"] == "summary"
    for field in ("revenue", "cost", "gross_profit", "gross_margin", "orders", "lines", "units"):
        assert summary[field] == str(analysis["summary"][field])
    for section, key in (("month", "by_month"), ("category", "by_category"), ("region", "by_region")):
        exported = [row for row in metrics if row["section"] == section]
        assert [row["key"] for row in exported] == [g["key"] for g in analysis[key]]
        assert [row["revenue"] for row in exported] == [g["revenue"] for g in analysis[key]]

    insights = table(rows, "rule") if analysis["insights"] else []
    assert [row["rule"] for row in insights] == [i["rule"] for i in analysis["insights"]]


def test_export_applies_the_filters(client: TestClient) -> None:
    data = (
        HEADER
        + "\nA1,2025-01-05,Home,North,2,10.00,6.00"
        + "\nA2,2025-02-01,Garden,South,1,4.00,1.00"
        + "\nA3,2025-03-01,Home,South,1,5.00,1.00\n"
    ).encode()
    form = {"date_from": "2025-02-01", "categories": json.dumps(["Home"])}
    rows = rows_of(post(client, URL, data, **form))

    info = meta(rows)
    assert info["Date from"] == "2025-02-01"
    assert info["Date to"] == "Any"
    assert info["Categories"] == "Home"
    assert info["Rows used"] == "1"
    summary = table(rows, "section")[0]
    assert (summary["revenue"], summary["cost"], summary["gross_profit"]) == ("5.00", "1.00", "4.00")


def test_export_neutralises_formulas_from_the_file(client: TestClient) -> None:
    data = (
        HEADER
        + '\nA1,2025-01-05,"=HYPERLINK(""http://x"",""y"")",@North,2,10.00,6.00'
        + "\nA2,2025-01-06,+cmd,-South,1,4.00,9.00\n"
    ).encode()
    response = post(
        client, URL, data, "=evil.csv", categories=json.dumps(['=HYPERLINK("http://x","y")', "+cmd"]),
    )

    assert response.status_code == 200
    rows = rows_of(response)
    for row in rows:
        for cell in row:
            assert cell[:1] not in {"=", "+", "@"}, row
    keys = {row["key"] for row in table(rows, "section")}
    assert {"'=HYPERLINK(\"http://x\",\"y\")", "'+cmd", "'@North", "'-South"} <= keys
    assert meta(rows)["Source file"] == "'=evil.csv"
    # Figures we computed stay numbers, even when negative.
    loss = next(row for row in table(rows, "section") if row["key"] == "'+cmd")
    assert loss["gross_profit"] == "-5.00"


def test_export_rejects_what_analyze_rejects(client: TestClient) -> None:
    response = post(client, URL, b"a,b\n1,2\n", "data.txt")
    assert_error(response, 415, "unsupported_file_type")
    response = post(client, URL, SAMPLE.read_bytes(), SAMPLE.name, date_from="2025/01/01")
    assert_error(response, 422, "invalid_filter")
