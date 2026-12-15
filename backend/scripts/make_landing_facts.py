"""Write the landing page's figures from the real engine (M16).

Runs the API in-process on the public synthetic samples and writes
frontend/src/components/landing/landing-facts.json. The landing imports that file
statically, so it shows real engine output without calling the API.
tests/test_landing_facts.py fails when the file drifts from the engine.

Usage (from backend/): .venv\\Scripts\\python.exe scripts\\make_landing_facts.py
"""

import json
import sys
from decimal import ROUND_HALF_UP, Decimal
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]
if str(BACKEND) not in sys.path:  # run as a script
    sys.path.insert(0, str(BACKEND))

from fastapi.testclient import TestClient  # noqa: E402

from app.core.config import Settings  # noqa: E402
from app.main import create_app  # noqa: E402
from app.services.ask_query import DEFAULT_GROUP_LIMIT  # noqa: E402
from app.services.samples import SAMPLE_FILES, SAMPLES_DIR  # noqa: E402

FACTS = BACKEND.parent / "frontend" / "src" / "components" / "landing" / "landing-facts.json"
LOCALES = ("en", "es", "fr")
BASE = "/api/v1/datasets"

# The main question and three chips per locale, all answered on the survey
# sample. Column names are not translated (docs/ASK.md).
QUESTIONS = {
    "en": (
        "average satisfaction by country",
        ["how many respondents in Colombia", "top 5 countries by average nps", "average age by gender"],
    ),
    "es": (
        "promedio de satisfacción por country",
        ["cuántas respuestas por channel en Colombia", "media de nps por gender", "promedio de age por country"],
    ),
    "fr": (
        "moyenne de satisfaction par country",
        ["moyenne de nps par country", "les 3 meilleurs country par somme de monthly spend", "moyenne de age par gender"],
    ),
}


def landing_client() -> TestClient:
    return TestClient(create_app(Settings(rate_limit_per_minute=0, environment="test")))


def _two_places(value: float) -> str:
    return str(Decimal(repr(value)).quantize(Decimal("0.01"), ROUND_HALF_UP))


def _ask(client: TestClient, question: str, chips: list[str]) -> dict:
    answer = client.post(f"{BASE}/query", files={"_": (None, "")}, data={"sample": "survey", "text": question}).json()
    if answer["status"] != "answered":
        raise RuntimeError(f"the parser no longer answers {question!r}")
    rows = answer["result"]["rows"]
    if len(rows) >= (answer["query"]["limit"] or DEFAULT_GROUP_LIMIT):
        raise RuntimeError(f"{question!r}: the answer is cut at the query limit; the group count would be wrong")
    return {
        "question": question,
        "chips": chips,
        "group": str(rows[0][0]),
        "value": _two_places(rows[0][1]),
        "groups": len(rows),
        "rows": answer["result"]["rows_used"],
        "bars": [_two_places(row[1]) for row in rows[:5]],
    }


def _preview(client: TestClient) -> dict:
    name = SAMPLE_FILES["sales"]
    raw = (SAMPLES_DIR / name).read_bytes()
    months = client.post(f"{BASE}/analyze", files={"file": (name, raw, "text/csv")}).json()["by_month"]
    if len(months) < 12:
        raise RuntimeError("the retail sample needs 12 months for the 6-against-6 preview")
    last, before = months[-6:], months[-12:-6]
    total = sum(Decimal(m["revenue"]) for m in last)
    previous = sum(Decimal(m["revenue"]) for m in before)
    change = ((total / previous - 1) * 100).quantize(Decimal("0.1"), ROUND_HALF_UP)
    return {
        "months": [m["key"] for m in last],
        "revenue": [m["revenue"] for m in last],
        "total": str(total),
        "total_thousands": str((total / 1000).quantize(Decimal("0.1"), ROUND_HALF_UP)),
        "previous_total": str(previous),
        "change_pct": str(change),
    }


def build_facts() -> dict:
    client = landing_client()
    return {
        "ask": {locale: _ask(client, *QUESTIONS[locale]) for locale in LOCALES},
        "preview": _preview(client),
    }


if __name__ == "__main__":
    FACTS.write_text(json.dumps(build_facts(), indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(FACTS)
