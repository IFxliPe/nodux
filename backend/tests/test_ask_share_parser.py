"""Percentages in questions (M24): which rows are the part and which are the whole."""

import pytest

from app.services.ask_names import can_be_shared
from app.services.ask_parser import AskColumn, parse_question
from tests.test_ask_parser import COLUMNS

SURVEY = [*COLUMNS, AskColumn("age", "integer"), AskColumn("subscribed", "boolean", ("true", "false")), AskColumn("order_id", "id")]
GERMANY, CANADA = ("country", "eq", "Germany"), ("country", "eq", "Canada")
WOMEN, APP, SUBSCRIBED = ("gender", "eq", "female"), ("channel", "eq", "app"), ("subscribed", "eq", "true")
OVER_40 = ("age", "gt", 40.0)


def clauses(found) -> list[tuple]:
    return [(c.column, c.op, c.value) for c in found]


def read(question: str, columns=SURVEY):
    """(part, whole filters), or None when the builder opens."""
    query = parse_question(question, columns).query
    if query is None:
        return None
    assert query.share is not None, question
    return clauses(query.share.part), clauses(query.filters)


@pytest.mark.parametrize(
    ("question", "part", "whole"),
    [
        ("percentage of women in Germany", [WOMEN], [GERMANY]),
        ("what percentage of women are in Germany", [GERMANY], [WOMEN]),
        ("what percentage of women live in Germany", [GERMANY], [WOMEN]),
        ("what percentage of women who are over 40 use the app", None, None),
        ("what percentage of respondents in Germany are women", [WOMEN], [GERMANY]),
        ("what percentage of respondents over 40 are women", [WOMEN], [OVER_40]),
        ("in Germany, what percentage are women", [WOMEN], [GERMANY]),
        ("What is the percentage of women in Germany?", [WOMEN], [GERMANY]),
        ("percentage of women where country is Germany", [WOMEN], [GERMANY]),
        ("percentage of women excluding Germany", [WOMEN], [("country", "ne", "Germany")]),
        ("percentage of respondents not in Germany", [("country", "ne", "Germany")], []),
        ("percentage of respondents outside Germany and Canada", [("country", "ne", "Germany"), ("country", "ne", "Canada")], []),
        ("women percentage", [WOMEN], []),
        ("subscription rate in Germany", [SUBSCRIBED], [GERMANY]),
        ("rate of subscribed", [SUBSCRIBED], []),
        ("% of women", [WOMEN], []),
        ("percentage of women in Germany or Canada", [WOMEN], [("country", "in", ["Germany", "Canada"])]),
        ("porcentaje de mujeres en Alemania", [WOMEN], [GERMANY]),
        ("¿Qué porcentaje de las mujeres vive en Alemania?", [GERMANY], [WOMEN]),
        ("porcentaje de mujeres que hay en Alemania", [WOMEN], [GERMANY]),
        ("quel pourcentage des femmes habite en Allemagne", [GERMANY], [WOMEN]),
        ("part des femmes en Allemagne", [WOMEN], [GERMANY]),
        ("taux d'abonnement en Allemagne", [SUBSCRIBED], [GERMANY]),
        ("what percentage of women is there in Germany", [WOMEN], [GERMANY]),
        ("percentage of women who responded in Germany", [WOMEN], [GERMANY]),
        ("what percentage of women responded in June 2026", [("submitted_at", "eq", "2026-06")], [WOMEN]),
    ],
)
def test_part_and_whole(question, part, whole):
    assert read(question) == (None if part is None else (part, whole))


def test_what_is_added_up():
    query = parse_question("percentage of monthly spend in Germany", SURVEY).query
    assert (query.measure.agg, query.measure.column) == ("sum", "monthly_spend")
    assert clauses(query.share.part) == [GERMANY]
    query = parse_question("what percentage of orders come from the app", SURVEY).query
    assert (query.measure.agg, query.measure.column) == ("distinct", "order_id")
    assert parse_question("percentage of women", SURVEY).query.measure.agg == "count"


@pytest.mark.parametrize(
    "question",
    [
        "average percentage of women",
        "percentage of nps",
        "percentage of nps in Germany",
        "percentage",
        "percentage of respondents",
        "percentage of women vs men",
        "50 percent of women",
        "response rate",
        "how many women in Germany in percent",
        "percentage of comments",
        "percentage of women growth",
        "what percentage of respondents have a comment",
    ],
)
def test_not_a_share(question):
    assert read(question) is None


@pytest.mark.parametrize(
    "question",
    [
        "percentage of Canada in Germany",  # the part and the whole on one column
        "what percentage of women are men",
        "what percentage of respondents are women in Germany",
        "percentage of subscribed women",
        "percentage of women over 40",  # women over 40 of all, or women of those over 40?
        "percentage of women with nps over 8",
        "percentage of women from Germany",
        "porcentaje de mujeres de Alemania",
        "percentage of women not subscribed",
    ],
)
def test_two_readings_open_the_builder(question):
    parsed = parse_question(question, SURVEY)
    assert parsed.query is None
    assert parsed.draft.share is not None  # the builder starts as a percentage


@pytest.mark.parametrize(
    ("question", "agg", "filters"),
    [
        ("how many people live in Germany", "count", [GERMANY]),
        ("how many women use the app", "count", [WOMEN, APP]),
        ("average nps of people who use the app", "mean", [APP]),
        ("cuántas personas viven en Alemania", "count", [GERMANY]),
        ("combien de personnes habitent en Allemagne", "count", [GERMANY]),
        ("what is the average nps", "mean", []),
    ],
)
def test_verbs_outside_shares(question, agg, filters):
    query = parse_question(question, SURVEY).query
    assert query is not None and query.share is None
    assert (query.measure.agg, clauses(query.filters)) == (agg, filters)


@pytest.mark.parametrize("question", ["average nps live", "how many people use", "how many people live by country"])
def test_a_verb_with_nothing_to_say_is_an_unknown_word(question):
    assert parse_question(question, SURVEY).query is None


@pytest.mark.parametrize("label", ["USA", "United States"])
def test_usa_is_the_country_when_the_file_has_it(label):
    columns = [AskColumn("country", "category", (label, "Germany")), AskColumn("nps", "integer")]
    query = parse_question("average nps in USA", columns).query
    assert clauses(query.filters) == [("country", "eq", label)]


def test_file_names_win_over_share_words():
    named = [*SURVEY, AskColumn("market_share", "number"), AskColumn("Part", "category", ("wheel", "door"))]
    query = parse_question("average market share", named).query
    assert (query.measure.agg, query.measure.column, query.share) == ("mean", "market_share", None)
    query = parse_question("average share by country", named).query  # part of the name, as before M24
    assert (query.measure.agg, query.measure.column, query.share) == ("mean", "market_share", None)
    assert parse_question("average nps by part", named).query.group_by == ["Part"]
    rate = [*SURVEY, AskColumn("interest_rate_pct", "number")]
    assert parse_question("average interest rate", rate).query.measure.column == "interest_rate_pct"
    # a label that is also one of these words has two readings
    label = [*SURVEY, AskColumn("answer", "category", ("Use", "Share"))]
    assert parse_question("share of people", label).query is None


@pytest.mark.parametrize(
    ("name", "expected"),
    [
        *((name, True) for name in ("monthly_spend", "Budget mensuel", "quantity", "Sales", "total_cost", "population")),
        *((name, False) for name in ("unit_cost", "unit_price", "nps", "age", "discount_rate", "lifeExp", "Panier moyen (€)")),
    ],
)
def test_what_can_be_shared(name, expected):
    assert can_be_shared(name) is expected


def grouped(question: str):
    """(part, whole, groups, sort, limit) of a percentage, or None for the builder."""
    query = parse_question(question, SURVEY).query
    if query is None:
        return None
    return clauses(query.share.part), clauses(query.filters), query.group_by, query.sort, query.limit


BY_COUNTRY = ([WOMEN], [], ["country"], None, None)


@pytest.mark.parametrize(
    ("question", "expected"),
    [
        ("percentage of women by country", BY_COUNTRY),
        ("what percentage of respondents are women in each country", BY_COUNTRY),
        ("women percentage by country", BY_COUNTRY),
        ("percentage by country of women", None),  # women out of a country, or women split by country?
        ("percentage of women per month", ([WOMEN], [], ["submitted_at"], None, None)),
        ("monthly percentage of women", ([WOMEN], [], ["submitted_at"], None, None)),
        ("percentage of women by country and channel", ([WOMEN], [], ["country", "channel"], None, None)),
        ("percentage of women in Germany by channel", ([WOMEN], [GERMANY], ["channel"], None, None)),
        ("percentage of women by channel in Germany", ([WOMEN], [GERMANY], ["channel"], None, None)),
        ("percentage of women by gender", None),
    ],
)
def test_share_by_group(question, expected):
    assert grouped(question) == expected


@pytest.mark.parametrize(
    ("question", "expected"),
    [
        ("percentage of respondents by country", ([], [], ["country"], None, None)),
        ("breakdown of respondents by country", ([], [], ["country"], None, None)),
        ("breakdown of women by country", ([], [WOMEN], ["country"], None, None)),  # where the women are
        ("respondents by country in percent", ([], [], ["country"], None, None)),
        ("percentage of monthly spend by country", ([], [], ["country"], None, None)),
        ("share of responses per month", ([], [], ["submitted_at"], None, None)),
        ("percentage of respondents by channel in Germany", ([], [GERMANY], ["channel"], None, None)),
        ("percentage of respondents from Germany by channel", None),
        ("percentage of respondents by country and channel", None),
        ("percentage of orders by channel", None),
        ("breakdown of respondents", None),
        ("distribution of age", None),
        ("women by country in percent", None),
    ],
)
def test_split(question, expected):
    assert grouped(question) == expected


@pytest.mark.parametrize(
    ("question", "sort", "limit"),
    [
        ("which country has the highest percentage of women", "desc", None),
        ("country with the lowest share of women", "asc", None),
        ("top 3 countries by percentage of women", "desc", 3),
        ("highest percentage of women by country", "desc", None),
        ("qué país tiene el mayor porcentaje de mujeres", "desc", None),
        ("quel pays a la plus faible part de femmes", "asc", None),
    ],
)
def test_ranks_of_shares(question, sort, limit):
    assert grouped(question) == ([WOMEN], [], ["country"], sort, limit)


@pytest.mark.parametrize(
    "question", ["highest percentage of women", "top 3 percentage of women", "highest percentage of women by month"]
)
def test_a_rank_needs_groups(question):
    assert grouped(question) is None


@pytest.mark.parametrize(
    "question",
    [
        "percentage of women between 20 and 30",  # as "women over 40"
        "what percentage of monthly spend over 50 is from women",  # rows, or money?
        "percentage of monthly spend over 50",
        "which country has the highest share of respondents in the app",  # its people in the app, or the app's people?
        "top 3 countries by percentage of monthly spend in the app",
    ],
)
def test_odd_wordings_open_the_builder(question):
    assert read(question) is None


def test_odd_wordings_that_are_clear():
    assert read("percentage of women between June and July 2026")[0] == [WOMEN]
    assert read("percentage of nps over 8") == ([("nps", "gt", 8.0)], [])
    assert read("which country has the highest percentage of people over 40") == ([OVER_40], [])
    assert read("which country has the highest percentage of people who use the app") == ([APP], [])
    query = parse_question("réponses de la part des femmes", SURVEY).query  # "from the women"
    assert (query.share, clauses(query.filters)) == (None, [WOMEN])
