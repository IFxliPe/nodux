"""Ask on the questions visitors type (M23): the right reading or the builder.

fixtures/ask_questions.tsv: file, question, expected sentence of
describe_query, or "builder". An answer to another question is the worst
fault Ask can have, so no line may give a different sentence.
"""

from functools import lru_cache
from pathlib import Path

import pytest

from app.services.ask_parser import AskColumn, ask_columns, parse_question
from app.services.ask_query import describe_query
from tests.pack_helpers import RETAIL, SAMPLES, SURVEY, typed_sample

E2E_FILES = Path(__file__).resolve().parents[2] / "frontend" / "e2e" / "fixtures"
FILES = {
    "survey": SURVEY,
    "retail": RETAIL,
    "panel": E2E_FILES / "panel-years.tsv",
    "orders": E2E_FILES / "orders.csv",
    "forms": E2E_FILES / "forms-fr.csv",
    "messy": SAMPLES / "nodux-messy-sample-synthetic.xlsx",
}
BUILDER = "builder"


def read_list(name: str) -> list[tuple[str, str, str]]:
    path = Path(__file__).parent / "fixtures" / name
    lines = path.read_text("utf-8").splitlines()[1:]
    return [tuple(line.split("\t")) for line in lines]


QUESTIONS = read_list("ask_questions.tsv")
SHARES = read_list("ask_shares.tsv")  # percentages (M24)
COMPARISONS = read_list("ask_compare.tsv")  # two sides (M25)


@lru_cache
def columns_of(file: str) -> list[AskColumn]:
    return ask_columns(typed_sample(FILES[file]))


def outcome(file: str, question: str) -> str:
    query = parse_question(question, columns_of(file)).query
    return BUILDER if query is None else describe_query(query)


def wrong_answers(lines) -> list[str]:
    found = []
    for file, question, expected in lines:
        got = outcome(file, question)
        if got not in (expected, BUILDER):
            found.append(f"{file}: {question} -> {got} (expected {expected})")
    return found


def test_no_wrong_answer():
    wrong = wrong_answers([*QUESTIONS, *SHARES, *COMPARISONS])
    assert not wrong, f"{len(wrong)} wrong:\n" + "\n".join(wrong)


@pytest.mark.parametrize("file", sorted({file for file, _, _ in QUESTIONS}))
def test_an_unknown_word_opens_the_builder(file):
    for name, question, _ in [*QUESTIONS, *SHARES, *COMPARISONS]:
        if name != file or outcome(file, question) == BUILDER:
            continue
        words = question.split()
        for at in range(len(words) + 1):
            text = " ".join([*words[:at], "zorgly", *words[at:]])
            assert outcome(file, text) == BUILDER, text


@pytest.mark.parametrize(
    ("question", "expected"),
    [
        ("average satisfaction by country", "Average of Satisfaction (0-10) by Pays, top 10"),
        ("how many women in Germany", "Number of rows where Genre is Femme and Pays is Allemagne"),
        ("ingreso mensual promedio por región", "Average of Revenu mensuel (€) by Région, top 10"),
        ("promedio de edad por género", "Average of Âge by Genre, top 10"),
        ("average service", "Average of Q3 Service"),
        ("average visits by channel without Spain", "Average of Visites / mois by Canal where Pays is not Espagne, top 10"),
        ("average date", BUILDER),
    ],
)
def test_french_file_in_english_and_spanish(question, expected):
    assert outcome("messy", question) == expected


@pytest.mark.parametrize(
    ("question", "expected"),
    [
        ("panier moyen par pays", "Average of Panier moyen (€) by Pays, top 10"),
        ("average panier moyen by country", "Average of Panier moyen (€) by Pays, top 10"),
        ("total Revenu mensuel", "Sum of Revenu mensuel (€)"),
        ("moyenne de visites / mois par canal", "Average of Visites / mois by Canal, top 10"),
    ],
)
def test_names_with_keywords(question, expected):
    assert outcome("messy", question) == expected


@pytest.mark.parametrize(("file", "question", "expected"), QUESTIONS, ids=[q for _, q, _ in QUESTIONS])
def test_every_question(file, question, expected):
    assert outcome(file, question) == expected


@pytest.mark.parametrize(("file", "question", "expected"), SHARES, ids=[q for _, q, _ in SHARES])
def test_every_share(file, question, expected):
    assert outcome(file, question) == expected


@pytest.mark.parametrize(("file", "question", "expected"), COMPARISONS, ids=[q for _, q, _ in COMPARISONS])
def test_every_comparison(file, question, expected):
    assert outcome(file, question) == expected


@pytest.mark.parametrize(
    "question",
    [
        "average nps in response",
        "nps promedio en respuesta",
        "nps moyen en réponse par country",
        "monthly spend en ligne",
        "number of women en ligne",
    ],
)
def test_a_set_phrase_with_a_rows_word_is_not_the_rows(question):
    # "En ligne" is "online": it asks for a part of the rows.
    assert outcome("survey", question) == BUILDER


@pytest.mark.parametrize(
    "question",
    ["average nps in the responses", "average nps in people over 40", "nps moyen dans les réponses"],
)
def test_the_rows_after_in_are_still_the_rows(question):
    assert outcome("survey", question).startswith("Average of nps")


def test_shares_heldout_no_wrong_answer():
    # Written before the parser of M24; first run: 44 of 46 as expected, none wrong.
    wrong = wrong_answers(read_list("ask_shares_heldout.tsv"))
    assert not wrong, "\n".join(wrong)


def test_compare_heldout_no_wrong_answer():
    # Written before the parser of M25; first run: 45 of 46 as expected and one
    # counted as wrong. That line ("quantity variation between Q1 2025 and Q2
    # 2025") expected the builder and the next one expected an answer to the
    # same comparison: the line was corrected, not the parser.
    wrong = wrong_answers(read_list("ask_compare_heldout.tsv"))
    assert not wrong, "\n".join(wrong)


def test_heldout_no_wrong_answer():
    # Written before the parser of M23 and first run when it was finished:
    # 58 of 60 as expected, one asked, one wrong ("en ligne", fixed above).
    wrong = wrong_answers(read_list("ask_questions_heldout.tsv"))
    assert not wrong, "\n".join(wrong)


@pytest.mark.parametrize(
    ("file", "question"),
    [
        ("panel", "average lifeExp in the 1990s"),  # ten years, not 1990
        ("panel", "average lifeExp since the 1970's"),
        ("survey", "average nps for people in their 40s"),
        ("survey", "average monthly spend over 40s"),
        ("survey", "average nps of subscribed and not subscribed"),  # nobody is both
        ("survey", "nps of people not subscribed and subscribed"),
        ("survey", "people with nps"),  # those who gave one, or their average?
        ("survey", "personas con satisfaction por country"),
        ("survey", "les personnes avec nps"),
    ],
)
def test_two_readings_open_the_builder(file, question):
    assert outcome(file, question) == BUILDER


def test_near_two_readings_are_answered():
    assert outcome("survey", "average nps of people with satisfaction over 3") == (
        "Average of nps where satisfaction > 3"
    )
    assert outcome("survey", "nps for people over 40") == "Average of nps where age > 40"
    assert outcome("survey", "women's average nps") == "Average of nps where gender is female"
    assert outcome("survey", "people with average nps by country") == "Average of nps by country, top 10"


@pytest.mark.parametrize(
    ("question", "expected"),
    [
        ("how many electronics orders", "Distinct values of order_id where category is Electronics"),
        ("how many Sports products in 2025", "Distinct values of product where category is Sports and order_date is 2025"),
        ("number of Home and Beauty orders by region",
         "Distinct values of order_id by region where category is one of Home, Beauty, top 10"),
        ("how many electronics units", "Sum of quantity where category is Electronics"),
        ("how many without Electronics orders", BUILDER),
        ("how many Electronics unit price", BUILDER),
    ],
)  # fmt: skip
def test_a_label_before_what_is_counted(question, expected):
    assert outcome("retail", question) == expected


def test_a_yes_no_word_before_what_is_counted():
    assert outcome("survey", "how many subscribed countries") == (
        "Distinct values of country where subscribed is true"
    )


def test_a_rank_of_a_labelled_count():
    assert outcome("survey", "which country has the highest number of women") == (
        "Number of rows by country where gender is female, top 10"
    )


@pytest.mark.parametrize(
    ("question", "expected"),
    [
        ("average nps where country != Germany", "Average of nps where country is not Germany"),
        ("average nps country ≠ Germany", "Average of nps where country is not Germany"),
        ("average nps country <> Germany", "Average of nps where country is not Germany"),
        ("average nps where satisfaction ≥ 4", "Average of nps where satisfaction >= 4"),
        ("average nps where satisfaction => 4", "Average of nps where satisfaction >= 4"),
        ("average nps where satisfaction ≤ 4", "Average of nps where satisfaction <= 4"),
        ("average nps where satisfaction =< 4", "Average of nps where satisfaction <= 4"),
        ("average nps where age between 20-30", "Average of nps where age between 20 and 30"),
        ("¿nps promedio en Germany?", "Average of nps where country is Germany"),
        ("average nps: Germany!", "Average of nps where country is Germany"),
        ("average nps where satisfaction > 0.125", "Average of nps where satisfaction > 0.125"),
        # signs that change the question and that Ask can't use
        ("average nps where satisfaction > -3", BUILDER),
        ("average nps where satisfaction >−3", BUILDER),
        ("average nps !Germany", BUILDER),
        ("average nps -Germany", BUILDER),
        ("average nps ~Germany", BUILDER),
        ("average nps for spend over 1.000", BUILDER),  # one thousand, or one?
        ("average nps for spend over 50 %", "Average of nps where monthly_spend > 50"),
        ("% of people in Germany", "Percentage of rows where country is Germany"),
        ("women % by country", "Percentage of rows where gender is female, by country, top 10"),
        ("how many women by country %", BUILDER),
    ],
)
def test_signs_are_read_or_open_the_builder(question, expected):
    assert outcome("survey", question) == expected


def test_a_percent_sign_in_a_column_name_is_the_name():
    columns = [AskColumn("Discount %", "number"), AskColumn("region", "category", ("West",))]
    query = parse_question("average discount % by region", columns).query
    assert query is not None and query.measure.column == "Discount %"
