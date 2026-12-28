import io
import json
from pathlib import Path

from fastapi.testclient import TestClient
from openpyxl import Workbook

URL = "/api/v1/datasets/profile"
XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
CSV = b"age,answer,city\n20,yes,Lyon\n30,no,Paris\n41,yes,Lyon\n"


def _xlsx() -> bytes:
    wb = Workbook()
    ws = wb.active
    ws.title = "Responses"
    ws.append(["age", "answer"])
    ws.append([20, "yes"])
    ws.append([30, "no"])
    notes = wb.create_sheet("Notes")
    notes.append(["topic", "text", "extra"])
    notes.append(["a", "b", "c"])
    buffer = io.BytesIO()
    wb.save(buffer)
    return buffer.getvalue()


def post(client: TestClient, content: bytes, name: str = "data.csv", mime: str = "text/csv", **data: str):
    return client.post(URL, files={"file": (name, content, mime)}, data=data or None)


def assert_error(response, status: int, code: str) -> None:
    assert response.status_code == status, response.text
    assert response.json()["error"]["code"] == code


def test_profile_csv(client: TestClient) -> None:
    response = post(client, CSV)
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["columns_count"] == 3
    assert body["rows"] == 3
    assert body["file_type"] == "csv"
    assert [c["kind"] for c in body["columns"]] == ["integer", "boolean", "category"]
    assert response.headers["x-content-type-options"] == "nosniff"


def test_profile_xlsx(client: TestClient) -> None:
    response = post(client, _xlsx(), "book.xlsx", XLSX_MIME)
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["file_type"] == "xlsx"
    assert body["sheets"] == ["Responses", "Notes"]
    assert body["sheet"] == "Responses"


def test_profile_xlsx_sheet(client: TestClient) -> None:
    body = post(client, _xlsx(), "book.xlsx", XLSX_MIME, sheet="Notes").json()
    assert body["sheet"] == "Notes"
    assert body["columns_count"] == 3


def test_profile_overrides(client: TestClient) -> None:
    body = post(client, CSV, overrides=json.dumps({"age": "category"})).json()
    assert body["columns"][0]["kind"] == "category"
    assert body["columns"][0]["overridden"] is True


def test_profile_rejects_json(client: TestClient) -> None:
    assert_error(post(client, CSV, "data.json", "text/plain"), 415, "unsupported_file_type")


def test_profile_rejects_xlsx_with_text_mime(client: TestClient) -> None:
    assert_error(post(client, _xlsx(), "book.xlsx", "text/plain"), 415, "unsupported_file_type")


def test_profile_rejects_csv_with_xlsx_mime(client: TestClient) -> None:
    assert_error(post(client, CSV, "data.csv", XLSX_MIME), 415, "unsupported_file_type")


def test_profile_bad_overrides(client: TestClient) -> None:
    assert_error(post(client, CSV, overrides="{not json"), 422, "invalid_overrides")
    assert_error(post(client, CSV, overrides=json.dumps(["age"])), 422, "invalid_overrides")
    assert_error(post(client, CSV, overrides=json.dumps({"age": "banana"})), 422, "invalid_overrides")
    assert_error(post(client, CSV, overrides=json.dumps({"nope": "text"})), 422, "invalid_overrides")
    too_many = {f"c{i}": "text" for i in range(201)}
    assert_error(post(client, CSV, overrides=json.dumps(too_many)), 422, "invalid_overrides")


def test_validate_still_rejects_xlsx(client: TestClient) -> None:
    response = client.post(
        "/api/v1/datasets/validate", files={"file": ("book.xlsx", _xlsx(), XLSX_MIME)}
    )
    assert_error(response, 415, "unsupported_file_type")


RETAIL = Path(__file__).resolve().parents[2] / "frontend" / "public" / "samples" / "nodux-retail-sample-synthetic.csv"
XLSM_MIME = "application/vnd.ms-excel.sheet.macroEnabled.12"


def test_profile_tsv_has_no_sales_template(client: TestClient) -> None:
    raw = RETAIL.read_bytes()
    assert post(client, raw).json()["sales_template"] is not None
    tabs = raw.replace(b",", b"\t")
    response = post(client, tabs, "retail.tsv", "text/tab-separated-values")
    assert response.status_code == 200, response.text
    assert response.json()["sales_template"] is None
    sales = client.post("/api/v1/datasets/validate", files={"file": ("retail.tsv", tabs, "text/tab-separated-values")})
    assert_error(sales, 415, "unsupported_file_type")


def test_profile_title_rows_have_no_sales_template(client: TestClient) -> None:
    # the sales endpoints read the header from the first row
    body = post(client, b"Sales report\n" + RETAIL.read_bytes()).json()
    assert [n["code"] for n in body["notices"]] == ["title_rows_skipped"]
    assert body["sales_template"] is None


def test_profile_txt_and_xlsm(client: TestClient) -> None:
    assert post(client, CSV, "data.txt", "text/plain").status_code == 200
    response = post(client, _xlsx(), "book.xlsm", XLSM_MIME)
    assert response.status_code == 200, response.text
    assert response.json()["file_type"] == "xlsx"


def test_profile_xls_says_save_as_xlsx(client: TestClient) -> None:
    response = post(client, b"x", "old.xls", "application/vnd.ms-excel")
    assert_error(response, 415, "unsupported_file_type")
    assert "save it as .xlsx" in response.json()["error"]["message"]
