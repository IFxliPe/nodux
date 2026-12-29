"""Reading the two sides of a comparison (M25). The lists in fixtures/ hold most phrasings."""

from datetime import date

import pytest

from app.services.ask_parser import AskColumn, parse_question
from app.services.ask_time import Period, period_before
from tests.test_ask_questions import BUILDER, columns_of, outcome

MONTHS = "order_date is 2025-12 compared with order_date is 2025-11"


@pytest.mark.parametrize(
    "question",
    [
        "quantity in November vs December 2025",
        "quantity in December 2025 vs November 2025",
        "quantity in December 2025 vs November",
        "quantity in December vs November 2025",
        "change in quantity from November to December 2025",
        "change in quantity between November and December 2025",
        "change in quantity between December 2025 and November 2025",
        "compare quantity in November and December 2025",
        "compare quantity in December 2025 and November 2025",
        "compare November and December 2025 by quantity",
    ],
)
def test_periods_in_date_order(question):
    assert outcome("retail", question) == f"Sum of quantity: {MONTHS}"


def test_a_month_without_a_year_is_the_nearest_one_before():
    columns = [AskColumn("sold", "date", span=(date(2024, 1, 1), date(2026, 12, 31))), AskColumn("units", "integer")]

    def sides(text: str):
        query = parse_question(text, columns).query
        return query and [clause.value for clause in (*query.compare.side, *query.compare.base)]

    assert sides("units in November vs December 2025") == ["2025-12", "2025-11"]
    assert sides("change in units from November to February 2026") == ["2026-02", "2025-11"]
    assert sides("units in February 2026 vs November") is None  # of 2025 or of 2026: both are in the file
    assert sides("units in November vs December") is None  # of which year?


def test_first_named_group_is_the_side():
    assert outcome("survey", "satisfaction Germany vs France").endswith(
        "country is Germany compared with country is France"
    )
    assert outcome("survey", "satisfaction France vs Germany").endswith(
        "country is France compared with country is Germany"
    )
    assert outcome("survey", "average nps not subscribed vs subscribed").endswith(
        "subscribed is false compared with subscribed is true"
    )
    assert outcome("survey", "average nps subscribed vs not subscribed").endswith(
        "subscribed is true compared with subscribed is false"
    )
    assert outcome("survey", "compared with men, nps of women") == BUILDER  # the sides are not around the word


@pytest.mark.parametrize(
    ("period", "before"),
    [
        (("2025-12", "2025-12"), ("2025-11", "2025-11")),
        (("2025-01", "2025-01"), ("2024-12", "2024-12")),
        (("2025-10", "2025-12"), ("2025-07", "2025-09")),
        (("2025-01", "2025-03"), ("2024-10", "2024-12")),
        (("2025", "2025"), ("2024", "2024")),
        (("2025-03-01", "2025-03-01"), ("2025-02-28", "2025-02-28")),
    ],
)
def test_period_before(period, before):
    assert period_before(Period(*period)) == Period(*before)


def notes(file: str, question: str) -> list[tuple[str, str, str]]:
    parsed = parse_question(question, columns_of(file))
    return [(note.code, note.words, note.value) for note in parsed.read_as]


def test_one_period_is_compared_with_the_one_before():
    assert outcome("retail", "how much did quantity grow in December 2025") == f"Sum of quantity: {MONTHS}"
    assert ("previous", "2025-12", "2025-11") in notes("retail", "quantity growth in December 2025")
    assert ("previous", "2025-10 to 2025-12", "2025-07 to 2025-09") in notes("retail", "quantity growth in Q4 2025")
    assert "previous" not in {code for code, _, _ in notes("retail", "quantity in December 2025 vs November 2025")}


@pytest.mark.parametrize(
    ("file", "question"),
    [
        ("retail", "how much did quantity grow in January 2025"),  # the file starts there
        ("retail", "how much did quantity grow in 2025"),
        ("retail", "quantity growth in 2027"),
        ("retail", "quantity in January 2025 vs January 2024"),
        ("panel", "lifeExp growth in 2007"),  # the file has no 2006
        ("panel", "average lifeExp in 2007 vs 2006"),
        ("retail", "difference in quantity in December 2025"),  # with what?
        ("retail", "compare quantity in December 2025"),
        ("survey", "compare satisfaction in Germany"),
        ("retail", "quantity growth since November 2025"),
        ("retail", "quantity growth in Q4 2025 vs November 2025"),
        ("retail", "quantity in October 2025 vs November 2025 vs December 2025"),
        ("retail", "compare quantity in October 2025 and November 2025 and December 2025"),
    ],
)
def test_a_side_is_missing(file, question):
    assert outcome(file, question) == BUILDER


@pytest.mark.parametrize(
    ("file", "question", "expected"),
    [
        ("retail", "quantity in December 2025 vs November 2025 for Electronics",
         f"Sum of quantity: {MONTHS}, among rows where category is Electronics"),
        ("retail", "quantity without Electronics in December 2025 vs November 2025",
         f"Sum of quantity: {MONTHS}, among rows where category is not Electronics"),
        ("survey", "nps of women vs men in June 2026",
         "Average of nps: gender is female compared with gender is male, among rows where submitted_at is 2026-06"),
        ("survey", "nps of women vs men between May and June 2026",
         "Average of nps: gender is female compared with gender is male,"
         " among rows where submitted_at between 2026-05 and 2026-06"),
        ("survey", "nps of women vs men since May 2026",
         "Average of nps: gender is female compared with gender is male, among rows where submitted_at >= 2026-05"),
        ("survey", "nps of subscribed women vs men",
         "Average of nps: gender is female compared with gender is male, among rows where subscribed is true"),
        ("survey", "nps of subscribed people in June 2026 vs May 2026",
         "Average of nps: submitted_at is 2026-06 compared with submitted_at is 2026-05,"
         " among rows where subscribed is true"),
        ("survey", "nps of women vs men over 40",
         "Average of nps: gender is female compared with gender is male, among rows where age > 40"),
        ("survey", "nps of women vs nps of men", "Average of nps: gender is female compared with gender is male"),
        ("survey", "how many women vs men", "Number of rows: gender is female compared with gender is male"),
    ],
)  # fmt: skip
def test_other_conditions_are_filters(file, question, expected):
    assert outcome(file, question) == expected


@pytest.mark.parametrize(
    ("file", "question"),
    [
        ("survey", "nps of women in Germany vs men"),  # of both sides, or of the women?
        ("survey", "nps of women over 40 vs men"),
        ("survey", "nps of women over 40 vs men under 30"),
        ("survey", "nps of women in Germany vs men in France"),
        ("survey", "nps of women vs men in Germany vs France"),
        ("survey", "nps of women vs subscribed men"),
        ("retail", "quantity of Electronics and Home in December 2025 vs November 2025"),
        ("retail", "quantity growth Electronics vs Home"),  # growth is about time
        ("survey", "evolution of satisfaction Germany vs France"),
        ("survey", "satisfaction of women vs nps of men"),
        ("retail", "compare quantity by category between January and March 2025"),  # a range, or its two ends?
        ("survey", "how many people over 40 vs under 40"),
    ],
)
def test_two_readings_of_a_comparison(file, question):
    assert outcome(file, question) == BUILDER


CHANGES = [
    AskColumn("growth", "number"),
    AskColumn("units", "integer"),
    AskColumn("region", "category", ("North", "West")),
    AskColumn("Change", "category", ("Drop", "Rise")),
    AskColumn("sold", "date", span=(date(2025, 1, 1), date(2025, 12, 31))),
]


def test_file_names_win_over_comparison_words():
    query = parse_question("average growth by region", CHANGES).query
    assert (query.measure.agg, query.measure.column, query.group_by) == ("mean", "growth", ["region"])
    assert query.compare is None
    assert parse_question("total units by change", CHANGES).query.group_by == ["Change"]
    # a label that is also a word of change has two readings
    assert parse_question("units drop in December 2025", CHANGES).query is None
    # a word of change that is part of a column name, in "average change"
    columns = [AskColumn("price_change", "number"), CHANGES[2]]
    assert parse_question("average change by region", columns).query.measure.column == "price_change"
    assert parse_question("average price change by region", columns).query.measure.column == "price_change"


def test_words_outside_comparisons():
    assert outcome("survey", "compare satisfaction by country") == "Average of satisfaction by country, top 10"
    assert outcome("survey", "satisfaction between Germany and France") == (
        "Average of satisfaction by country where country is one of Germany, France, top 10"
    )
    for question in ("satisfaction drop", "satisfaction vs", "change in satisfaction"):
        parsed = parse_question(question, columns_of("survey"))
        assert parsed.query is None, question
        assert parsed.draft.compare is not None and parsed.draft.column == "satisfaction", question
        assert (parsed.draft.compare.side, parsed.draft.compare.base) == ([], [])


def test_the_builder_starts_with_the_sides_that_were_understood():
    draft = parse_question("quantity in 2025 vs November 2025", columns_of("retail")).draft
    assert [clause.value for clause in (*draft.compare.side, *draft.compare.base)] == ["2025", "2025-11"]
    draft = parse_question("quantity in December 2025 vs Electronics", columns_of("retail")).draft
    assert [clause.value for clause in draft.compare.side] == ["2025-12"] and draft.compare.base == []
    assert [clause.value for clause in draft.filters] == ["Electronics"]
    draft = parse_question("Germany vs France", columns_of("survey")).draft  # nothing to measure
    assert [clause.value for clause in (*draft.compare.side, *draft.compare.base)] == ["Germany", "France"]


def test_no_growth_of_an_average_in_percent():
    assert outcome("survey", "percentage change in satisfaction from May to June 2026") == BUILDER
    assert outcome("survey", "satisfaction growth rate from May to June 2026") == BUILDER
    for question in (
        "percentage change in quantity from November to December 2025",
        "quantity growth rate from November to December 2025",
        "% change in quantity from November to December 2025",
        "tasa de crecimiento de quantity de noviembre a diciembre de 2025",
        "variación porcentual de quantity entre noviembre y diciembre de 2025",
        "taux de croissance de quantity entre novembre et décembre 2025",
    ):
        assert outcome("retail", question) == f"Sum of quantity: {MONTHS}", question


@pytest.mark.parametrize(
    "question",
    [
        "compare percentage of women and men",  # every row is one of the two
        "compare the percentage of women in Germany and France",
        "compare percentage of women from May to June 2026",
        "how much nps",  # as before: "how much" belongs to a change
        "women vs men",
    ],
)
def test_not_a_comparison_ask_can_make(question):
    assert outcome("survey", question) == BUILDER


def test_a_percentage_by_group_can_be_compared():
    assert outcome("survey", "compare percentage of women by country") == (
        "Percentage of rows where gender is female, by country, top 10"
    )


@pytest.mark.parametrize(
    ("question", "expected"),
    [
        ("quantity and orders by category", BUILDER),
        ("orders and quantity by category", BUILDER),
        ("cantidad y pedidos por category", BUILDER),
        ("quantity et commandes par category", BUILDER),
        ("quantity by category and region", "Sum of quantity by category and region, top 10"),
        ("quantity by category and order", "Sum of quantity by category and order_id, top 10"),
    ],
)
def test_two_things_to_measure(question, expected):
    assert outcome("retail", question) == expected
