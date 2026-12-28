"""Words of Ask: keywords in English, Spanish and French, folded.

A keyword has a role (what it does in a question) and an argument. Words
that change nothing are listed too, as "stop" or "filler": any other word
that Ask does not use opens the builder (services/ask_parser.py). The tables
are explained in docs/ASK.md.
"""

import re
import unicodedata
from dataclasses import dataclass, field
from typing import Literal

Language = Literal["en", "es", "fr"]
LANGUAGES: tuple[Language, ...] = ("en", "es", "fr")

# (role, argument, language, comma-separated phrases). Phrases are folded
# (lower case, no accents). One phrase may belong to several languages.
KEYWORD_TABLE: list[tuple[str, str | None, str, str]] = [
    ("agg", "count", "en", "how many, count, number of, total number of"),
    ("agg", "count", "es", "cuantos, cuantas, numero de, numero total de"),
    ("agg", "count", "fr", "combien, nombre de, nombre total de"),
    ("agg", "sum", "en", "sum, total"),
    ("agg", "sum", "es", "suma, total, totales"),
    ("agg", "sum", "fr", "somme, total, totale, totaux, totales"),
    ("agg", "mean", "en", "average, mean, avg"),
    ("agg", "mean", "es", "promedio, media, medio, medias, medios"),
    ("agg", "mean", "fr", "moyenne, moyen, moyennes, moyens"),
    ("agg", "median", "en", "median"),
    ("agg", "median", "es", "mediana, medianas"),
    ("agg", "median", "fr", "mediane, median, medianes"),
    ("agg", "min", "en", "minimum, min, lowest"),
    ("agg", "min", "es", "minimo, minima, minimos, minimas"),
    ("agg", "min", "fr", "minimum, minimal, minimale"),
    ("agg", "max", "en", "maximum, max, highest"),
    ("agg", "max", "es", "maximo, maxima, maximos, maximas"),
    ("agg", "max", "fr", "maximum, maximal, maximale"),
    ("agg", "distinct", "en", "distinct, unique, different"),
    ("agg", "distinct", "es", "distintos, distintas, unicos, unicas, diferentes"),
    ("agg", "distinct", "fr", "distincts, distinctes, uniques, differents, differentes"),
    ("group", None, "en", "by, per, each, every, for each, for every, by each, per each"),
    ("group", None, "es", "por, cada, por cada, para cada, segun"),
    ("group", None, "fr", "par, chaque, par chaque, pour chaque, selon"),
    ("grain", "day", "en", "day, days"),
    ("grain", "day", "es", "dia, dias"),
    ("grain", "day", "fr", "jour, jours"),
    ("grain", "month", "en", "month, months"),
    ("grain", "month", "es", "mes, meses"),
    ("grain", "month", "fr", "mois"),
    ("grain", "year", "en", "year, years"),
    ("grain", "year", "es", "ano, anos"),
    ("grain", "year", "fr", "annee, annees"),
    ("top", "desc", "en", "top, best"),
    ("top", "desc", "es", "mejores"),
    ("top", "desc", "fr", "meilleurs"),
    ("top", "asc", "en", "bottom, worst"),
    ("top", "asc", "es", "peores"),
    ("top", "asc", "fr", "pires"),
    ("cmp", "gt", "en", "greater than, more than, over, above, >"),
    ("cmp", "gt", "es", "mayor que, mas de"),
    ("cmp", "gt", "fr", "superieur a, plus de"),
    ("cmp", "lt", "en", "less than, under, below, <"),
    ("cmp", "lt", "es", "menor que, menos de"),
    ("cmp", "lt", "fr", "inferieur a, moins de"),
    ("cmp", "gte", "en", "at least, >="),
    ("cmp", "gte", "es", "al menos"),
    ("cmp", "gte", "fr", "au moins"),
    ("cmp", "lte", "en", "at most, <="),
    ("cmp", "lte", "es", "como maximo"),
    ("cmp", "lte", "fr", "au plus"),
    ("between", None, "en", "between"),
    ("between", None, "es", "entre"),
    ("between", None, "fr", "entre"),
    ("ne", None, "en", "not, except, without, excluding, other than, outside, not in, not from"),
    ("ne", None, "es", "sin, excepto, excluyendo, fuera de, salvo, menos"),
    ("ne", None, "fr", "sauf, sans, hors, excluant, en dehors de"),
    ("when", "eq", "en", "during, on"),
    ("when", "eq", "es", "durante"),
    ("when", "eq", "fr", "pendant"),
    ("when", "gte", "en", "since, starting"),
    ("when", "gte", "es", "desde, a partir de"),
    ("when", "gte", "fr", "depuis, a partir de"),
    ("when", "gt", "en", "after"),
    ("when", "gt", "es", "despues de, tras"),
    ("when", "gt", "fr", "apres"),
    ("when", "lt", "en", "before, prior to"),
    ("when", "lt", "es", "antes de"),
    ("when", "lt", "fr", "avant"),
    ("when", "lte", "en", "until, till, up to"),
    ("when", "lte", "es", "hasta"),
    ("when", "lte", "fr", "jusqu a, jusqu au, jusqu en, jusqu"),
    ("intro", None, "en", "in, where, for, with, from, among"),
    ("intro", None, "es", "en, donde, con, para"),
    ("intro", None, "fr", "dans, avec, pour, chez"),
    ("or", None, "en", "or"),
    ("or", None, "es", "o, u"),
    ("or", None, "fr", "ou"),
    ("row", None, "en", "rows, row, records, record, responses, response, respondents, respondent, entries, people"),
    ("row", None, "es", "filas, fila, registros, registro, respuestas, respuesta, personas"),
    ("row", None, "fr", "lignes, ligne, enregistrements, reponses, reponse, personnes"),
    ("stop", None, "en", "the, a, an, of, is, are, what, show, me, and, s"),
    ("stop", None, "es", "el, la, los, las, de, del, que, cual, muestra, y"),
    ("stop", None, "fr", "le, les, des, du, de, quel, quelle, montre, moi, et"),
    ("filler", None, "en", "which, has, have, had, do, does, did, there, that, this, it, its, their, be, was, were"),
    ("filler", None, "en", "all, give, tell, compare, answered, responded, please"),
    ("filler", None, "es", "es, son, fue, hay, tiene, tienen, cuales, dame, muestrame, compara, un, una, lo, su, sus"),
    ("filler", None, "es", "ni, respondieron, por favor"),
    ("filler", None, "fr", "est, sont, ont, il, y a, l, d, un, une, quels, quelles, qui, donne, ni"),
    ("filler", None, "fr", "ont repondu, s il vous plait"),
]

# A word of these roles that is also a label of the file has two readings.
# The other roles are plain words of a sentence and win, as they always did.
YIELDS_TO_LABELS = frozenset({"ne", "or", "when", "filler"})

TOKEN = re.compile(r"\d{4}-\d{2}(?:-\d{2})?(?!\d)|\d+(?:\.\d+)?|[^\W_]+|[<>]=?")


@dataclass
class Keyword:
    role: str
    arg: str | None
    languages: set[str] = field(default_factory=set)


def fold(text: str) -> str:
    decomposed = unicodedata.normalize("NFKD", text)
    return "".join(ch for ch in decomposed if not unicodedata.combining(ch)).lower()


def fold_words(text: str) -> tuple[str, ...]:
    return tuple(TOKEN.findall(fold(text)))


def _build_keywords() -> dict[tuple[str, ...], Keyword]:
    table: dict[tuple[str, ...], Keyword] = {}
    for role, arg, language, phrases in KEYWORD_TABLE:
        for phrase in phrases.split(","):
            words = fold_words(phrase)
            entry = table.setdefault(words, Keyword(role, arg))
            if (entry.role, entry.arg) != (role, arg):
                raise ValueError(f"Keyword {phrase!r} has two meanings")
            entry.languages.add(language)
    return table


KEYWORDS = _build_keywords()


def singular_forms(words: tuple[str, ...]) -> list[tuple[str, ...]]:
    """The span and its singular forms ("countries" -> "country")."""
    last = words[-1]
    forms = [words]
    if len(last) > 3 and last.endswith("ies"):
        forms.append((*words[:-1], last[:-3] + "y"))
    if len(last) > 2 and last.endswith("es"):
        forms.append((*words[:-1], last[:-2]))
    if len(last) > 1 and last.endswith("s"):
        forms.append((*words[:-1], last[:-1]))
    return forms
