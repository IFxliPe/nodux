"""Rule parser for Ask: question text (English, Spanish, French) -> query draft.

No LLM and nothing is executed. The text is split into words; each word
is matched against keyword tables, the file's own column names (exact,
then difflib at 0.85 for words of 3+ letters) and the labels of category
columns (exact only). The result is a QueryDraft plus a confidence; a
query is returned only when everything needed was understood.
Keyword tables and the confidence rule: docs/ASK.md.
"""

import difflib
import re
import unicodedata
from collections.abc import Sequence
from dataclasses import dataclass, field
from typing import Literal

from pydantic import ValidationError

from app.core.errors import AppError
from app.schemas.ask import AskQuery, QueryDraft
from app.schemas.explore import FilterClause
from app.services.ask_query import DATE_KINDS, MEASURE_KINDS, check_query, settle_grain
from app.services.explore import coarser
from app.services.profiling import value_label
from app.services.typing_rules import ColumnKind, Grain, TypedTable

Language = Literal["en", "es", "fr"]

CONFIDENCE_MIN = 0.6
MAX_QUESTION_CHARS = 300
MAX_VALUES = 200
FUZZY_CUTOFF = 0.85
FUZZY_MIN_LETTERS = 3
MAX_SPAN = 6
LANGUAGES: tuple[Language, ...] = ("en", "es", "fr")

# (role, argument, language, comma-separated phrases). Phrases are folded
# (lower case, no accents). One phrase may belong to several languages.
_TABLE: list[tuple[str, str | None, str, str]] = [
    ("agg", "count", "en", "how many, count, number of"),
    ("agg", "count", "es", "cuantos, cuantas, numero de"),
    ("agg", "count", "fr", "combien, nombre de"),
    ("agg", "sum", "en", "sum, total"),
    ("agg", "sum", "es", "suma, total"),
    ("agg", "sum", "fr", "somme"),
    ("agg", "mean", "en", "average, mean, avg"),
    ("agg", "mean", "es", "promedio, media"),
    ("agg", "mean", "fr", "moyenne, moyen"),
    ("agg", "median", "en", "median"),
    ("agg", "median", "es", "mediana"),
    ("agg", "median", "fr", "mediane"),
    ("agg", "min", "en", "minimum, min, lowest"),
    ("agg", "min", "es", "minimo"),
    ("agg", "min", "fr", "minimum, minimal"),
    ("agg", "max", "en", "maximum, max, highest"),
    ("agg", "max", "es", "maximo"),
    ("agg", "max", "fr", "maximum, maximal"),
    ("agg", "distinct", "en", "distinct, unique, different"),
    ("agg", "distinct", "es", "distintos, unicos"),
    ("agg", "distinct", "fr", "distincts, uniques"),
    ("group", None, "en", "by, per"),
    ("group", None, "es", "por"),
    ("group", None, "fr", "par"),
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
    ("ne", None, "en", "not, except"),
    ("ne", None, "es", "sin, excepto"),
    ("ne", None, "fr", "sauf"),
    ("intro", None, "en", "in, where, for, with"),
    ("intro", None, "es", "en, donde, con, para"),
    ("intro", None, "fr", "dans, ou, avec, pour"),
    ("row", None, "en", "rows, row, records, record, responses, response, respondents, respondent, entries, people"),
    ("row", None, "es", "filas, fila, registros, registro, respuestas, respuesta, personas"),
    ("row", None, "fr", "lignes, ligne, enregistrements, reponses, reponse, personnes"),
    ("stop", None, "en", "the, a, an, of, is, are, what, show, me, and, or, s"),
    ("stop", None, "es", "el, la, los, las, de, del, que, cual, muestra, y, o"),
    ("stop", None, "fr", "le, les, des, du, de, quel, quelle, montre, moi, et"),
]

_TOKEN = re.compile(r"\d{4}-\d{2}-\d{2}|\d+(?:\.\d+)?|[^\W_]+|[<>]=?")
_DATE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_NUMBER = re.compile(r"^\d+(?:\.\d+)?$")


@dataclass(frozen=True)
class AskColumn:
    name: str
    kind: ColumnKind
    values: tuple[str, ...] = ()  # distinct labels, category/boolean only
    finest: Grain = "day"  # year and month columns have no finer period


@dataclass
class ParsedQuestion:
    draft: QueryDraft
    query: AskQuery | None
    confidence: float
    language: Language
    recognised: list[str]
    unknown: list[str]


@dataclass
class _Item:
    role: str  # agg group grain top cmp between ne intro row column value literal unknown
    arg: object
    words: tuple[str, ...]
    upper: bool = False  # unknown word written with a capital (not first word)
    used: bool = False

    @property
    def text(self) -> str:
        return " ".join(self.words)


@dataclass
class _Keyword:
    role: str
    arg: str | None
    languages: set[str] = field(default_factory=set)


def _strip_accents(text: str) -> str:
    decomposed = unicodedata.normalize("NFKD", text)
    return "".join(ch for ch in decomposed if not unicodedata.combining(ch))


def _tokens(text: str) -> list[tuple[str, bool]]:
    """Words of the text, folded, with "was written with a capital"."""
    return [(m.group().lower(), m.group()[:1].isupper()) for m in _TOKEN.finditer(_strip_accents(text))]


def _words(text: str) -> tuple[str, ...]:
    return tuple(word for word, _ in _tokens(text))


def _build_keywords() -> dict[tuple[str, ...], _Keyword]:
    table: dict[tuple[str, ...], _Keyword] = {}
    for role, arg, language, phrases in _TABLE:
        for phrase in phrases.split(","):
            words = _words(phrase)
            entry = table.setdefault(words, _Keyword(role, arg))
            if (entry.role, entry.arg) != (role, arg):
                raise ValueError(f"Keyword {phrase!r} has two meanings")
            entry.languages.add(language)
    return table


KEYWORDS = _build_keywords()


def ask_columns(typed: TypedTable) -> list[AskColumn]:
    columns = []
    for name in typed.frame.columns:
        kind = typed.typing[name].kind
        values: tuple[str, ...] = ()
        if kind in ("category", "boolean"):
            counts = typed.frame[name].dropna().map(lambda v, k=kind: value_label(v, k)).value_counts()
            values = tuple(str(label) for label in counts.index[:MAX_VALUES])
        columns.append(AskColumn(name=str(name), kind=kind, values=values, finest=typed.typing[name].finest))
    return columns


def _singular(words: tuple[str, ...]) -> list[tuple[str, ...]]:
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


class _Matcher:
    def __init__(self, columns: Sequence[AskColumn]) -> None:
        self.columns = {c.name: c for c in columns}
        self.by_words: dict[tuple[str, ...], AskColumn] = {}
        for column in columns:
            self.by_words.setdefault(_words(column.name), column)
        self.by_words.pop((), None)
        self.fuzzy: dict[int, dict[str, AskColumn]] = {}
        for words, column in self.by_words.items():
            self.fuzzy.setdefault(len(words), {})[" ".join(words)] = column
        self.values: dict[tuple[str, ...], list[tuple[str, str]]] = {}
        for column in columns:
            for label in column.values:
                words = _words(label)
                if words:
                    self.values.setdefault(words, []).append((column.name, label))

    def exact(self, span: tuple[str, ...]) -> _Item | None:
        for form in _singular(span):
            if form in self.by_words:
                return _Item("column", self.by_words[form], span)
        if span in KEYWORDS:
            keyword = KEYWORDS[span]
            return _Item(keyword.role, keyword, span)
        if span in self.values:
            matches = self.values[span]
            # A label shared by two columns is ambiguous: never guess.
            return _Item("value", matches[0] if len(matches) == 1 else None, span)
        return None

    def close(self, span: tuple[str, ...]) -> _Item | None:
        letters = sum(ch.isalpha() for word in span for ch in word)
        if letters < FUZZY_MIN_LETTERS or any(_NUMBER.match(w) or _DATE.match(w) for w in span):
            return None
        candidates = self.fuzzy.get(len(span), {})
        found = difflib.get_close_matches(" ".join(span), list(candidates), n=1, cutoff=FUZZY_CUTOFF)
        return _Item("column", candidates[found[0]], span) if found else None


def _scan(tokens: list[tuple[str, bool]], matcher: _Matcher) -> list[_Item]:
    words = tuple(word for word, _ in tokens)
    items: list[_Item] = []
    i = 0
    while i < len(words):
        item = None
        for length in range(min(MAX_SPAN, len(words) - i), 0, -1):
            item = matcher.exact(words[i : i + length])
            if item is not None:
                break
        if item is None:
            for length in range(min(MAX_SPAN, len(words) - i), 0, -1):
                item = matcher.close(words[i : i + length])
                if item is not None:
                    break
        if item is None:
            word, upper = tokens[i]
            if _DATE.match(word) or _NUMBER.match(word):
                item = _Item("literal", word, (word,))
            else:
                item = _Item("unknown", None, (word,), upper=upper and i > 0)
        items.append(item)
        i += len(item.words)
    return items


def _language(items: list[_Item]) -> Language:
    hits = dict.fromkeys(LANGUAGES, 0)
    for item in items:
        if isinstance(item.arg, _Keyword):
            for language in item.arg.languages:
                hits[language] += 1
    best = max(hits.values())
    return next(language for language in LANGUAGES if hits[language] == best)


def _literal_value(item: _Item) -> str | float:
    text = str(item.arg)
    return text if _DATE.match(text) else float(text)


def _is_year(value: str | float) -> bool:
    return isinstance(value, float) and value.is_integer() and 1000 <= value <= 2999


def _arg(item: _Item) -> str | None:
    return item.arg.arg if isinstance(item.arg, _Keyword) else None


class _Assembler:
    """Turn the scanned items (stopwords removed) into a draft."""

    def __init__(self, items: list[_Item], matcher: _Matcher) -> None:
        self.items = items
        self.matcher = matcher
        self.blocked = False
        self.agg: str | None = None
        self.column: str | None = None
        self.group_by: list[str] = []
        self.time_grain: str | None = None
        self.filters: list[FilterClause] = []
        self.sort: str | None = None
        self.limit: int | None = None

    def at(self, k: int) -> _Item | None:
        return self.items[k] if 0 <= k < len(self.items) else None

    def run(self) -> QueryDraft:
        for k, item in enumerate(self.items):
            handler = getattr(self, f"_on_{item.role}", None)
            if handler is not None:
                handler(k, item)
        self._measure()
        self._leftovers()
        return QueryDraft(
            agg=self.agg,
            column=self.column,
            group_by=self.group_by,
            time_grain=self.time_grain,
            filters=self.filters,
            sort=self.sort,
            limit=self.limit,
        )

    # -- one handler per role -------------------------------------------

    def _on_agg(self, k: int, item: _Item) -> None:
        agg = _arg(item)
        if self.agg is not None and self.agg != agg:
            self.blocked = True  # two different aggregations: never guess
        self.agg = self.agg or agg
        item.used = True

    def _on_group(self, k: int, item: _Item) -> None:
        item.used = True
        target = self.at(k + 1)
        if target is None:
            self.blocked = True
        elif target.role == "column":
            target.used = True
            self._group(target.arg.name)
        elif target.role == "grain":
            target.used = True
            dates = [c for c in self.matcher.columns.values() if c.kind in DATE_KINDS]
            if not dates:
                self.blocked = True
                return
            self.time_grain = _arg(target)
            # the first date column that has such a period, else the first one
            fits = [c for c in dates if coarser(c.finest, self.time_grain) == self.time_grain]
            self._group((fits or dates)[0].name)
        elif target.role != "agg":
            self.blocked = True  # "by" followed by something unknown

    def _on_top(self, k: int, item: _Item) -> None:
        item.used = True
        self.sort = _arg(item)
        after, before = self.at(k + 1), self.at(k - 1)
        number = None
        if after is not None and after.role == "literal" and not after.used:
            number = after
        elif before is not None and before.role == "literal" and not before.used:
            number = before
        if number is None:
            return
        number.used = True
        value = _literal_value(number)
        if isinstance(value, float) and value.is_integer() and 1 <= value <= 50:
            self.limit = int(value)
        else:
            self.blocked = True

    def _on_cmp(self, k: int, item: _Item) -> None:
        item.used = True
        literal = self.at(k + 1)
        if literal is None or literal.role != "literal":
            self.blocked = True
            return
        literal.used = True
        value = _literal_value(literal)
        self._filter(k, _arg(item), [value])

    def _on_between(self, k: int, item: _Item) -> None:
        item.used = True
        low, high = self.at(k + 1), self.at(k + 2)
        if low is None or high is None or low.role != "literal" or high.role != "literal":
            self.blocked = True
            return
        low.used = high.used = True
        values = [_literal_value(low), _literal_value(high)]
        if isinstance(values[0], str) != isinstance(values[1], str):
            self.blocked = True
            return
        self._filter(k, "between", values)

    def _on_ne(self, k: int, item: _Item) -> None:
        target = self.at(k + 1)
        if target is None or target.role != "value":
            self.blocked = True  # "not" with nothing we can negate
        item.used = True

    def _on_value(self, k: int, item: _Item) -> None:
        item.used = True
        if item.arg is None:
            self.blocked = True
            return
        column, label = item.arg
        before = self.at(k - 1)
        if before is not None and before.role == "ne":
            self.filters.append(FilterClause(column=column, op="ne", value=label))
            return
        for index, clause in enumerate(self.filters):
            if clause.column == column and clause.op in ("eq", "in"):
                labels = clause.value if isinstance(clause.value, list) else [clause.value]
                self.filters[index] = FilterClause(column=column, op="in", value=[*labels, label])
                return
        self.filters.append(FilterClause(column=column, op="eq", value=label))

    def _on_intro(self, k: int, item: _Item) -> None:
        item.used = True

    def _on_row(self, k: int, item: _Item) -> None:
        item.used = True

    def _on_unknown(self, k: int, item: _Item) -> None:
        before = self.at(k - 1)
        # A word we do not know right after "in", "by", "not"... was meant
        # as a value or a column: answering without it would be wrong.
        if item.upper or (before is not None and before.role in ("intro", "group", "ne")):
            self.blocked = True

    # -- helpers ----------------------------------------------------------

    def _group(self, name: str) -> None:
        if name not in self.group_by:
            self.group_by.append(name)

    def _filter(self, k: int, op: str | None, values: list[str | float]) -> None:
        column = self._filter_column(k, values[0])
        if column is None:
            return
        if self.matcher.columns[column].finest == "year" and all(map(_is_year, values)):
            values = [str(int(value)) for value in values]
        self.filters.append(FilterClause(column=column, op=op, value=values if op == "between" else values[0]))

    def _filter_column(self, k: int, value: str | float) -> str | None:
        """Nearest preceding column that fits the literal, else the first date column."""
        kinds = DATE_KINDS if isinstance(value, str) else MEASURE_KINDS
        for j in range(k - 1, -1, -1):
            item = self.items[j]
            if item.role == "column" and (
                item.arg.kind in kinds or (item.arg.finest == "year" and _is_year(value))
            ):
                item.used = True
                return item.arg.name
        if isinstance(value, str):
            dates = [c for c in self.matcher.columns.values() if c.kind in DATE_KINDS]
            if dates:
                return dates[0].name
        self.blocked = True
        return None

    def _measure(self) -> None:
        free = [(k, item) for k, item in enumerate(self.items) if item.role == "column" and not item.used]
        if self.agg == "count":
            return
        agg_at = next((k for k, item in enumerate(self.items) if item.role == "agg"), -1)
        fits = (lambda c: True) if self.agg == "distinct" else (lambda c: c.kind in MEASURE_KINDS)
        after = [item for k, item in free if k > agg_at and fits(item.arg)]
        before = [item for k, item in free if k < agg_at and fits(item.arg)]
        choice = after[0] if after else (before[-1] if before else None)
        if choice is None and self.agg is not None:
            # e.g. "sum of comment": keep the column for the builder.
            choice = next((item for k, item in free if k > agg_at), None)
        if choice is not None:
            choice.used = True
            self.column = choice.arg.name

    def _leftovers(self) -> None:
        for k, item in enumerate(self.items):
            if item.role != "column" or item.used:
                continue
            item.used = True
            if item.arg.kind in MEASURE_KINDS:
                self.blocked = True  # a second measure: which one?
            else:
                self._group(item.arg.name)
        if self.agg is None and self.group_by and any(i.role == "row" for i in self.items):
            self.agg = "count"  # "respondents by country"


def parse_question(text: str, columns: Sequence[AskColumn]) -> ParsedQuestion:
    matcher = _Matcher(columns)
    scanned = _scan(_tokens(text[:MAX_QUESTION_CHARS]), matcher)
    language = _language(scanned)
    items = [item for item in scanned if item.role != "stop"]

    assembler = _Assembler(items, matcher)
    draft = assembler.run()

    recognised = [i for i in items if i.role not in ("unknown", "literal") or (i.role == "literal" and i.used)]
    unknown = [i for i in items if i not in recognised]
    known_words = sum(len(i.words) for i in recognised)
    unknown_words = sum(len(i.words) for i in unknown)
    names_something = any(i.role in ("column", "row") for i in items) or draft.agg == "count"
    total = known_words + unknown_words
    confidence = round(known_words / total, 4) if names_something and total else 0.0

    query = None
    if not assembler.blocked and not _unknown_literal(unknown) and confidence >= CONFIDENCE_MIN:
        query = _valid_query(draft, matcher)
    if query is not None and draft.time_grain != query.time_grain:
        draft = draft.model_copy(update={"time_grain": query.time_grain})
    return ParsedQuestion(
        draft=draft,
        query=query,
        confidence=confidence,
        language=language,
        recognised=[i.text for i in recognised],
        unknown=[i.text for i in unknown],
    )


def _unknown_literal(unknown: list[_Item]) -> bool:
    """A number or date we did not use was meant as a filter."""
    return any(item.role == "literal" for item in unknown)


def _valid_query(draft: QueryDraft, matcher: _Matcher) -> AskQuery | None:
    try:
        query = settle_grain({name: c.finest for name, c in matcher.columns.items()}, draft.to_query())
        check_query({name: column.kind for name, column in matcher.columns.items()}, query)
    except (ValidationError, AppError):
        return None
    return query
