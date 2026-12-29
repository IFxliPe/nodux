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
    ("agg", "min", "en", "minimum, min"),
    ("agg", "min", "es", "minimo, minima, minimos, minimas"),
    ("agg", "min", "fr", "minimum, minimal, minimale"),
    ("agg", "max", "en", "maximum, max"),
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
    ("grain", "year", "en", "year, years, years old, year old"),
    ("grain", "year", "es", "ano, anos, anos de edad"),
    ("grain", "year", "fr", "annee, annees, ans"),
    ("top", "desc", "en", "top, best"),
    ("top", "desc", "es", "mejor, mejores"),
    ("top", "desc", "fr", "meilleur, meilleure, meilleurs, meilleures"),
    ("top", "asc", "en", "bottom, worst"),
    ("top", "asc", "es", "peor, peores"),
    ("top", "asc", "fr", "pire, pires"),
    ("super", "desc", "en", "highest, largest, biggest, greatest"),
    ("super", "desc", "es", "mayor, mayores, mas alto, mas alta, mas altos, mas altas, mas grande, mas grandes"),
    ("super", "desc", "fr", "plus haut, plus haute, plus hauts, plus hautes, plus eleve, plus elevee"),
    ("super", "desc", "fr", "plus eleves, plus elevees, plus grand, plus grande, plus grands, plus grandes"),
    ("super", "desc", "fr", "plus fort, plus forte, plus forts, plus fortes"),
    ("super", "asc", "en", "lowest, smallest"),
    ("super", "asc", "es", "menor, menores, mas bajo, mas baja, mas bajos, mas bajas, mas pequeno, mas pequena"),
    ("super", "asc", "fr", "plus bas, plus basse, plus basses, plus faible, plus faibles, plus petit, plus petite"),
    ("common", "desc", "en", "most common, most frequent"),
    ("common", "desc", "es", "mas comun, mas comunes, mas frecuente, mas frecuentes"),
    ("common", "desc", "fr", "plus frequent, plus frequente, plus frequents, plus frequentes, plus courant, plus courante"),
    ("common", "asc", "en", "least common, least frequent"),
    ("common", "asc", "es", "menos comun, menos comunes, menos frecuente, menos frecuentes"),
    ("common", "asc", "fr", "moins frequent, moins frequente, moins frequents, moins frequentes, moins courant"),
    ("most", "desc", "en", "most"),
    ("most", "desc", "es", "mas"),
    ("most", "asc", "en", "fewest, least"),
    ("every", "day", "en", "daily"),
    ("every", "day", "es", "diario, diaria, diarios, diarias"),
    ("every", "day", "fr", "quotidien, quotidienne, quotidiens, quotidiennes"),
    ("every", "month", "en", "monthly"),
    ("every", "month", "es", "mensual, mensuales"),
    ("every", "month", "fr", "mensuel, mensuelle, mensuels, mensuelles"),
    ("every", "year", "en", "yearly, annual"),
    ("every", "year", "es", "anual, anuales"),
    ("every", "year", "fr", "annuel, annuelle, annuels, annuelles"),
    ("age", "gt", "en", "older than"),
    ("age", "gt", "es", "mayor de, mayores de"),
    ("age", "lt", "en", "younger than"),
    ("age", "lt", "es", "menor de, menores de"),
    ("aged", None, "en", "aged"),
    ("to", None, "en", "to"),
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
    ("intro", None, "fr", "dans, avec, pour, chez, de la part de, de la part des, de la part d"),
    ("or", None, "en", "or"),
    ("or", None, "es", "o, u"),
    ("or", None, "fr", "ou"),
    ("row", None, "en", "rows, row, records, record, responses, response, respondents, respondent, entries, people"),
    ("row", None, "es", "filas, fila, registros, registro, respuestas, respuesta, personas, encuestados, encuestadas"),
    ("row", None, "fr", "lignes, ligne, enregistrements, reponses, reponse, personnes, repondants"),
    ("share", "part", "en", "percentage, percentages, percent, pct, proportion, share, fraction"),
    ("share", "part", "es", "porcentaje, porcentajes, por ciento, proporcion"),
    ("share", "part", "fr", "pourcentage, pourcentages, pour cent, proportion, part"),
    ("share", "rate", "en", "rate"),
    ("share", "rate", "es", "tasa"),
    ("share", "rate", "fr", "taux"),
    ("share", "split", "en", "breakdown, distribution, split"),
    ("share", "split", "es", "desglose, distribucion, reparto"),
    ("share", "split", "fr", "repartition, ventilation, distribution"),
    # Two sides (M25), see services/ask_sides.py.
    ("versus", None, "en", "vs, versus, against, compared with, compared to"),
    ("versus", None, "es", "vs, versus, frente a, frente al, contra, comparado con, comparada con, comparados con"),
    ("versus", None, "es", "comparadas con"),
    ("versus", None, "fr", "vs, versus, contre, par rapport a, par rapport au, par rapport aux, compare a, compare au"),
    ("versus", None, "fr", "compare aux, comparee a, compares a, comparees a"),
    ("compare", None, "en", "compare"),
    ("compare", None, "es", "compara, comparar"),
    ("compare", None, "fr", "compare, comparer, comparez"),
    ("change", "both", "en", "change, changed, variation, evolution, difference"),
    ("change", "both", "es", "cambio, variacion, evolucion, diferencia, variacion porcentual, cambio porcentual"),
    ("change", "both", "fr", "change, changement, variation, evolution, difference"),
    ("change", "up", "en", "growth, grow, grew, increase, increased"),
    ("change", "up", "es", "crecimiento, crecio, aumento, subio, crecimiento porcentual, aumento porcentual"),
    ("change", "up", "fr", "croissance, augmentation, augmente, hausse, plus augmente, augmente le plus"),
    ("change", "down", "en", "decrease, decreased, fall, fell, drop, dropped"),
    ("change", "down", "es", "bajo, cayo, caida, caida porcentual"),
    ("change", "down", "fr", "baisse, plus baisse, baisse le plus"),
    ("howmuch", None, "en", "how much, by how much"),
    ("howmuch", None, "es", "cuanto, cuanta"),
    ("howmuch", None, "fr", "de combien"),
    # More verbs of a percentage are in services/ask_share.py; these ones
    # count only with a condition after them ("live in Germany").
    ("verb", None, "en", "who, come, comes, came, live, lives, lived, use, uses, used"),
    ("verb", None, "es", "vive, viven, viene, vienen, usa, usan, esta, estan"),
    ("verb", None, "fr", "vit, vivent, habite, habitent, vient, viennent, utilise, utilisent"),
    ("stop", None, "en", "the, a, an, of, is, are, what, show, me, and, s"),
    ("stop", None, "es", "el, la, los, las, de, del, que, cual, muestra, y"),
    ("stop", None, "fr", "le, les, des, du, de, quel, quelle, montre, moi, et"),
    ("filler", None, "en", "which, has, have, had, do, does, did, there, that, this, it, its, their, be, was, were"),
    ("filler", None, "en", "all, give, tell, answered, responded, please, there are, there is, are there, is there"),
    ("filler", None, "es", "es, son, fue, hay, tiene, tienen, cuales, dame, muestrame, un, una, lo, su, sus"),
    ("filler", None, "es", "ni, respondieron, por favor, que hay"),
    ("filler", None, "fr", "est, sont, ont, il, y a, l, d, un, une, quels, quelles, qui, donne, ni"),
    ("filler", None, "fr", "ont repondu, s il vous plait"),
]

# A word of these roles that is also a label of the file has two readings.
# The other roles are plain words of a sentence and win, as they always did.
YIELDS_TO_LABELS = frozenset(
    "ne or when filler super share verb common most every age aged to versus compare change howmuch".split()
)

# A number with letters stuck to it ("1990s", "10k") is one word, not that number.
TOKEN = re.compile(r"\d{4}-\d{2}(?:-\d{2})?(?!\d)|\d+(?:\.\d+)?(?!['’]?[^\W_])|\d+['’][^\W_]+|[^\W_]+|[<>]=?")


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
