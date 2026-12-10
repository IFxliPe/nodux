import csv
import io
import json
from datetime import UTC, datetime
from pathlib import Path

from fastapi.testclient import TestClient

from app.core.config import Settings
from app.main import create_app
from app.services.explore_report import build_explore_csv, explore_report_filename, format_float
from tests.conftest import ALLOWED_ORIGIN

URL = "/api/v1/datasets/explore/export"
SAMPLES = Path(__file__).resolve().parents[2] / "frontend" / "public" / "samples"
SURVEY_CSV = SAMPLES / "nodux-survey-sample-synthetic.csv"
SURVEY_XLSX = SAMPLES / "nodux-survey-sample-synthetic.xlsx"
XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


def post(client: TestClient, content: bytes, name: str = "data.csv", url: str = URL,
         content_type: str = "text/csv", **data: str):
    return client.post(url, files={"file": (name, content, content_type)}, data=data or None)


def rows_of(text: str) -> list[list[str]]:
    return list(csv.reader(io.StringIO(text.lstrip("﻿"))))


def test_export_en_headers(client: TestClient) -> None:
    response = post(client, SURVEY_CSV.read_bytes(), SURVEY_CSV.name, locale="en")
    assert response.status_code == 200, response.text
    text = response.content.decode("utf-8-sig")
    assert "Nodux Studio explorer report" in text
    assert ["column", "kind", "role", "missing_pct", "distinct", "warnings"] in rows_of(text)


def test_export_es_headers(client: TestClient) -> None:
    response = post(client, SURVEY_CSV.read_bytes(), SURVEY_CSV.name, locale="es")
    assert response.status_code == 200, response.text
    text = response.content.decode("utf-8-sig")
    assert "Informe del explorador Nodux Studio" in text
    assert ["columna", "tipo", "rol", "faltantes_pct", "distintos", "avisos"] in rows_of(text)


def test_export_fr_headers(client: TestClient) -> None:
    response = post(client, SURVEY_CSV.read_bytes(), SURVEY_CSV.name, locale="fr")
    assert response.status_code == 200, response.text
    text = response.content.decode("utf-8-sig")
    assert "Rapport de l'explorateur Nodux Studio" in text


def test_export_default_locale_en(client: TestClient) -> None:
    response = post(client, SURVEY_CSV.read_bytes(), SURVEY_CSV.name)
    assert response.status_code == 200, response.text
    assert "Nodux Studio explorer report" in response.content.decode("utf-8-sig")


def test_export_bom_and_disposition(client: TestClient) -> None:
    response = post(client, SURVEY_CSV.read_bytes(), SURVEY_CSV.name)
    assert response.content.decode("utf-8").startswith("﻿")
    assert response.headers["content-type"].startswith("text/csv")
    assert response.headers["cache-control"] == "no-store"
    assert response.headers["content-disposition"] == (
        'attachment; filename="nodux-survey-sample-synthetic-explore.csv"'
    )


def test_export_applies_filters(client: TestClient) -> None:
    filters = json.dumps([{"column": "country", "op": "eq", "value": "Germany"}])
    explore = post(client, SURVEY_CSV.read_bytes(), SURVEY_CSV.name,
                   url="/api/v1/datasets/explore", filters=filters).json()
    response = post(client, SURVEY_CSV.read_bytes(), SURVEY_CSV.name, filters=filters)
    rows = rows_of(response.content.decode("utf-8-sig"))
    assert ["Rows", str(explore["overview"]["rows"])] in rows
    assert ["Filters", "country eq Germany"] in rows
    assert explore["overview"]["rows"] < 600


def test_export_escapes_user_text(client: TestClient) -> None:
    content = b'=HYPERLINK("x"),city\n' + b"".join(
        f"{i},{city}\n".encode() for i, city in enumerate(["+cmd", "Paris", "Lyon"] * 10)
    )
    filters = json.dumps([{"column": "city", "op": "ne", "value": "+cmd"}])
    response = post(client, content, filters=filters)
    assert response.status_code == 200, response.text
    rows = rows_of(response.content.decode("utf-8-sig"))
    cells = [cell for row in rows for cell in row]
    assert "'=HYPERLINK(\"x\")" in cells
    assert "=HYPERLINK(\"x\")" not in cells
    assert ["Filters", "city ne +cmd"] in rows
    # a filter value at the start of a cell is escaped too
    filters = json.dumps([{"column": "=HYPERLINK(\"x\")", "op": "gte", "value": 0}])
    rows = rows_of(post(client, content, filters=filters).content.decode("utf-8-sig"))
    assert ["Filters", "'=HYPERLINK(\"x\") gte 0"] in rows
    cells = [cell for row in rows for cell in row]
    assert "'+cmd" in cells
    assert "+cmd" not in cells


def test_export_unknown_locale_422(client: TestClient) -> None:
    response = post(client, SURVEY_CSV.read_bytes(), SURVEY_CSV.name, locale="de")
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "invalid_locale"


def test_export_xlsx_sheet(client: TestClient) -> None:
    response = post(client, SURVEY_XLSX.read_bytes(), SURVEY_XLSX.name, content_type=XLSX_TYPE)
    assert response.status_code == 200, response.text
    rows = rows_of(response.content.decode("utf-8-sig"))
    sheet_row = next(row for row in rows if row and row[0] == "Sheet")
    assert sheet_row[1] != ""
    assert response.headers["content-disposition"].endswith('-explore.csv"')


def test_export_declared_oversized_body() -> None:
    settings = Settings(
        _env_file=None, environment="test", cors_origins=[ALLOWED_ORIGIN],
        rate_limit_per_minute=0, upload_max_bytes=100,
    )
    client = TestClient(create_app(settings))
    response = post(client, b"a,b\n" + b"1,2\n" * 10_000)
    assert response.status_code == 413


def test_format_float() -> None:
    assert format_float(None) == ""
    assert format_float(3.0) == "3"
    assert format_float(3.76712345) == "3.7671"
    assert format_float(-0.5) == "-0.5"
    assert format_float(1234567.0) == "1234567"


def test_explore_report_filename() -> None:
    assert explore_report_filename("my survey (1).xlsx") == "my-survey-1-explore.csv"
    assert explore_report_filename("###.csv") == "dataset-explore.csv"


def test_build_explore_csv_sections(client: TestClient) -> None:
    from app.schemas.explore import ExploreResponse

    body = post(client, SURVEY_CSV.read_bytes(), SURVEY_CSV.name, url="/api/v1/datasets/explore").json()
    result = ExploreResponse.model_validate(body)
    text = build_explore_csv(result, SURVEY_CSV.name, "en", datetime(2026, 12, 10, 8, 0, tzinfo=UTC))
    rows = rows_of(text.decode("utf-8-sig"))
    assert ["Generated at (UTC)", "2026-12-10T08:00:00Z"] in rows
    assert ["column", "min", "mean", "median", "max"] in rows
    assert ["column", "value", "count"] in rows
    assert ["code", "params"] in rows
    # top values: at most 5 per dimension
    country_rows = [row for row in rows if len(row) == 3 and row[0] == "country"]
    assert 0 < len(country_rows) <= 5
