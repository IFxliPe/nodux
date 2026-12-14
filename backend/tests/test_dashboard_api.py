"""POST /api/v1/datasets/dashboard (M14a)."""

import io
import json

from fastapi.testclient import TestClient
from openpyxl import Workbook

from tests.pack_helpers import SURVEY, SURVEY_XLSX
from tests.test_datasets_api import assert_error

URL = "/api/v1/datasets/dashboard"
XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


def post(client: TestClient, content: bytes, name: str, mime: str = "text/csv", **data: str):
    return client.post(URL, files={"file": (name, content, mime)}, data=data or None)


def _accented_xlsx() -> bytes:
    wb = Workbook()
    wb.active.title = "Notes"
    wb.active.append(["topic"])
    wb.active.append(["ignore me"])
    ws = wb.create_sheet("Ventas")
    ws.append(["país", "monto"])
    for i in range(40):
        ws.append([["México", "Perú", "Bogotá"][i % 3], 10 + i * 1.25])
    buffer = io.BytesIO()
    wb.save(buffer)
    return buffer.getvalue()


def test_dashboard_survey_csv(client: TestClient) -> None:
    response = post(client, SURVEY.read_bytes(), SURVEY.name)
    assert response.status_code == 200, response.text
    assert response.headers["x-content-type-options"] == "nosniff"
    body = response.json()
    assert body["facts"]["rows"] == 600 and body["facts"]["filename"] == SURVEY.name
    assert body["cube"]["cells"] and body["layout"] and body["headline"] == body["layout"][0]
    assert all(isinstance(s, str) for cell in body["cube"]["cells"] for s in cell["s"])


def test_dashboard_xlsx_sheet_and_overrides(client: TestClient) -> None:
    raw = SURVEY_XLSX.read_bytes()
    plain = post(client, raw, SURVEY_XLSX.name, XLSX_MIME, sheet="Responses").json()
    assert "country" in [d["column"] for d in plain["cube"]["dimensions"]]
    body = post(
        client, raw, SURVEY_XLSX.name, XLSX_MIME, sheet="Responses", overrides=json.dumps({"country": "text"})
    ).json()
    assert body["facts"]["sheet"] == "Responses" and body["facts"]["rows"] == 600
    assert "country" not in [d["column"] for d in body["cube"]["dimensions"]]
    assert body["facts"]["fingerprint"] == plain["facts"]["fingerprint"]

    accented = post(client, _accented_xlsx(), "ventas.xlsx", XLSX_MIME, sheet="Ventas")
    assert accented.status_code == 200, accented.text
    dim = accented.json()["cube"]["dimensions"][0]
    assert dim["column"] == "país" and set(dim["values"]) == {"México", "Perú", "Bogotá"}


def test_dashboard_rejects_txt(client: TestClient) -> None:
    assert_error(post(client, b"a,b\n1,2\n", "data.txt", "text/plain"), 415, "unsupported_file_type")


def test_dashboard_bad_overrides(client: TestClient) -> None:
    response = post(client, SURVEY.read_bytes(), SURVEY.name, overrides="{not json")
    assert_error(response, 422, "invalid_overrides")


def test_health_reports_090(client: TestClient) -> None:
    assert client.get("/api/v1/health").json()["version"] == "0.10.0"
