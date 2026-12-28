"""Files of the kind visitors bring: public column names, made-up rows (M22)."""

import json
import random

import pytest
from fastapi.testclient import TestClient

from app.services.dashboard_pack import build_pack
from app.services.profiling import build_profile
from app.services.tabular import load_table
from tests.pack_helpers import LIMITS

ROWS = 180
rng = random.Random(22)
COUNTRIES = [f"Country {i}" for i in range(142)]


def _csv(header: str, line) -> bytes:
    return "\n".join([header, *(line(i) for i in range(ROWS))]).encode("utf-8")


FORMS_FR = _csv("Horodateur,Votre âge,Ville", lambda i: (
    f"{i % 28 + 1:02}/{i % 5 + 1:02}/2025 09:{i % 60:02}:22,{20 + i % 40},{['Lyon', 'Paris'][i % 2]}"))
FORMS_EN = _csv("Timestamp,Age,City", lambda i: (
    f"{i % 5 + 1}/{i % 28 + 1}/2025 9:{i % 60:02}:22,{20 + i % 40},{['Lyon', 'Paris'][i % 2]}"))
RETAIL = _csv("InvoiceNo,StockCode,Quantity,InvoiceDate,UnitPrice,CustomerID,Country", lambda i: (
    f"{536365 + i // 3},{85000 + i % 9},{i % 12 + 1},{i % 12 + 1}/{i % 28 + 1}/2010 8:{i % 60:02},"
    f"{i % 7}.55,{17850 + i % 10}.0,{['UK', 'France'][i % 2]}"))
TITANIC = _csv("PassengerId,Survived,Pclass,Sex,Age,Fare", lambda i: (
    f"{i + 1},{i % 2},{i % 3 + 1},{['male', 'female'][i % 2]},{i % 70},{i % 50}.25"))
SUPERSTORE = _csv("Row ID,Order ID,Order Date,Segment,Postal Code,Sales,Profit", lambda i: (
    f"{i + 1},CA-2016-{152156 + i // 2},{i % 12 + 1}/{i % 28 + 1}/2016,{['Consumer', 'Corporate'][i % 2]},"
    f"{['42420', '90036', '07030'][i % 3]},{rng.uniform(1, 900):.2f},{rng.uniform(-90, 90):.4f}"))
FLIGHTS = _csv("year,month,passengers", lambda i: (
    f"{1949 + i // 12},{['January', 'February', 'March', 'April', 'May', 'June'][i % 6]},{112 + i * 3}"))
SHOPIFY = _csv("Name,Created at,Total", lambda i: (
    f"#{1000 + i},2025-0{i % 4 + 1}-{i % 28 + 1:02} 09:41:22 +0100,{rng.uniform(1, 900):.2f}"))
NETFLIX = _csv("show_id,type,date_added,release_year,score", lambda i: (
    f"s{i},{['Movie', 'TV Show'][i % 2]},\"September {i % 28 + 1}, {2018 + i % 4}\",{1990 + i % 30},{i % 10}.5"))
GAPMINDER = "\n".join(["country,year,pop,continent,lifeExp", *(
    f"{country},{year},{1000 * (i + 1) + year},{['Asia', 'Europe', 'Africa'][i % 3]},{40 + i / 5 + (year - 1952) / 10:.2f}"
    for i, country in enumerate(COUNTRIES) for year in range(1952, 2008, 5))]).encode()


def _pack(raw: bytes):
    return build_pack(load_table(raw, "f.csv", LIMITS), "f.csv", raw, None, None)


def _readings(raw: bytes) -> dict[str, list[str]]:
    profile = build_profile(load_table(raw, "f.csv", LIMITS), "f.csv", None)
    return {column.name: column.reading for column in profile.columns if column.reading}


def _measures(pack) -> list[str]:
    return [option.column for option in pack.measure_options]


@pytest.mark.parametrize(
    ("raw", "column"),
    [(FORMS_FR, "Horodateur"), (FORMS_EN, "Timestamp"), (RETAIL, "InvoiceDate"), (SUPERSTORE, "Order Date"),
     (GAPMINDER, "year"), (FLIGHTS, "year"), (SHOPIFY, "Created at"), (NETFLIX, "date_added")],
    ids=["forms-fr", "forms-en", "retail", "superstore", "gapminder", "flights", "shopify", "netflix"],
)
def test_time_column_and_a_trend(raw: bytes, column: str) -> None:
    pack = _pack(raw)
    assert pack.facts.time_column == column
    assert any(block.startswith("trend:") for block in pack.layout)


@pytest.mark.parametrize(
    ("raw", "measures"),
    [
        (RETAIL, ["Quantity", "UnitPrice"]),
        (SUPERSTORE, ["Sales", "Profit"]),
        (TITANIC, ["Pclass", "Age", "Fare"]),
        (GAPMINDER, ["pop", "lifeExp"]),
        (FLIGHTS, ["passengers"]),
        (NETFLIX, ["score"]),
        (SHOPIFY, ["Total"]),
    ],
    ids=["retail", "superstore", "titanic", "gapminder", "flights", "netflix", "shopify"],
)
def test_only_amounts_are_measured(raw: bytes, measures: list[str]) -> None:
    pack = _pack(raw)
    assert sorted(_measures(pack)) == sorted(measures)
    assert {kpi.measure for kpi in pack.kpis} <= {None, *measures}
    assert {c.measure for c in pack.candidates} <= {None, *measures}


@pytest.mark.parametrize(
    ("raw", "readings"),
    [
        (FORMS_FR, {}),
        (TITANIC, {}),
        (RETAIL, {"StockCode": ["code"], "InvoiceNo": ["code"], "CustomerID": ["code"]}),
        (SUPERSTORE, {"Postal Code": ["code"]}),
        (GAPMINDER, {"year": ["year"]}),
        (SHOPIFY, {"Created at": ["zone_dropped"]}),
        (NETFLIX, {"release_year": ["year"]}),
    ],
    ids=["forms", "titanic", "retail", "superstore", "gapminder", "shopify", "netflix"],
)
def test_every_new_rule_leaves_a_note(raw: bytes, readings: dict) -> None:
    assert _readings(raw) == readings


def test_a_month_and_a_no_answer_note() -> None:
    raw = _csv("month,score", lambda i: f"2024-{i % 12 + 1:02},{'n.c.' if i % 10 == 0 else f'{i % 9}.5'}")
    assert _readings(raw) == {"month": ["month"], "score": ["no_answer_words"]}
    profile = build_profile(load_table(raw, "f.csv", LIMITS), "f.csv", None)
    assert profile.columns[1].missing == ROWS // 10


def test_a_year_can_have_two_notes() -> None:
    raw = _csv("year,x", lambda i: f"{'NSP' if i % 10 == 0 else 2000 + i % 9},{i % 9}.5")
    assert _readings(raw)["year"] == ["year", "no_answer_words"]


def test_a_country_can_be_chosen_but_is_not_picked() -> None:
    pack = _pack(GAPMINDER)
    assert [o.column for o in pack.key_options] == ["continent", "country"]
    assert [d.column for d in pack.cube.dimensions if d.kind != "time"] == ["continent"]
    raw = GAPMINDER
    chosen = build_pack(load_table(raw, "f.csv", LIMITS), "f.csv", raw, None, None, keys=["country"])
    country = next(d for d in chosen.cube.dimensions if d.column == "country")
    assert country.has_other and country.other_distinct == 142 - len(country.values)


def test_profile_endpoint_sends_the_notes_and_a_chosen_type_drops_them(client: TestClient) -> None:
    def columns(**data):
        files = {"file": ("orders.csv", RETAIL, "text/csv")}
        body = client.post("/api/v1/datasets/profile", files=files, data=data or None).json()
        return {c["name"]: c for c in body["columns"]}

    assert columns()["CustomerID"]["reading"] == ["code"]
    forced = columns(overrides=json.dumps({"CustomerID": "integer"}))["CustomerID"]
    assert (forced["kind"], forced["reading"]) == ("integer", [])
