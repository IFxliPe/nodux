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
    wrong = wrong_answers(QUESTIONS)
    assert not wrong, f"{len(wrong)} wrong:\n" + "\n".join(wrong)


@pytest.mark.parametrize("file", sorted({file for file, _, _ in QUESTIONS}))
def test_an_unknown_word_opens_the_builder(file):
    for name, question, _ in QUESTIONS:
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
