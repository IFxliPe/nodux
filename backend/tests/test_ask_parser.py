import pandas as pd
import pytest

from app.schemas.ask import AskQuery
from app.services.ask_parser import AskColumn, ask_columns, parse_question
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
    assert parsed.confidence >= 0.6


def test_group_column_in_another_language():
    parsed = parse_question("cuántas respuestas por canal", COLUMNS)
    assert parsed.query == AskQuery.model_validate(_count(group_by=["channel"]))
    assert parsed.language == "es"


def test_unknown_group_column_needs_builder():
    parsed = parse_question("cuántas respuestas por sucursal", COLUMNS)
    assert parsed.query is None
    assert parsed.draft.agg == "count"
    assert "sucursal" in parsed.unknown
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
    parsed = parse_question("average satisfaction by country kindly banana", COLUMNS)
    # 4 recognised tokens (average, satisfaction, by, country), 2 unknown.
    assert parsed.confidence == pytest.approx(0.6667)
    assert parsed.query is None  # no word is skipped
    assert "banana" in parsed.unknown
    assert "kindly" in parsed.unknown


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


# ------------------------------------------------ no word is skipped (M23)

MORE_COLUMNS = [*COLUMNS, AskColumn("subscribed", "boolean", ("true", "false")), AskColumn("order_id", "id")]
NOT_CANADA = {"column": "country", "op": "ne", "value": "Canada"}
NOT_GERMANY = {"column": "country", "op": "ne", "value": "Germany"}


def _ask(text):
    return parse_question(text, MORE_COLUMNS).query


def _query(data):
    return AskQuery.model_validate(data)


def _distinct(column, **extra):
    return {"measure": {"agg": "distinct", "column": column}, **extra}


@pytest.mark.parametrize(
    "word",
    [
        "without", "excluding", "except", "other than", "outside", "not in", "not from", "not",
        "sin", "excepto", "excluyendo", "fuera de", "salvo", "menos",
        "sans", "hors", "sauf", "excluant", "en dehors de",
    ],
)
def test_excluding_words(word):
    assert _ask(f"average nps {word} Canada") == _query(_mean("nps", filters=[NOT_CANADA]))


@pytest.mark.parametrize(
    "text",
    [
        "average nps except Canada and Germany",
        "average nps without Canada, Germany",
        "promedio de nps sin Canada ni Germany",
        "nps moyen sans Canada ni Germany",
    ],
)
def test_excluding_a_list(text):
    assert _ask(text) == _query(_mean("nps", filters=[NOT_CANADA, NOT_GERMANY]))


def test_excluding_and_keeping_one_column_needs_builder():
    assert _ask("average nps in Canada except Germany") is None


def test_excluding_one_column_and_keeping_another():
    app = {"column": "channel", "op": "eq", "value": "app"}
    assert _ask("average nps except Canada in app") == _query(_mean("nps", filters=[NOT_CANADA, app]))


@pytest.mark.parametrize(
    "text", ["average nps without fees", "average nps Canada excluded", "average nps without", "average nps not"]
)
def test_excluding_nothing_known(text):
    assert _ask(text) is None


def test_count_of_a_dimension():
    assert _ask("how many countries") == _query(_distinct("country"))
    assert _ask("total number of countries") == _query(_distinct("country"))
    assert _ask("how many countries by channel") == _query(_distinct("country", group_by=["channel"]))
    assert _ask("count by channel") == _query(_count(group_by=["channel"]))
    assert _ask("how many countries by country") is None


def test_count_of_yes():
    yes = {"column": "subscribed", "op": "eq", "value": "true"}
    assert _ask("how many people are subscribed") == _query(_count(filters=[yes]))
    assert _ask("how many people are not subscribed") == _query(_count(filters=[{**yes, "value": "false"}]))
    assert _ask("how many people by subscribed") == _query(_count(group_by=["subscribed"]))


@pytest.mark.parametrize(
    "text",
    [
        "average nps month",
        "top nps",
        "average nps over",
        "average nps by",
        "average nps in",
        "which month had the highest nps",
        "how many nps",
    ],
)
def test_unused_known_word(text):
    assert _ask(text) is None


@pytest.mark.parametrize(
    "text", ["average nps for each country", "promedio de nps por cada country", "nps moyen selon country"]
)
def test_each(text):
    assert _ask(text) == _query(_mean("nps", group_by=["country"]))


def test_compare():
    both = {"column": "country", "op": "in", "value": ["Canada", "Germany"]}
    expected = _query(_mean("nps", group_by=["country"], filters=[both]))
    assert _ask("compare average nps between Canada and Germany") == expected
    assert _ask("average nps between Canada and app") is None


def test_fillers_change_nothing():
    assert _ask("please give me the average nps, what is it") == _query(_mean("nps"))


def test_or_joins_only_values_of_one_column():
    # "or" between two columns is not an "and": never guess.
    assert _ask("how many people in Canada or app") is None
    assert _ask("how many people in Canada or Germany") == _query(
        _count(filters=[{"column": "country", "op": "in", "value": ["Canada", "Germany"]}])
    )
    assert _ask("nps moyen où country est Canada") == _query(
        _mean("nps", filters=[{"column": "country", "op": "eq", "value": "Canada"}])
    )


@pytest.mark.parametrize("text", ["average nps where country is Canada", "average nps country Canada"])
def test_a_column_that_names_its_value_is_not_a_group(text):
    assert _ask(text) == _query(_mean("nps", filters=[{"column": "country", "op": "eq", "value": "Canada"}]))


def test_a_column_that_names_its_excluded_value_is_not_a_group():
    assert _ask("average nps where country is not Canada") == _query(_mean("nps", filters=[NOT_CANADA]))


def test_a_word_that_is_also_a_label_needs_builder():
    columns = [AskColumn("nps", "integer"), AskColumn("fees", "category", ("Without", "With")), COLUMNS[0]]
    assert parse_question("average nps without Canada", columns).query is None


@pytest.mark.parametrize("text", ["which country has the highest nps", "lowest nps country", "highest country nps"])
def test_highest_group_is_not_the_maximum(text):
    # Every country has a 10: a maximum per country does not answer "which one".
    assert _ask(text) is None


# ------------------------------------------- names in part, three languages


def test_orders_are_counted_not_rows():
    assert _ask("how many orders by channel") == _query(_distinct("order_id", group_by=["channel"]))
    assert _ask("cuántos pedidos") == _query(_distinct("order_id"))


def test_average_per_order_needs_builder():
    # The average of the rows of an order is not the average of the orders.
    assert _ask("average nps per order") is None
    assert _ask("median nps por pedido") is None
    assert _ask("total nps per order") == _query(_sum("nps", group_by=["order_id"]))
    assert _ask("average nps by order_id") == _query(_mean("nps", group_by=["order_id"]))


def test_read_as_names_what_was_translated():
    parsed = parse_question("satisfacción media por país en Alemania", MORE_COLUMNS)
    assert parsed.query is not None
    assert [(r.code, r.words, r.value) for r in parsed.read_as] == [
        ("column", "pais", "country"),
        ("label", "alemania", "Germany"),
    ]
    assert parse_question("average satisfaction by country", MORE_COLUMNS).read_as == []


def test_excluding_a_translated_label():
    assert _ask("promedio de nps sin Alemania ni Canadá") == _query(
        _mean("nps", filters=[NOT_GERMANY, NOT_CANADA])
    )


def test_file_names_win():
    # A column called "May" and one called "Note" are columns, whatever the word lists say.
    columns = [AskColumn("May", "number"), AskColumn("Without", "number"), AskColumn("country", "category", ("Peru",))]
    assert parse_question("average may by country", columns).query == _query(_mean("May", group_by=["country"]))
    assert parse_question("total without by country", columns).query == _query(_sum("Without", group_by=["country"]))


def test_two_columns_share_the_word():
    columns = [AskColumn("unit_price", "number"), AskColumn("sale_price", "number")]
    parsed = parse_question("average price", columns)
    assert parsed.query is None
    assert parsed.unknown == ["price"]
