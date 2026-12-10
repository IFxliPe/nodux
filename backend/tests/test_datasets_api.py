import json
from pathlib import Path

from fastapi.testclient import TestClient

from app.core.config import Settings
from app.main import create_app
from tests.conftest import ALLOWED_ORIGIN

URL = "/api/v1/datasets/validate"
SAMPLE = (
    Path(__file__).resolve().parents[2]
    / "frontend" / "public" / "samples" / "nodux-retail-sample-synthetic.csv"
)
VALID = b"order_id,order_date,category,quantity,unit_price,unit_cost\nA-1,2025-01-02,Home,1,2.50,1.00\n"


def upload(client: TestClient, content: bytes, name: str = "data.csv", mime: str = "text/csv", **data: str):
    return client.post(URL, files={"file": (name, content, mime)}, data=data or None)


def assert_error(response, status: int, code: str) -> None:
    assert response.status_code == status
    body = response.json()
    assert body["error"]["code"] == code
    assert body["error"]["message"]
    assert "Traceback" not in response.text


def test_synthetic_sample_file_is_valid(client: TestClient) -> None:
    response = upload(client, SAMPLE.read_bytes(), SAMPLE.name)

    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "valid"
    assert body["quality"]["invalid_rows"] == 0
    assert body["quality"]["total_rows"] == body["quality"]["valid_rows"] > 0
    assert len(body["preview"]) == 20


def test_valid_upload_returns_report(client: TestClient) -> None:
    response = upload(client, VALID)

    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "valid"
    assert body["file"] == {"name": "data.csv", "size_bytes": len(VALID), "encoding": "utf-8", "delimiter": ","}


def test_excel_content_type_is_accepted(client: TestClient) -> None:
    assert upload(client, VALID, mime="application/vnd.ms-excel").status_code == 200


def test_manual_mapping_field(client: TestClient) -> None:
    content = b"ref,when,group,n,amount,spend\nA-1,2025-01-02,Home,1,2.50,1.00\n"
    mapping = {"order_id": "ref", "order_date": "when", "category": "group",
               "quantity": "n", "unit_price": "amount", "unit_cost": "spend"}

    assert upload(client, content).json()["status"] == "needs_mapping"
    body = upload(client, content, mapping=json.dumps(mapping)).json()
    assert body["status"] == "valid"
    assert body["mapping_source"] == "manual"


def test_rows_with_errors_are_reported_not_rejected(client: TestClient) -> None:
    content = VALID + b"A-2,not-a-date,Home,1,2.50,1.00\n"
    body = upload(client, content).json()

    assert body["status"] == "has_errors"
    assert body["quality"]["total_rows"] == 2
    assert body["quality"]["invalid_rows"] == 1
    assert body["issues"][0]["code"] == "invalid_date"


def test_empty_file_is_rejected(client: TestClient) -> None:
    assert_error(upload(client, b""), 422, "empty_file")


def test_malformed_file_is_rejected(client: TestClient) -> None:
    assert_error(upload(client, b'a,b\n"open,1\n'), 422, "malformed_csv")


def test_unsupported_extension_is_rejected(client: TestClient) -> None:
    assert_error(upload(client, VALID, name="data.xlsx"), 415, "unsupported_file_type")


def test_unsupported_part_type_is_rejected(client: TestClient) -> None:
    assert_error(upload(client, VALID, mime="image/png"), 415, "unsupported_file_type")


def test_binary_file_is_rejected(client: TestClient) -> None:
    assert_error(upload(client, b"\x89PNG\r\n\x1a\n\x00\x00"), 415, "binary_file")


def test_missing_file_is_rejected(client: TestClient) -> None:
    response = client.post(URL, data={"mapping": "{}"}, files={"other": ("x.txt", b"x")})
    assert_error(response, 422, "missing_file")


def test_non_multipart_body_is_rejected(client: TestClient) -> None:
    response = client.post(URL, content=VALID, headers={"Content-Type": "text/csv"})
    assert_error(response, 415, "unsupported_media_type")


def test_invalid_mapping_json_is_rejected(client: TestClient) -> None:
    assert_error(upload(client, VALID, mapping="{not json"), 422, "invalid_mapping")
    assert_error(upload(client, VALID, mapping='["list"]'), 422, "invalid_mapping")


def test_oversized_file_is_rejected() -> None:
    settings = Settings(_env_file=None, environment="test", cors_origins=[ALLOWED_ORIGIN], upload_max_bytes=100)
    client = TestClient(create_app(settings))

    assert_error(upload(client, VALID + b"A-2,2025-01-02,Home,1,2.50,1.00\n" * 3), 413, "file_too_large")
    # A declared Content-Length far above the limit is rejected before the body is read.
    big = b"x" * (200 * 1024)
    assert_error(upload(client, big), 413, "file_too_large")


def test_upload_allows_configured_origin(client: TestClient) -> None:
    response = client.post(
        URL, files={"file": ("data.csv", VALID, "text/csv")}, headers={"Origin": ALLOWED_ORIGIN}
    )

    assert response.status_code == 200
    assert response.headers.get("access-control-allow-origin") == ALLOWED_ORIGIN
