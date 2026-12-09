import pandas as pd
import pytest

from app.schemas.ask import AskQuery
from app.services.ask_parser import CONFIDENCE_MIN, AskColumn, ask_columns, parse_question
from app.services.typing_rules import type_table

COLUMNS = [
    AskColumn("country", "category", ("Colombia", "Germany", "Canada")),
    AskColumn("channel", "category", ("app", "web")),
    AskColumn("gender", "category", ("female", "male")),
    AskColumn("satisfaction", "integer"),
    AskColumn("nps", "integer"),
    AskColumn("monthly_spend", "number"),
    AskColumn("submitted_at", "date"),
    AskColumn("comment", "text"),
]


def _mean(column: str, **extra) -> dict:
    return {"measure": {"agg": "mean", "column": column}, **extra}


def _sum(column: str, **extra) -> dict:
    return {"measure": {"agg": "sum", "column": column}, **extra}


def _count(**extra) -> dict:
    return {"measure": {"agg": "count"}, **extra}


COLOMBIA = {"column": "country", "op": "eq", "value": "Colombia"}
MONTHLY = {"group_by": ["submitted_at"], "time_grain": "month"}

PHRASES = [
    ("average satisfaction by country", _mean("satisfaction", group_by=["country"]), "en"),
    ("total monthly spend by channel", _sum("monthly_spend", group_by=["channel"]), "en"),
    ("how many respondents in Colombia", _count(filters=[COLOMBIA]), "en"),
    ("top 5 countries by average nps", _mean("nps", group_by=["country"], sort="desc", limit=5), "en"),
    ("sum of monthly spend per month", _sum("monthly_spend", **MONTHLY), "en"),
    (
        "average nps where satisfaction greater than 3",
        _mean("nps", filters=[{"column": "satisfaction", "op": "gt", "value": 3}]),
        "en",
    ),
    (
        "count by channel between 2026-01-01 and 2026-03-31",
        _count(
            group_by=["channel"],
            filters=[{"column": "submitted_at", "op": "between", "value": ["2026-01-01", "2026-03-31"]}],
        ),
        "en",
    ),
    ("promedio de satisfacción por country", _mean("satisfaction", group_by=["country"]), "es"),
    ("cuántas respuestas por channel en Colombia", _count(group_by=["channel"], filters=[COLOMBIA]), "es"),
    ("suma de monthly spend por mes", _sum("monthly_spend", **MONTHLY), "es"),
    ("moyenne de nps par country", _mean("nps", group_by=["country"]), "fr"),
    ("combien de réponses par channel", _count(group_by=["channel"]), "fr"),
    (
        "les 3 meilleurs country par somme de monthly spend",
        _sum("monthly_spend", group_by=["country"], sort="desc", limit=3),
        "fr",
    ),
    ("nps moyen par gender", _mean("nps", group_by=["gender"]), "fr"),
]


@pytest.mark.parametrize(("text", "expected", "language"), PHRASES, ids=[p[0] for p in PHRASES])
def test_phrases(text, expected, language):
    parsed = parse_question(text, COLUMNS)
    assert parsed.query == AskQuery.model_validate(expected), (parsed.draft, parsed.unknown)
    assert parsed.language == language
    assert parsed.confidence >= CONFIDENCE_MIN


def test_unknown_group_column_needs_builder():
    parsed = parse_question("cuántas respuestas por canal", COLUMNS)
    assert parsed.query is None
    assert parsed.draft.agg == "count"
    assert "canal" in parsed.unknown
    assert parsed.language == "es"


def test_accents_and_case():
    upper = parse_question("PROMEDIO de Satisfaction POR Country", COLUMNS)
    lower = parse_question("promedio de satisfaction por country", COLUMNS)
    assert upper.query is not None
    assert upper.query == lower.query


def test_fuzzy_column():
    parsed = parse_question("average satisfacton by contry", COLUMNS)
    assert parsed.query == AskQuery.model_validate(_mean("satisfaction", group_by=["country"]))
    assert parsed.confidence >= 0.6


def test_short_tokens_do_not_fuzzy_match():
    assert parse_question("average ns by country", COLUMNS).query is None


def test_no_agg_keyword_needs_builder():
    parsed = parse_question("satisfaction by country", COLUMNS)
    assert parsed.query is None
    assert parsed.draft.column == "satisfaction"
    assert parsed.draft.group_by == ["country"]


def test_unknown_value_is_not_dropped():
    parsed = parse_question("average nps in Narnia", COLUMNS)
    assert parsed.query is None
    assert "narnia" in parsed.unknown


def test_capitalised_unknown_word_is_not_dropped():
    # Likely a value that is not in the file, even without "in".
    assert parse_question("average nps Narnia", COLUMNS).query is None


def test_unused_number_is_not_dropped():
    assert parse_question("average nps 3", COLUMNS).query is None


def test_ne_value():
    parsed = parse_question("count by channel except Canada", COLUMNS)
    assert parsed.query == AskQuery.model_validate(
        _count(group_by=["channel"], filters=[{"column": "country", "op": "ne", "value": "Canada"}])
    )


def test_two_values_become_in():
    parsed = parse_question("how many respondents in Colombia or Germany", COLUMNS)
    assert parsed.query == AskQuery.model_validate(
        _count(filters=[{"column": "country", "op": "in", "value": ["Colombia", "Germany"]}])
    )


def test_wrong_kind_needs_builder():
    # sum over a text column is understood but cannot run.
    parsed = parse_question("sum of comment by country", COLUMNS)
    assert parsed.query is None
    assert parsed.draft.column == "comment"


def test_gibberish():
    parsed = parse_question("hello world", COLUMNS)
    assert parsed.confidence == 0.0
    assert parsed.query is None


def test_empty_text():
    parsed = parse_question("  ", COLUMNS)
    assert parsed.confidence == 0.0
    assert parsed.query is None


def test_confidence_partial():
    parsed = parse_question("average satisfaction by country please banana", COLUMNS)
    # 4 recognised tokens (average, satisfaction, by, country), 2 unknown.
    assert parsed.confidence == pytest.approx(0.6667)
    assert CONFIDENCE_MIN <= parsed.confidence < 1.0
    assert "banana" in parsed.unknown
    assert "please" in parsed.unknown


def test_column_names_never_executed():
    columns = [AskColumn("__import__('os')", "number"), AskColumn("country", "category", ("Colombia",))]
    parsed = parse_question("sum of __import__('os')", columns)
    assert parsed.draft.column == "__import__('os')"
    assert parsed.draft.agg == "sum"


def test_ask_columns_values_cap():
    frame = pd.DataFrame({"big": [f"v{i}" for i in range(300)], "n": [str(i) for i in range(300)]}, dtype=object)
    typed = type_table(frame, {"big": "category"})
    columns = {c.name: c for c in ask_columns(typed)}
    assert len(columns["big"].values) == 200
    assert columns["n"].values == ()
    assert columns["n"].kind == "integer"
