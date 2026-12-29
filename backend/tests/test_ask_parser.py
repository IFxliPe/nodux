from datetime import date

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


def _notes(parsed):
    return [(note.code, note.words, note.value) for note in parsed.read_as]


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


@pytest.mark.parametrize(
    "question",
    [
        "unsubscribed rate by country",
        "how many unsubscribed in Germany",
        "nonsubscribed rate",
        "average dissatisfaction by country",
        "insatisfaction par pays",
        "average score b by country",
    ],
)
def test_the_opposite_of_a_name_is_not_a_typing_error(question):
    columns = [*COLUMNS, AskColumn("subscribed", "boolean", ("true", "false")), AskColumn("Score A", "integer")]
    result = parse_question(question, columns)
    assert result.query is None
    assert result.unknown


def test_short_tokens_do_not_fuzzy_match():
    assert parse_question("average ns by country", COLUMNS).query is None


def test_no_agg_keyword_takes_the_average_and_says_so():
    parsed = parse_question("satisfaction by country", COLUMNS)
    assert parsed.query == AskQuery.model_validate(_mean("satisfaction", group_by=["country"]))
    assert _notes(parsed) == [("agg", "", "mean")]
    assert parse_question("average satisfaction by country", COLUMNS).read_as == []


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
    canada, germany = ({"column": "country", "op": "eq", "value": name} for name in ("Canada", "Germany"))
    expected = _query(_mean("nps", compare={"side": [canada], "base": [germany]}))
    assert _ask("compare average nps between Canada and Germany") == expected
    both = {"column": "country", "op": "in", "value": ["Canada", "Germany"]}
    grouped = _query(_mean("nps", group_by=["country"], filters=[both]))
    assert _ask("average nps between Canada and Germany") == grouped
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


# ------------------------------------------------------- dates in words

DATED = [
    AskColumn("country", "category", ("Canada", "Germany")),
    AskColumn("nps", "integer"),
    AskColumn("price", "number"),
    AskColumn("order_date", "date", span=(date(2025, 1, 2), date(2025, 12, 31))),
]


def _dated(text, columns=DATED):
    return parse_question(text, columns)


def _on(op, value, column="order_date"):
    return _query(_mean("nps", filters=[{"column": column, "op": op, "value": value}]))


@pytest.mark.parametrize(
    ("text", "op", "value"),
    [
        ("average nps in May 2025", "eq", "2025-05"),
        ("average nps May 2025", "eq", "2025-05"),
        ("average nps during 2025", "eq", "2025"),
        ("average nps on 2025-03-01", "eq", "2025-03-01"),
        ("average nps for 2025", "eq", "2025"),
        ("average nps since March 2025", "gte", "2025-03"),
        ("average nps from March 2025", "gte", "2025-03"),
        ("average nps after March 2025", "gt", "2025-03"),
        ("average nps before March 2025", "lt", "2025-03"),
        ("average nps until March 2025", "lte", "2025-03"),
        ("average nps in Q2 2025", "between", ["2025-04", "2025-06"]),
        ("average nps since Q2 2025", "gte", "2025-04"),
        ("average nps after Q2 2025", "gt", "2025-06"),
        ("average nps before Q2 2025", "lt", "2025-04"),
        ("average nps until Q2 2025", "lte", "2025-06"),
        ("average nps from March 2025 to May 2025", "between", ["2025-03", "2025-05"]),
        ("average nps between March 2025 and May 2025", "between", ["2025-03", "2025-05"]),
        ("average nps between Q1 2025 and Q3 2025", "between", ["2025-01", "2025-09"]),
        ("promedio de nps en mayo de 2025", "eq", "2025-05"),
        ("promedio de nps durante 2025", "eq", "2025"),
        ("promedio de nps de 2025", "eq", "2025"),
        ("promedio de nps desde marzo de 2025", "gte", "2025-03"),
        ("promedio de nps después de marzo de 2025", "gt", "2025-03"),
        ("promedio de nps antes de marzo de 2025", "lt", "2025-03"),
        ("promedio de nps hasta marzo de 2025", "lte", "2025-03"),
        ("promedio de nps desde marzo hasta mayo de 2025", "between", ["2025-03", "2025-05"]),
        ("promedio de nps de marzo a mayo de 2025", "between", ["2025-03", "2025-05"]),
        ("nps moyen en mai 2025", "eq", "2025-05"),
        ("nps moyen pendant 2025", "eq", "2025"),
        ("nps moyen depuis mars 2025", "gte", "2025-03"),
        ("nps moyen à partir de mars 2025", "gte", "2025-03"),
        ("nps moyen après mars 2025", "gt", "2025-03"),
        ("nps moyen avant mars 2025", "lt", "2025-03"),
        ("nps moyen jusqu'en mars 2025", "lte", "2025-03"),
        ("nps moyen jusqu'à mars 2025", "lte", "2025-03"),
        ("nps moyen de mars à mai 2025", "between", ["2025-03", "2025-05"]),
    ],
)
def test_time_words(text, op, value):
    assert _dated(text).query == _on(op, value)


def test_month_without_year():
    parsed = _dated("average nps in March")
    assert parsed.query == _on("eq", "2025-03")
    assert [(r.code, r.words, r.value) for r in parsed.read_as] == [("month", "march", "2025-03")]
    two_years = [*DATED[:3], AskColumn("order_date", "date", span=(date(2024, 1, 5), date(2025, 12, 31)))]
    assert _dated("average nps in March", two_years).query is None
    spring = [*DATED[:3], AskColumn("order_date", "date", span=(date(2025, 4, 1), date(2025, 6, 30)))]
    assert _dated("average nps in March", spring).query is None


def test_months_share_the_year():
    assert _dated("average nps from January to March 2025").query == _on("between", ["2025-01", "2025-03"])
    assert _dated("promedio de nps entre abril y junio de 2025").query == _on("between", ["2025-04", "2025-06"])
    # November comes before the February of the next year
    assert _dated("average nps from November to February 2025").query == _on("between", ["2024-11", "2025-02"])
    assert _dated("average nps from January to March").query == _on("between", ["2025-01", "2025-03"])
    assert _dated("promedio de nps entre marzo y mayo").query == _on("between", ["2025-03", "2025-05"])
    assert _dated("promedio de nps en el mes de marzo").query == _on("eq", "2025-03")


@pytest.mark.parametrize(
    "text",
    [
        "average nps after 5 March 2025",
        "average nps after March 5, 2025",
        "average nps may rise",
        "average nps 2025",
        "average nps since 40",
        "average nps since Canada",
        "average nps since",
        "average nps in May and June 2025",
        "average nps from June 2025 to March 2025",
        "average nps after January 2025 to March 2025",
        "average nps in Q1",
        "average nps in 2025-13",
        "average nps last March",
        "average price between 1000 and 2000",
        "average nps in more than 2025",
    ],
)
def test_unclear_dates_need_builder(text):
    assert _dated(text).query is None


def test_dates_without_a_date_column_need_builder():
    assert _dated("average nps in 2025", DATED[:3]).query is None
    assert _dated("average nps in May 2025", DATED[:3]).query is None


def test_years_or_values():
    where = _query(_mean("price", filters=[{"column": "price", "op": "between", "value": [1000, 2000]}]))
    assert _dated("average price where price between 1000 and 2000").query == where
    counted = _query(_count(filters=[{"column": "price", "op": "between", "value": [1000, 2000]}]))
    assert _dated("count where price between 1000 and 2000").query == counted
    years = [*DATED[:3], AskColumn("year", "date", finest="year", span=(date(1952, 1, 1), date(2007, 1, 1)))]
    assert _dated("average nps between 1980 and 2000", years).query == _on("between", ["1980", "2000"], "year")
    assert _dated("average nps where year between 1980 and 2000", years).query == _on(
        "between", ["1980", "2000"], "year"
    )
    assert _dated("average nps where year is 1980", years).query == _on("eq", "1980", "year")
    assert _dated("average nps in May 1980", years).query is None  # the column has no months


def test_named_date_column():
    columns = [
        AskColumn("Sales", "number"),
        AskColumn("Order Date", "date", span=(date(2025, 1, 1), date(2025, 12, 1))),
        AskColumn("Ship Date", "date", span=(date(2025, 1, 1), date(2025, 12, 1))),
    ]
    for text in ("total sales where ship date after June 2025", "total sales with ship date after June 2025"):
        assert _dated(text, columns).query == _query(
            _sum("Sales", filters=[{"column": "Ship Date", "op": "gt", "value": "2025-06"}])
        )
    assert _dated("total sales in June 2025", columns).query == _query(
        _sum("Sales", filters=[{"column": "Order Date", "op": "eq", "value": "2025-06"}])
    )


def test_ask_columns_know_their_dates():
    typed = type_table(pd.DataFrame({"d": ["2025-01-02", "2025-03-04", None] * 20, "n": ["1", "2", "3"] * 20}, dtype=object))
    columns = {c.name: c for c in ask_columns(typed)}
    assert columns["d"].span == (date(2025, 1, 2), date(2025, 3, 4))
    assert columns["n"].span is None


# ------------------------------------------- ranks, average or total, age

SHOP = [
    AskColumn("country", "category", ("Canada", "Germany")),
    AskColumn("channel", "category", ("app", "web")),
    AskColumn("gender", "category", ("female", "male")),
    AskColumn("subscribed", "boolean", ("true", "false")),
    AskColumn("CustomerID", "id"),
    AskColumn("nps", "integer"),
    AskColumn("quantity", "integer"),
    AskColumn("monthly_spend", "number"),
    AskColumn("age", "integer"),
    AskColumn("order_date", "date", span=(date(2025, 1, 2), date(2025, 12, 31))),
]
RANK = {"group_by": ["country"], "sort": "desc"}


def _shop(text, columns=SHOP):
    return parse_question(text, columns)


def test_default_agg():
    parsed = _shop("quantity by country")
    assert parsed.query == _query(_sum("quantity", group_by=["country"]))
    assert _notes(parsed) == [("agg", "", "sum")]
    assert _shop("nps in Canada in 2025").query is not None
    assert _shop("responses in 2025").query == _query(
        _count(filters=[{"column": "order_date", "op": "eq", "value": "2025"}])
    )


def test_nothing_is_assumed_for_the_builder():
    parsed = _shop("nps by country zorgly")
    assert parsed.query is None
    assert parsed.draft.agg is None
    assert parsed.read_as == []


@pytest.mark.parametrize(
    "text",
    [
        "which country has the highest nps",
        "country with the highest nps",
        "highest nps country",
        "country with the largest nps",
        "country with the best nps",
        "qué país tiene el mayor nps",
        "qué país tiene el nps más alto",
        "país con mejor nps",
        "quel pays a le plus haut nps",
        "quel pays a le nps le plus élevé",
        "pays avec le meilleur nps",
    ],
)
def test_rank(text):
    parsed = _shop(text)
    assert parsed.query == _query(_mean("nps", **RANK))
    assert ("agg", "", "mean") in _notes(parsed)


@pytest.mark.parametrize(
    "text",
    [
        "which country has the lowest nps",
        "country with the worst nps",
        "qué país tiene el menor nps",
        "país con el nps más bajo",
        "quel pays a le nps le plus faible",
        "pays avec la plus basse nps",
    ],
)
def test_rank_from_the_bottom(text):
    assert _shop(text).query == _query(_mean("nps", group_by=["country"], sort="asc"))


def test_rank_with_an_aggregation():
    assert _shop("which country has the highest total nps").query == _query(_sum("nps", **RANK))
    assert _shop("lowest average nps by country").query == _query(_mean("nps", group_by=["country"], sort="asc"))
    assert _shop("which country has the highest quantity").query == _query(_sum("quantity", **RANK))
    assert _shop("which country has the highest number of customers").query == _query(_distinct("CustomerID", **RANK))


def test_highest_without_a_ranked_group_is_the_maximum():
    assert _shop("highest nps").query == _query({"measure": {"agg": "max", "column": "nps"}})
    assert _shop("highest nps by country").query == _query(
        {"measure": {"agg": "max", "column": "nps"}, "group_by": ["country"]}
    )
    assert _shop("nps más bajo en Canada").query == _query(
        {
            "measure": {"agg": "min", "column": "nps"},
            "filters": [{"column": "country", "op": "eq", "value": "Canada"}],
        }
    )
    assert _shop("highest nps").read_as == []


@pytest.mark.parametrize(
    ("text", "sort"),
    [
        ("most common country", "desc"),
        ("most frequent country", "desc"),
        ("country with the most respondents", "desc"),
        ("least common country", "asc"),
        ("country with the fewest responses", "asc"),
        ("país más frecuente", "desc"),
        ("país con más respuestas", "desc"),
        ("país con menos respuestas", "asc"),
        ("pays le plus fréquent", "desc"),
        ("pays avec le plus de réponses", "desc"),
        ("pays avec le moins de réponses", "asc"),
    ],
)
def test_rank_by_rows(text, sort):
    assert _shop(text).query == _query(_count(group_by=["country"], sort=sort))


def test_rank_by_other_things():
    assert _shop("country with the most customers").query == _query(_distinct("CustomerID", **RANK))
    assert _shop("country with the most quantity").query == _query(_sum("quantity", **RANK))
    assert _shop("country with the most subscribed people").query == _query(
        _count(filters=[{"column": "subscribed", "op": "eq", "value": "true"}], **RANK)
    )


@pytest.mark.parametrize(
    "text",
    [
        "which country has the highest nps by channel",  # one winner per channel?
        "most common country by channel",
        "which customer has the highest nps",  # the average of the rows of a customer
        "highest average nps",
        "highest total quantity per month",
        "which month had the highest quantity",
        "country with the most nps",
        "which country sold the most",
        "most common",
        "highest lowest nps by country",
        "top 3 countries",
    ],
)
def test_unclear_ranks_need_builder(text):
    assert _shop(text).query is None


def test_top_by_measure():
    top5 = {"group_by": ["country"], "sort": "desc", "limit": 5}
    assert _shop("top 5 countries by quantity").query == _query(_sum("quantity", **top5))
    assert _shop("top 5 countries by average nps").query == _query(_mean("nps", **top5))
    assert _shop("los 5 mejores países por quantity").query == _query(_sum("quantity", **top5))
    assert _shop("average nps by age").query is None


def test_how_many_units():
    assert _shop("how many units by country").query == _query(_sum("quantity", group_by=["country"]))
    assert _shop("how many nps").query is None
    money = [SHOP[0], AskColumn("Sales", "number")]
    assert _shop("how many sales by country", money).query is None  # sales made, or money?


def test_period_adverbs():
    per_day = {"group_by": ["order_date"], "time_grain": "day"}
    per_month = {"group_by": ["order_date"], "time_grain": "month"}
    assert _shop("daily total quantity").query == _query(_sum("quantity", **per_day))
    assert _shop("monthly quantity").query == _query(_sum("quantity", **per_month))
    assert _shop("average monthly nps").query == _query(_mean("nps", **per_month))
    assert _shop("nps mensual promedio").query == _query(_mean("nps", **per_month))
    assert _shop("nps mensuel moyen").query == _query(_mean("nps", **per_month))
    assert _shop("average monthly spend").query == _query(_mean("monthly_spend"))
    assert _shop("gasto mensual promedio").query == _query(_mean("monthly_spend"))
    for text in ("average daily quantity", "average weekly nps", "monthly quantity by country", "daily"):
        assert _shop(text).query is None, text
    assert _shop("monthly quantity", SHOP[:-1]).query is None


def _aged(op, value):
    return {"column": "age", "op": op, "value": value}


@pytest.mark.parametrize(
    ("text", "clause", "words"),
    [
        ("how many people under 30", ("lt", 30), "under 30"),
        ("how many people older than 30", ("gt", 30), "older than 30"),
        ("how many people over 30 years old", ("gt", 30), "over 30"),
        ("cuántas personas mayores de 40", ("gt", 40), "mayores de 40"),
        ("cuántas personas menores de 40 años", ("lt", 40), "menores de 40"),
        ("cuántas personas de más de 40 años", ("gt", 40), "mas de 40"),
        ("combien de personnes de plus de 50 ans", ("gt", 50), "plus de 50"),
        ("combien de personnes de moins de 50 ans", ("lt", 50), "moins de 50"),
        ("how many people aged 18 to 30", ("between", [18, 30]), "18-30"),
        ("cuántas personas entre 18 y 30 años", ("between", [18, 30]), "18-30"),
        ("cuántas personas de 18 a 30 años", ("between", [18, 30]), "18-30"),
        ("combien de personnes de 18 à 30 ans", ("between", [18, 30]), "18-30"),
    ],
)
def test_age(text, clause, words):
    parsed = _shop(text)
    assert parsed.query == _query(_count(filters=[_aged(*clause)]))
    assert _notes(parsed) == [("age", words, "age")]


def test_age_of_a_gender():
    female = {"column": "gender", "op": "eq", "value": "female"}
    assert _shop("average nps of women over 40").query == _query(_mean("nps", filters=[female, _aged("gt", 40)]))
    assert _shop("average nps where age over 40 years").query == _query(_mean("nps", filters=[_aged("gt", 40)]))
    assert _shop("average nps where age over 40 years").read_as == []


def test_age_needs_one_age_column():
    without = [c for c in SHOP if c.name != "age"]
    two = [*without, AskColumn("customer_age", "integer"), AskColumn("partner_age", "integer")]
    for columns in (without, two):
        assert _shop("how many people under 30", columns).query is None
        assert _shop("how many people aged 18 to 30", columns).query is None
    for text in ("average monthly spend over 40", "how many people over 1000", "how many people aged", "how many people 18 30"):
        assert _shop(text).query is None, text


def test_a_rank_of_years_needs_builder():
    # A time series is shown in date order: the winner would not come first.
    columns = [AskColumn("nps", "integer"), AskColumn("year", "date", finest="year")]
    assert parse_question("which year has the highest nps", columns).query is None
    assert parse_question("top 3 year by average nps", columns).query is None
    assert parse_question("highest nps by year", columns).query is not None
