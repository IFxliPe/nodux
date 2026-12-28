"""The landing's figures are real engine output on the synthetic samples (M16)."""

import json
from decimal import ROUND_HALF_UP, Decimal

import pytest
from fastapi.testclient import TestClient

from scripts.make_landing_facts import FACTS, LOCALES, build_facts, landing_client


@pytest.fixture(scope="module")
def facts() -> dict:
    return build_facts()


def test_landing_facts_match_engine(facts: dict) -> None:
    if not FACTS.parent.is_dir():
        pytest.skip("frontend folder absent (backend-only deploy)")
    stored = json.loads(FACTS.read_text("utf-8"))
    assert stored == facts, "landing facts are stale: run backend/scripts/make_landing_facts.py"


def test_landing_questions_answered(facts: dict) -> None:
    client: TestClient = landing_client()
    assert sorted(facts["ask"]) == sorted(LOCALES)
    for locale, entry in facts["ask"].items():
        assert len(entry["chips"]) == 3
        for text in [entry["question"], *entry["chips"]]:
            answer = client.post(
                "/api/v1/datasets/query", files={"_": (None, "")}, data={"sample": "survey", "text": text},
            ).json()
            assert answer["status"] == "answered", (locale, text)


def test_preview_values(facts: dict) -> None:
    preview = facts["preview"]
    assert len(preview["months"]) == len(preview["revenue"]) == 6
    assert preview["months"][0] == "2025-07"
    total, previous = Decimal(preview["total"]), Decimal(preview["previous_total"])
    assert total == sum(map(Decimal, preview["revenue"]))
    change = ((total / previous - 1) * 100).quantize(Decimal("0.1"), ROUND_HALF_UP)
    assert preview["change_pct"] == str(change)
    assert preview["total_thousands"] == str((total / 1000).quantize(Decimal("0.1"), ROUND_HALF_UP))


def test_every_language_asks_the_same_in_its_own_words(facts: dict) -> None:
    figures = [{k: v for k, v in entry.items() if k not in ("question", "chips")} for entry in facts["ask"].values()]
    assert figures[0] == figures[1] == figures[2]
    english_names = ("country", "gender", "channel", "age", "monthly", "spend")
    for locale in ("es", "fr"):
        entry = facts["ask"][locale]
        words = " ".join([entry["question"], *entry["chips"]]).lower().split()
        assert not set(words) & set(english_names), locale
