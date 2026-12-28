"""POST /api/v1/datasets/dashboard (M14a)."""

import io
import json

import pytest
from fastapi.testclient import TestClient
from openpyxl import Workbook

from tests.pack_helpers import SURVEY, SURVEY_XLSX
from tests.test_datasets_api import assert_error
from tests.test_table_cache_api import BASE, FakeClock, make_client, multipart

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


def test_dashboard_rejects_json(client: TestClient) -> None:
    assert_error(post(client, b"a,b\n1,2\n", "data.json", "text/plain"), 415, "unsupported_file_type")


def test_dashboard_bad_overrides(client: TestClient) -> None:
    response = post(client, SURVEY.read_bytes(), SURVEY.name, overrides="{not json")
    assert_error(response, 422, "invalid_overrides")


def test_health_version(client: TestClient) -> None:
    assert client.get("/api/v1/health").json()["version"] == "0.16.0"


# --- M18: the visitor's key columns -----------------------------------------


def _form(client: TestClient, endpoint: str = "dashboard", **fields: str):
    return client.post(f"{BASE}/{endpoint}", files=multipart(**fields))


def _dims(body: dict) -> list[str]:
    return [d["column"] for d in body["cube"]["dimensions"]]


def _without_token(body: dict) -> dict:
    return {k: v for k, v in body.items() if k not in ("table_token", "table_expires_in")}


def test_dashboard_keys_field(client: TestClient) -> None:
    response = post(client, SURVEY.read_bytes(), SURVEY.name, keys='["country", "channel"]')
    assert response.status_code == 200, response.text
    body = response.json()
    assert _dims(body) == ["submitted_at", "country", "channel"]
    assert body["keys_source"] == "user"
    assert [o["column"] for o in body["key_options"] if o["in_use"]] == ["country", "channel"]


@pytest.mark.parametrize("keys", ["", "[]"])
def test_dashboard_empty_keys_is_automatic(client: TestClient, keys: str) -> None:
    body = post(client, SURVEY.read_bytes(), SURVEY.name, keys=keys).json()
    assert body["keys_source"] == "auto"
    assert _dims(body) == ["submitted_at", "subscribed", "gender", "country"]


def test_dashboard_keys_with_token() -> None:
    client = make_client(FakeClock())[0]
    token = _form(client, "profile", sample="messy").json()["table_token"]
    option = _form(client, table_token=token).json()["key_options"][-1]["column"]
    body = _form(client, table_token=token, keys=json.dumps([option])).json()
    assert body["keys_source"] == "user" and body["table_token"] == token
    assert [d["column"] for d in body["cube"]["dimensions"] if d["kind"] != "time"] == [option]
    # A refused choice does not cost the visitor the parsed table.
    assert_error(_form(client, table_token=token, keys='["nope"]'), 422, "invalid_keys")
    assert _form(client, table_token=token).status_code == 200


def test_sample_with_keys_not_memoised() -> None:
    default = _without_token(_form(make_client(FakeClock())[0], sample="survey").json())
    client = make_client(FakeClock())[0]
    for _ in range(2):
        body = _form(client, sample="survey", keys='["channel"]').json()
        assert body["keys_source"] == "user" and _dims(body) == ["submitted_at", "channel"]
    assert _without_token(_form(client, sample="survey").json()) == default
    # Nor does a filled memo answer a request with keys.
    assert _dims(_form(client, sample="survey", keys='["channel"]').json()) == ["submitted_at", "channel"]


def test_dashboard_keys_on_joined_table() -> None:
    client = make_client(FakeClock())[0]
    joined = _form(
        client, "join", main_sample="survey", lookup_sample="countries", main_key="country", lookup_key="country"
    ).json()
    response = _form(client, table_token=joined["table_token"], keys='["region", "gender"]')
    assert response.status_code == 200, response.text
    body = response.json()
    assert _dims(body) == ["submitted_at", "region", "gender"]
    region = body["cube"]["dimensions"][1]
    assert sorted(region["values"]) == ["Europe", "Latin America"]


@pytest.mark.parametrize("keys", ["{}", "[1]", "x", '"country"', "null"])
def test_dashboard_bad_keys_shape(client: TestClient, keys: str) -> None:
    response = post(client, SURVEY.read_bytes(), SURVEY.name, keys=keys)
    assert_error(response, 422, "invalid_keys")
    assert response.json()["error"]["details"][0]["field"] == "keys"


def test_dashboard_unknown_key_named(client: TestClient) -> None:
    response = post(client, SURVEY.read_bytes(), SURVEY.name, keys='["nope"]')
    assert_error(response, 422, "invalid_keys")
    assert response.json()["error"]["details"] == [{"field": "column", "message": "nope"}]


# --- M21: the visitor's measures --------------------------------------------


def _measures(body: dict) -> list[str]:
    return [m["column"] for m in body["cube"]["measures"]]


def test_measures_field(client: TestClient) -> None:
    raw = SURVEY.read_bytes()
    auto = post(client, raw, SURVEY.name).json()
    response = post(client, raw, SURVEY.name, measures='["age"]')
    assert response.status_code == 200, response.text
    body = response.json()
    assert _measures(body) == ["age"] and body["measures_source"] == "user"
    assert [o["column"] for o in body["measure_options"] if o["in_use"]] == ["age"]
    assert body["facts"] == auto["facts"] and _dims(body) == _dims(auto)
    assert auto["measures_source"] == "auto" and len(_measures(auto)) == 4


@pytest.mark.parametrize("measures", ["", "[]"])
def test_empty_measures_is_automatic(client: TestClient, measures: str) -> None:
    body = post(client, SURVEY.read_bytes(), SURVEY.name, measures=measures).json()
    assert body["measures_source"] == "auto" and len(_measures(body)) == 4


def test_measures_with_token_and_keys() -> None:
    client = make_client(FakeClock())[0]
    token = _form(client, "profile", sample="survey").json()["table_token"]
    body = _form(client, table_token=token, keys='["country"]', measures='["age"]').json()
    assert _dims(body) == ["submitted_at", "country"] and _measures(body) == ["age"]
    assert (body["keys_source"], body["measures_source"]) == ("user", "user")
    # A refused choice does not cost the visitor the parsed table.
    assert_error(_form(client, table_token=token, measures='["ghost"]'), 422, "invalid_measures")
    assert _form(client, table_token=token).status_code == 200


def test_calculated_measure_can_be_chosen(client: TestClient) -> None:
    calculated = json.dumps([{"type": "formula", "name": "yearly", "formula": "monthly_spend * 12"}])
    body = post(client, SURVEY.read_bytes(), SURVEY.name, calculated=calculated, measures='["age", "yearly"]').json()
    assert _measures(body) == ["age", "yearly"]


@pytest.mark.parametrize(
    "measures, field",
    [('"age"', "measures"), ("[1]", "measures"), ('{"a": 1}', "measures"), ("[", "measures"), ('["ghost"]', "column")],
)
def test_bad_measures(client: TestClient, measures: str, field: str) -> None:
    response = post(client, SURVEY.read_bytes(), SURVEY.name, measures=measures)
    assert_error(response, 422, "invalid_measures")
    assert response.json()["error"]["details"][0]["field"] == field


def test_sample_memo_is_not_served_for_a_choice() -> None:
    client = make_client(FakeClock())[0]
    first = _without_token(_form(client, sample="survey").json())
    chosen = _without_token(_form(client, sample="survey", measures='["age"]').json())
    again = _without_token(_form(client, sample="survey").json())
    assert _measures(chosen) == ["age"] and again == first
    # Nor is a choice kept as the sample's answer.
    fresh = make_client(FakeClock())[0]
    assert _measures(_form(fresh, sample="survey", measures='["age"]').json()) == ["age"]
    assert _without_token(_form(fresh, sample="survey").json()) == first
