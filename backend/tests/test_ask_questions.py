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


@pytest.mark.parametrize("file", FILES)
def test_an_unknown_word_opens_the_builder(file):
    for name, question, _ in QUESTIONS:
        if name != file or outcome(file, question) == BUILDER:
            continue
        words = question.split()
        for at in range(len(words) + 1):
            text = " ".join([*words[:at], "zorgly", *words[at:]])
            assert outcome(file, text) == BUILDER, text
