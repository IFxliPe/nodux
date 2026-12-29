"""Rule parser for Ask: question text (English, Spanish, French) -> query draft.

No LLM and nothing is executed. The text is split into words; each word
is matched against the keywords (services/ask_words.py), the file's own
column names (exact, then difflib at 0.85 for words of 3+ letters that start
with the same letter, then part
of a name or another language, services/ask_names.py) and the labels of
category columns (exact, then countries and genders in another language). The result is a QueryDraft; a query
is returned only when every word was used, names rows or is a filler. A word
Ask does not know may change the question ("without Germany"), so it is never
skipped: the guided builder opens instead. Rules: docs/ASK.md.
"""

import difflib
import re
import unicodedata
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date

import pandas as pd
from pydantic import ValidationError

from app.core.errors import AppError
from app.schemas.ask import AskQuery, QueryDraft, ReadAs
from app.schemas.explore import FilterClause
from app.services.ask_names import AskColumn, Names, is_additive, is_gender_name, is_label_word, is_quantity
from app.services.ask_query import DATE_KINDS, MEASURE_KINDS, check_query, settle_grain
from app.services.ask_sides import CompareReader, is_yes_no
from app.services.ask_share import ShareReader, mark_predicate, settle_words
from app.services.ask_time import BareMonth, Moment, Period, TimeRange, is_year, read_time
from app.services.ask_words import (
    KEYWORDS,
    LANGUAGES,
    TOKEN,
    YIELDS_TO_LABELS,
    Keyword,
    Language,
    fold,
    fold_words,
    singular_forms,
)
from app.services.explore import coarser
from app.services.profiling import value_label
from app.services.typing_rules import CODE_LAST_WORDS, CODE_WORDS, Grain, TypedTable, is_code_name

MAX_QUESTION_CHARS = 300
MAX_VALUES = 200
FUZZY_CUTOFF = 0.85
FUZZY_MIN_LETTERS = 3
MAX_SPAN = 6
MAX_AGE = 120
_WITH_WORDS = frozenset({("with",), ("con",), ("avec",)})
_IN_WORDS = frozenset({("in",), ("en",)})
# "Plus de réponses", with rows after it, ranks: it is no comparison.
_MORE_OF = frozenset({("plus", "de"), ("moins", "de")})
# Words that may change nothing: every other word must be used.
NOT_USED_OK = frozenset({"row", "stop", "filler", "verb"})
# Stopwords that lead to a date: "sales of 2025", "ventas de marzo".
_OF_WORDS = frozenset({("of",), ("de",), ("del",), ("du",)})
_LEADS_TO_DATE = frozenset({"intro", "when", "between", "versus", "compare", "change"})
_AND_WORDS = frozenset({("and",), ("y",), ("et",)})
_NUMBER = re.compile(r"^\d+(?:\.\d+)?$")
_THOUSANDS = re.compile(r"^[1-9]\d{0,2}\.\d{3}$")  # "1.000": one, or one thousand in Spanish and French
_SIGNS = (
    (re.compile(r"!=|≠|<>"), " not "),
    (re.compile(r"≥|=>"), " >= "),
    (re.compile(r"≤|=<"), " <= "),
    (re.compile(r"(?<!\w)[-−!~](?=\w)"), " minus "),
)
_PERCENT = re.compile(r"(?<![\d\s])\s*%|^\s*%")  # "over 50 %" is a number


@dataclass
class ParsedQuestion:
    draft: QueryDraft
    query: AskQuery | None
    confidence: float
    language: Language
    recognised: list[str]
    unknown: list[str]
    read_as: list[ReadAs]  # what Ask assumed, shown on the answer


@dataclass(eq=False)  # two equal words are two items
class _Item:
    role: str  # a keyword role (ask_words.py), column, value, literal or unknown
    arg: object
    words: tuple[str, ...]
    used: bool = False  # it changed the query
    read_as: ReadAs | None = None  # not written as in the file
    predicate: bool = False  # after the verb of a percentage: "... are in Germany"
    after_and: bool = False  # "quantity and orders"
    short_id: bool = False  # an identifier named without its code word ("order" for order_id)

    @property
    def text(self) -> str:
        return " ".join(self.words)


def _tokens(text: str, percent_names: bool) -> list[str]:
    """Folded words; "où" (where) is told apart from "ou" (or) before folding.

    A sign that changes the question becomes a word: "!=" is "not", and one
    Ask can't use ("-3", "~Germany") is an unknown word.
    """
    text = unicodedata.normalize("NFC", text)
    for sign, word in _SIGNS:
        text = sign.sub(word, text)
    if not percent_names:
        text = _PERCENT.sub(" percent ", text)
    return list(TOKEN.findall(fold(re.sub(r"\b[oO][ùÙ]\b", "dans", text))))


def _span(series: pd.Series, kind: str) -> tuple[date, date] | None:
    days = series.dropna() if kind in DATE_KINDS else None
    return None if days is None or days.empty else (days.min().date(), days.max().date())


def ask_columns(typed: TypedTable) -> list[AskColumn]:
    columns = []
    for name in typed.frame.columns:
        kind = typed.typing[name].kind
        values: tuple[str, ...] = ()
        if kind in ("category", "boolean"):
            counts = typed.frame[name].dropna().map(lambda v, k=kind: value_label(v, k)).value_counts()
            values = tuple(str(label) for label in counts.index[:MAX_VALUES])
        finest = typed.typing[name].finest
        periods: frozenset[str] = frozenset()
        if kind in DATE_KINDS and finest != "day":
            periods = frozenset(typed.frame[name].dropna().dt.strftime("%Y" if finest == "year" else "%Y-%m"))
        columns.append(AskColumn(str(name), kind, values, finest, _span(typed.frame[name], kind), periods))
    return columns


class _Matcher:
    def __init__(self, columns: Sequence[AskColumn]) -> None:
        self.columns = {c.name: c for c in columns}
        self.names = Names(columns)
        self.by_words: dict[tuple[str, ...], AskColumn] = {}
        for column in columns:
            self.by_words.setdefault(fold_words(column.name), column)
        self.by_words.pop((), None)
        self.fuzzy: dict[int, dict[str, AskColumn]] = {}
        for words, column in self.by_words.items():
            self.fuzzy.setdefault(len(words), {})[" ".join(words)] = column
        self.values: dict[tuple[str, ...], list[tuple[str, str]]] = {}
        for column in columns:
            for label in column.values:
                words = fold_words(label)
                if words:
                    self.values.setdefault(words, []).append((column.name, label))

    def exact(self, span: tuple[str, ...]) -> _Item | None:
        for form in singular_forms(span):
            if form in self.by_words:
                return _Item("column", self.by_words[form], span)
        keyword, matches = KEYWORDS.get(span), self.values.get(span)
        if keyword is not None and keyword.role == "verb" and matches is not None and is_label_word(span):
            keyword = None  # "USA": the country, not the Spanish verb
        if keyword is not None and (matches is None or keyword.role not in YIELDS_TO_LABELS):
            return _Item(keyword.role, keyword, span)
        if matches is not None:
            # A label shared by two columns, or that is also a keyword, has
            # two readings: never guess.
            return _Item("value", matches[0] if len(matches) == 1 and keyword is None else None, span)
        return None

    def close(self, span: tuple[str, ...]) -> _Item | None:
        letters = sum(ch.isalpha() for word in span for ch in word)
        if letters < FUZZY_MIN_LETTERS or any(w[0].isdigit() for w in span):
            return None
        # A typing error seldom changes a first letter; "unsubscribed" and "dissatisfaction" do.
        candidates = {
            name: column for name, column in self.fuzzy.get(len(span), {}).items()
            if [word[0] for word in name.split()] == [word[0] for word in span]
        }  # fmt: skip
        found = difflib.get_close_matches(" ".join(span), list(candidates), n=1, cutoff=FUZZY_CUTOFF)
        if not found:
            return None
        column = candidates[found[0]]
        # "customer" is close to CustomerID, but names it without "id"
        short_id = is_code_name(column.name) and CODE_WORDS.union(CODE_LAST_WORDS).isdisjoint(span)
        return self._column(span, column.name, short_id) if short_id else _Item("column", column, span)

    def _column(self, span: tuple[str, ...], name: str, short_id: bool) -> _Item:
        note = ReadAs(code="column", words=" ".join(span), value=name)
        return _Item("column", self.columns[name], span, read_as=note, short_id=short_id)

    def named(self, span: tuple[str, ...]) -> _Item | None:
        """Part of a name or another language; "unknown" when two columns fit."""
        match = self.names.column(span)
        if match is None:
            return None
        return self._column(span, match.column, match.short_id) if match.column else _Item("unknown", None, span)

    def translated_label(self, span: tuple[str, ...]) -> _Item | None:
        found = self.names.label(span)
        if found is None:
            return None
        return _Item("value", found, span, read_as=ReadAs(code="label", words=" ".join(span), value=found[1]))

    def _time(self, words: tuple[str, ...], at: int, led: bool) -> _Item | None:
        found = read_time(words, at, led)
        if found is not None and found[1] == 1 and is_year(words[at]) and _is_between(words[:at]):
            return None  # "between 1000 and 2000": years or values, see _years_column
        return None if found is None else _Item("period", found[0], words[at : at + found[1]])

    def read(self, words: tuple[str, ...], at: int, led: bool) -> _Item | None:
        """The longest reading at this position, the file's own words first."""
        spans = [words[at : at + length] for length in range(min(MAX_SPAN, len(words) - at), 0, -1)]
        exact = next(filter(None, map(self.exact, spans)), None)
        if exact is None or exact.role not in ("column", "value"):
            period = self._time(words, at, led)
            if period is not None and (exact is None or len(period.words) > len(exact.words)):
                return period
            longer = [span for span in spans if len(span) > (len(exact.words) if exact else 1)]
            named = next(filter(None, map(self.named, longer)), None)
            if named is not None:
                return named  # "gasto mensual"
        if exact is not None and exact.role == "verb":  # "usa" is a verb in Spanish and also a country
            return self.translated_label(exact.words) or exact
        if exact is not None:
            return exact
        ways = (self.close, self.translated_label, self.named)
        return next((item for way in ways for item in map(way, spans) if item is not None), None)


def _is_between(before: tuple[str, ...]) -> bool:
    keyword = KEYWORDS.get(before[-1:])
    return keyword is not None and keyword.role == "between"


def _leads_to_date(items: list[_Item]) -> bool:
    """Whether a bare year or month may follow: "in", "since", "of", a date column."""
    if items and items[-1].role == "stop" and items[-1].words in _OF_WORDS:
        return True
    said = [item for item in items if item.role not in ("stop", "filler", "verb")][-2:]
    if not said:
        return False
    if said[-1].role == "period":  # "between March and May", "compare 2024 and 2025"
        listed = items[-1].words in _AND_WORDS and any(item.role in ("compare", "change") for item in items)
        return listed or (len(said) == 2 and said[0].role == "between")
    return said[-1].role in _LEADS_TO_DATE or (said[-1].role == "column" and said[-1].arg.kind in DATE_KINDS)


def _is_before_versus(words: tuple[str, ...], at: int) -> bool:
    """"2025 vs 2024", "May vs June 2026": the first side is a date too."""
    spans = (words[at + 1 : at + 1 + length] for length in range(1, 4))
    return any((keyword := KEYWORDS.get(span)) is not None and keyword.role == "versus" for span in spans)


def _is_set_phrase(before: _Item, row: _Item) -> bool:
    """"En ligne" (online), "in response": one row after "in" does not name the rows."""
    return before.words in _IN_WORDS and row.words[-1] != "people" and not row.words[-1].endswith("s")


def _scan(tokens: list[str], matcher: _Matcher) -> list[_Item]:
    words = tuple(tokens)
    items: list[_Item] = []
    i = 0
    while i < len(words):
        item = matcher.read(words, i, _leads_to_date(items) or _is_before_versus(words, i))
        if item is None:
            word = words[i]
            is_number = _NUMBER.match(word) and not _THOUSANDS.match(word)
            item = _Item("literal" if is_number else "unknown", word, (word,))
        if item.role == "row" and items and _is_set_phrase(items[-1], item):
            item = _Item("unknown", " ".join(item.words), item.words)
        items.append(item)
        i += len(item.words)
    return items


def _language(items: list[_Item]) -> Language:
    hits = dict.fromkeys(LANGUAGES, 0)
    for item in items:
        if isinstance(item.arg, Keyword):
            for language in item.arg.languages:
                hits[language] += 1
    best = max(hits.values())
    return next(language for language in LANGUAGES if hits[language] == best)


def _literal_value(item: _Item) -> float:
    return float(str(item.arg))


def _is_year(value: float) -> bool:
    return value.is_integer() and is_year(str(int(value)))


def _grain(value: str) -> Grain:
    return {4: "year", 7: "month"}.get(len(value), "day")


def _months(span: tuple[date, date], month: int) -> list[str]:
    """Each time this month comes between the first and the last day."""
    first, last = span
    return [
        f"{year}-{month:02d}"
        for year in range(first.year, last.year + 1)
        if (first.year, first.month) <= (year, month) <= (last.year, last.month)
    ]


def _arg(item: _Item) -> str | None:
    return item.arg.arg if isinstance(item.arg, Keyword) else None


class _Assembler(ShareReader, CompareReader):
    """Turn the scanned items (stopwords and fillers removed) into a draft.

    Each handler marks what it used; `blocked` means a word can be read in two
    ways or fits nothing.
    """

    def __init__(self, items: list[_Item], matcher: _Matcher) -> None:
        self.items = items
        self.matcher = matcher
        self.blocked = False
        self.agg: str | None = None
        self.column: str | None = None
        self.group_by: list[str] = []
        self.time_grain: str | None = None
        self.filters: list[FilterClause] = []
        self.places: list[list[int]] = []  # the items each filter comes from
        self.sort: str | None = None
        self.limit: int | None = None
        self.read_as: list[ReadAs] = []
        self.super: str | None = None  # "highest"/"lowest": an order, a rank or a maximum
        self.ranked = False  # "which country has the most ...": groups in order of the measure

    def at(self, k: int) -> _Item | None:
        return self.items[k] if 0 <= k < len(self.items) else None

    def run(self) -> QueryDraft:
        self._start_compare()
        for k, item in enumerate(self.items):
            handler = getattr(self, f"_on_{item.role}", None)
            if handler is not None:
                handler(k, item)
                self.places += [[k] for _ in self.filters[len(self.places) :]]
        share = next((k for k, item in enumerate(self.items) if item.role == "share"), None)
        if self.comparing:
            self._read_compare()
        elif share is not None:
            self._read_share(share)
            self._check()
        else:
            self._highest()
            self._measure()
            self._leftovers()
            self._check()
            self._default_agg()
            self._check_agg()
        return QueryDraft(
            agg=self.agg,
            column=self.column,
            group_by=self.group_by,
            time_grain=self.time_grain,
            filters=self.filters,
            sort=self.sort,
            limit=self.limit,
            share=self.share,
            compare=self.compare,
        )

    # -- one handler per role -------------------------------------------

    def _on_agg(self, k: int, item: _Item) -> None:
        item.used = True
        agg = _arg(item)
        if agg == "count":
            after = self.at(k + 1)
            if after is not None and _arg(after) == "distinct":
                return  # "how many different countries"
            counted = self._counted(k + 1)
            if counted is not None and self._count_of(counted):
                return
        if self.agg is not None and self.agg != agg:
            self.blocked = True  # two different aggregations: never guess
        self.agg = self.agg or agg

    def _counted(self, k: int) -> _Item | None:
        """The column a counting word asks for, after its labels ("how many Electronics orders")."""
        while (item := self.at(k)) is not None:
            if item.role == "column" and item.arg.kind != "boolean":
                return item
            if item.role not in ("value", "column"):
                return None
            k += 1
        return None

    def _count_of(self, target: _Item) -> bool:
        """"How many countries" counts different values, not rows."""
        column = target.arg
        if column.kind == "boolean":
            return False  # the rows with yes, see _leftovers
        target.used = True
        if self.comparing and self.column == column.name:
            return True  # "how many orders in June vs how many orders in May"
        if self.agg is None and column.kind in MEASURE_KINDS and is_quantity(column.name):
            self.agg, self.column = "sum", column.name  # "how many units"
            return True
        if self.agg is not None or not (
            column.kind in ("category", "id") or (column.kind == "text" and is_code_name(column.name))
        ):
            self.blocked = True
            return False
        self.agg, self.column = "distinct", column.name
        return True

    def _on_group(self, k: int, item: _Item) -> None:
        target = self.at(k + 1)
        item.used = target is not None
        if target is None:
            return
        elif target.role == "column":
            if target.arg.kind in MEASURE_KINDS and any(i.role == "top" for i in self.items):
                return  # "top 5 products by quantity": the measure
            if target.arg.kind in MEASURE_KINDS and self.comparing:
                return  # "compare women and men by nps": the measure too
            target.used = True
            self._group(target.arg.name)
        elif target.role == "grain":
            target.used = True
            self._group_by_time(_arg(target))
        elif target.role == "change" and any(i.role == "top" for i in self.items):
            return  # "top 3 products by growth in quantity"
        elif target.role not in ("agg", "super", "share"):
            self.blocked = True  # "by" followed by nothing to group by

    def _group_by_time(self, grain: Grain) -> None:
        dates = [c for c in self.matcher.columns.values() if c.kind in DATE_KINDS]
        if not dates or self.time_grain not in (None, grain):
            self.blocked = True
            return
        self.time_grain = grain
        # the first date column that has such a period, else the first one
        fits = [c for c in dates if coarser(c.finest, grain) == grain]
        self._group((fits or dates)[0].name)

    def _on_every(self, k: int, item: _Item) -> None:
        """"Daily quantity"."""
        item.used = True
        self._group_by_time(_arg(item))

    def _on_super(self, k: int, item: _Item) -> None:
        item.used = True
        if self.super not in (None, _arg(item)):
            self.blocked = True
        self.super = _arg(item)

    def _on_common(self, k: int, item: _Item) -> None:
        """"Most common channel"."""
        item.used = True
        self._rank_by_count(_arg(item))

    def _on_most(self, k: int, item: _Item) -> None:
        if self.comparing:
            return  # "grew the most", see ask_sides.py
        item.used = self._most(k, _arg(item))

    def _most(self, k: int, order: str) -> bool:
        """"The most respondents", "the most customers", "the most quantity"."""
        target = self.at(k + 1)
        if target is not None and target.role == "column" and target.arg.kind == "boolean":
            target = self.at(k + 2)  # "the most subscribed people"
        if target is None:
            return False
        if target.role == "row":
            self._rank_by_count(order)
            return True
        if target.role != "column":
            return False
        if target.arg.kind in MEASURE_KINDS:
            if not is_additive(target.arg.name):
                return False
        elif not self._count_of(target):
            return False
        self._rank(order)
        return True

    def _rank_by_count(self, order: str) -> None:
        if self.agg not in (None, "count"):
            self.blocked = True
        self.agg = "count"
        self._rank(order)

    def _rank(self, order: str) -> None:
        if self.sort not in (None, order):
            self.blocked = True
        self.sort, self.ranked = order, True

    def _highest(self) -> None:
        """What "highest" is: the order of another aggregation, a rank of groups
        ("which country has the highest ...") or the maximum."""
        if self.super is None:
            return
        if self.agg is not None:
            if self.sort not in (None, self.super):
                self.blocked = True
            self.sort = self.super
            self.ranked = bool(self._free_dimensions())
        elif self._free_dimensions():
            self._rank(self.super)
        else:
            self.agg = "max" if self.super == "desc" else "min"

    def _free_dimensions(self) -> list[_Item]:
        return [
            item
            for item in self.items
            if item.role == "column" and not item.used and item.arg.kind not in (*MEASURE_KINDS, "boolean")
        ]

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
        if value.is_integer() and 1 <= value <= 50:
            self.limit = int(value)
        else:
            self.blocked = True

    def _on_cmp(self, k: int, item: _Item) -> None:
        item.used = True
        literal = self.at(k + 1)
        if literal is not None and literal.role in ("row", "column") and item.words in _MORE_OF:
            item.used = self._most(k, "desc" if _arg(item) == "gt" else "asc")
            return
        if literal is not None and literal.role == "literal" and self._is_age(k, k + 1):
            self._age_filter(k, _arg(item), [literal], item.text)
            return
        if literal is not None and literal.role == "period":
            self._time_filter(k, _arg(item), literal)
            return
        if literal is None or literal.role != "literal":
            self.blocked = True
            return
        literal.used = True
        value = _literal_value(literal)
        self._filter(k, _arg(item), [value])

    def _on_between(self, k: int, item: _Item) -> None:
        item.used = True
        low, high = self.at(k + 1), self.at(k + 2)
        if self.comparing and low is not None and (low.role in ("value", "ne") or is_yes_no(low)):
            return  # "difference between women and men": the two sides
        if low is not None and low.role == "value":
            self._compare_values(k)
            return
        if low is not None and high is not None and low.role == high.role == "period":
            self._time_between(k, low, high)
            return
        if low is None or high is None or low.role != "literal" or high.role != "literal":
            self.blocked = True
            return
        if self._is_age(k, k + 2):
            self._age_filter(k, "between", [low, high])
            return
        low.used = high.used = True
        values = [_literal_value(low), _literal_value(high)]
        years = self._years_column(k, values)
        if years is not None:
            texts = sorted(str(int(value)) for value in values)
            if self.comparing and self.two_ends:
                self._add_ends(years, *(Period(text, text) for text in texts))
                return
            self.filters.append(FilterClause(column=years, op="between", value=texts))
            return
        self._filter(k, "between", values)

    def _years_column(self, k: int, values: list[float]) -> str | None:
        """"Average lifeExp between 1980 and 2000": two years, when the only
        number column is the measure and the file has those years."""
        if not all(map(_is_year, values)):
            return None
        numbers = [i for i in self.items if i.role == "column" and i.arg.kind in MEASURE_KINDS]
        counts = self.agg == "count" or (self.agg is None and any(i.role == "row" for i in self.items))
        if len(numbers) != 1 or counts:
            return None
        column = self._date_column(k, "year")
        if column is None or self._names_column(k, column.name):
            return column.name if column is not None else None
        span = column.span
        inside = span is not None and span[0].year <= min(values) and max(values) <= span[1].year
        return column.name if inside else None

    def _names_column(self, k: int, name: str) -> bool:
        before = self.at(k - 1)
        return before is not None and before.role == "column" and before.arg.name == name

    def _compare_values(self, k: int) -> None:
        """"Between Germany and France": both labels, side by side."""
        labels = self._run_of_values(k + 1)
        if len(labels) < 2 or len({label.arg and label.arg[0] for label in labels}) > 1 or labels[0].arg is None:
            self.blocked = True
            return
        self._group(labels[0].arg[0])  # the filter comes from _on_value

    def _run_of_values(self, k: int) -> list[_Item]:
        """The labels that follow each other from k on ("Canada, Germany or Mexico")."""
        found: list[_Item] = []
        while (item := self.at(k)) is not None and item.role in ("value", "or"):
            if item.role == "value":
                found.append(item)
            k += 1
        return found

    # -- age ----------------------------------------------------------------

    def _on_age(self, k: int, item: _Item) -> None:
        literal = self.at(k + 1)
        if literal is not None and literal.role == "literal":
            item.used = True
            self._age_filter(k, _arg(item), [literal], item.text)

    def _on_literal(self, k: int, item: _Item) -> None:
        """"Aged 18 to 30", "de 18 a 30 ans"."""
        other = k + 1
        to = self.at(other)
        if to is not None and to.role == "to":
            other += 1
        high = self.at(other)
        if item.used or high is None or high.role != "literal" or not self._is_age(k, other):
            return
        if other > k + 1:
            to.used = True
        elif not self._years_follow(other) and self.items[k - 1].role != "aged":
            return  # two numbers in a row are no range
        self._age_filter(k, "between", [item, high])

    def _on_aged(self, k: int, item: _Item) -> None:
        after = self.at(k + 1)
        item.used = after is not None and after.role in ("literal", "cmp", "between")

    def _is_age(self, k: int, last: int) -> bool:
        """Whether the numbers from k to last are ages: "years" after them, or people before."""
        before = self.at(k - 1)
        if self._years_follow(last):
            return True
        if before is None:
            return False
        is_gender = before.role == "value" and before.arg is not None and is_gender_name(before.arg[0])
        return is_gender or before.role in ("row", "aged", "share")

    def _years_follow(self, k: int) -> bool:
        after = self.at(k + 1)
        return after is not None and after.role == "grain" and _arg(after) == "year"

    def _age_filter(self, k: int, op: str | None, numbers: list[_Item], word: str = "") -> None:
        for number in numbers:
            number.used = True
        last = self.items.index(numbers[-1])
        if self._years_follow(last):
            self.items[last + 1].used = True
        values = [_literal_value(number) for number in numbers]
        match = self.matcher.names.column(("age",))
        column = self.matcher.columns.get(match.column) if match is not None and match.column else None
        if column is None or column.kind not in MEASURE_KINDS or max(values) > MAX_AGE:
            self.blocked = True
            return
        if self._names_column(k, column.name):
            self.items[k - 1].used = True
        else:
            words = f"{word} {numbers[0].text}" if word else "-".join(number.text for number in numbers)
            self.read_as.append(ReadAs(code="age", words=words, value=column.name))
        self.filters.append(FilterClause(column=column.name, op=op, value=values if op == "between" else values[0]))

    # -- labels ---------------------------------------------------------------

    def _on_ne(self, k: int, item: _Item) -> None:
        after = self.at(k + 1)
        if item.words == ("menos",) and after is not None and after.role in ("row", "column"):
            item.used = self._most(k, "asc")  # "menos respuestas"
            if item.used:
                return
        start = k + 1
        while (target := self.at(start)) is not None and target.role in ("intro", "row"):
            start += 1  # "except in Canada", "excluding people from Canada"
        if target is not None and target.role == "column" and target.arg.kind == "boolean":
            item.used = target.used = True
            self.filters.append(FilterClause(column=target.arg.name, op="eq", value="false"))
            return
        labels = self._run_of_values(start)
        if not labels or any(label.arg is None for label in labels):
            return  # nothing we can exclude: the word stays unused
        item.used = True
        self._named_by_column(k, labels[0].arg[0])
        for label in labels:
            label.used = True
            column, value = label.arg
            self._keep_or_exclude("ne", column)
            if column != labels[0].arg[0]:
                self.blocked = True
            self.filters.append(FilterClause(column=column, op="ne", value=value))

    def _on_value(self, k: int, item: _Item) -> None:
        if item.used or item.arg is None:
            return  # excluded already, or a label with two readings
        item.used = True
        column, label = item.arg
        self._named_by_column(k, column)
        self._keep_or_exclude("eq", column)
        if self.comparing:  # each label may be a side
            self.filters.append(FilterClause(column=column, op="eq", value=label))
            return
        for index, clause in enumerate(self.filters):
            if clause.column == column and clause.op in ("eq", "in"):
                labels = clause.value if isinstance(clause.value, list) else [clause.value]
                if label not in labels:
                    self.filters[index] = FilterClause(column=column, op="in", value=[*labels, label])
                    self.places[index].append(k)
                return
        self.filters.append(FilterClause(column=column, op="eq", value=label))

    def _named_by_column(self, k: int, column: str) -> None:
        """"country Canada", "where country is not Canada": the column names the filter."""
        if self._names_column(k, column):
            self.items[k - 1].used = True

    def _keep_or_exclude(self, op: str, column: str) -> None:
        """Keeping some labels of a column and excluding others: never guess."""
        others = ("eq", "in") if op == "ne" else ("ne",)
        if any(clause.column == column and clause.op in others for clause in self.filters):
            self.blocked = True

    def _on_or(self, k: int, item: _Item) -> None:
        """Only between labels of one column; anywhere else "or" is not "and"."""
        before, after = self.at(k - 1), self.at(k + 1)
        if before is None or after is None or before.role != "value" or after.role != "value":
            return
        if before.arg is not None and after.arg is not None and before.arg[0] == after.arg[0]:
            item.used = True

    def _on_intro(self, k: int, item: _Item) -> None:
        item.used = self.at(k + 1) is not None

    def _on_when(self, k: int, item: _Item) -> None:
        target = self.at(k + 1)
        if target is not None and target.role == "intro":
            target = self.at(k + 2)  # "starting in March"
        if target is not None and target.role == "period":
            item.used = True
            self._time_filter(k, _arg(item), target)

    def _on_period(self, k: int, item: _Item) -> None:
        if item.used:
            return
        before = self.at(k - 1)
        led = before is not None and before.role == "intro"
        since = led and before.words == ("from",)
        self._time_filter(k - 1 if led else k, "gte" if since else "eq", item)

    # -- dates --------------------------------------------------------------

    def _date_column(self, k: int, grain: Grain) -> AskColumn | None:
        """The date column named right before k, else the first with such periods."""
        before = self.at(k - 1)
        if before is not None and before.role == "column" and before.arg.kind in DATE_KINDS:
            before.used = True
            dates = [before.arg]
        else:
            dates = [c for c in self.matcher.columns.values() if c.kind in DATE_KINDS]
        return next((c for c in dates if coarser(c.finest, grain) == grain), None)

    def _time_filter(self, k: int, op: str | None, item: _Item) -> None:
        """A period after a time word; k is where the phrase starts."""
        item.used = True
        found = item.arg
        if isinstance(found, TimeRange):
            if op in ("eq", "gte"):
                self._time_between(k, found.first, found.last)
            else:
                self.blocked = True
            return
        column = self._date_column(k, "month" if isinstance(found, BareMonth) else _grain(found.first))
        period = self._settle(column, found) if column is not None else None
        if column is None or period is None or not self._year_makes_sense(k, column, period):
            self.blocked = True
            return
        if op == "eq" and self.comparing:
            self._add_moment(column.name, period)
        elif op == "eq":
            same = period.first == period.last
            self._add_period(column, "eq" if same else "between", period.first if same else [period.first, period.last])
        else:
            self._add_period(column, op, period.first if op in ("gte", "lt") else period.last)

    def _time_between(self, k: int, low: _Item | Moment, high: _Item | Moment) -> None:
        moments = []
        for side in (low, high):
            if isinstance(side, _Item):
                side.used = True
                side = side.arg
            moments.append(side)
        first, last = moments
        if isinstance(first, TimeRange) or isinstance(last, TimeRange):
            self.blocked = True
            return
        if isinstance(first, BareMonth) and isinstance(last, Period):
            first = self._month_before(first, last)
        grains = ["month" if isinstance(m, BareMonth) else _grain(m.first) for m in (first, last)]
        column = self._date_column(k, min(grains, key=("day", "month", "year").index))
        written = isinstance(first, Period) and isinstance(moments[0], Period) and isinstance(last, Period)
        first, last = (self._settle(column, m) if column is not None else None for m in (first, last))
        if self.comparing and self.two_ends and first is not None and last is not None:
            if first.first > last.first and not written:
                self.blocked = True  # "from November to February": of which years?
            self._add_ends(column.name, first, last)
            return
        if first is None or last is None or first.first[: len(last.last)] > last.last:
            self.blocked = True
            return
        self._add_period(column, "between", [first.first, last.last])

    @staticmethod
    def _month_before(month: BareMonth, last: Period) -> Moment:
        """"January to March 2025", "November to February 2025": the nearest one before."""
        if _grain(last.last) == "year":
            return month
        year, end = int(last.last[:4]), int(last.last[5:7])
        value = f"{year if month.month <= end else year - 1}-{month.month:02d}"
        return Period(value, value)

    def _settle(self, column: AskColumn, moment: Moment) -> Period | None:
        """A month without a year takes the year of the file, when there is only one."""
        if isinstance(moment, Period):
            return moment
        months = _months(column.span, moment.month) if column.span is not None else []
        if len(months) != 1:
            return None
        self.read_as.append(ReadAs(code="month", words=moment.word, value=months[0]))
        return Period(months[0], months[0])

    def _year_makes_sense(self, k: int, column: AskColumn, period: Period) -> bool:
        """"A price of 2000" is not a year the file never saw; "in 2000" is asked as one."""
        item = self.at(k)
        if item is None or item.role != "period" or _grain(period.first) != "year" or column.span is None:
            return True
        return column.span[0].year <= int(period.first) <= column.span[1].year

    def _add_period(self, column: AskColumn, op: str | None, value: str | list[str]) -> None:
        """Two periods that are not one range ("in May and June") would leave no rows."""
        mine = [clause for clause in self.filters if clause.column == column.name]
        if self.comparing:
            mine = []  # two periods may be the two sides, see ask_sides.py
        if mine and (op in ("eq", "between") or any(clause.op in ("eq", "between") for clause in mine)):
            self.blocked = True
        self.filters.append(FilterClause(column=column.name, op=op, value=value))

    # -- helpers ----------------------------------------------------------

    def _add(self, k: int, clause: FilterClause) -> None:
        self.filters.append(clause)
        self.places.append([k])

    def _group(self, name: str) -> None:
        if name not in self.group_by:
            self.group_by.append(name)

    def _filter(self, k: int, op: str | None, values: list[float]) -> None:
        column = self._filter_column(k, values[0])
        if column is None:
            return
        if self.matcher.columns[column].finest == "year" and all(map(_is_year, values)):
            values = [str(int(value)) for value in values]
        self.filters.append(FilterClause(column=column, op=op, value=values if op == "between" else values[0]))

    def _filter_column(self, k: int, value: float) -> str | None:
        """Nearest preceding number column, or year column for a year."""
        for j in range(k - 1, -1, -1):
            item = self.items[j]
            if item.role == "column" and (
                item.arg.kind in MEASURE_KINDS or (item.arg.finest == "year" and _is_year(value))
            ):
                item.used = True
                return item.arg.name
        self.blocked = True
        return None

    def _measure(self) -> None:
        free = [(k, item) for k, item in enumerate(self.items) if item.role == "column" and not item.used]
        if self.agg == "count" or self.column is not None:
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
        dimensions = self._free_dimensions()
        counts = self.agg == "count" and not self.ranked and any(item.role == "agg" for item in self.items)
        if counts and dimensions and not any(item.role == "row" for item in self.items):
            self.blocked = True  # "how many without Electronics orders": rows, or orders?
        if self.ranked and (self.group_by or not dimensions):
            self.blocked = True  # "... by channel": one winner per channel?
        if self._two_measures():
            self.blocked = True
        for item in self.items:
            if item.role != "column" or item.used:
                continue
            item.used = True
            if item.arg.kind in MEASURE_KINDS:
                self.blocked = True  # a second measure: which one?
            elif item.arg.kind == "boolean" and (self.sort is None or dimensions):
                if any(clause.column == item.arg.name for clause in self.filters):
                    self.blocked = True  # "subscribed and not subscribed"
                self.filters.append(FilterClause(column=item.arg.name, op="eq", value="true"))
            else:
                self._group(item.arg.name)

    def _two_measures(self) -> bool:
        """"Quantity and orders by category": two figures were asked."""
        for item, after in zip(self.items, self.items[1:], strict=False):
            if after.after_and and item.role == after.role == "column":
                pair = (item, after) if after.short_id else (after, item)
                if pair[0].arg.name == self.column and pair[1].short_id and not pair[1].used:
                    return True
        return False

    def _check(self) -> None:
        by_date = any(self.matcher.columns[name].kind in DATE_KINDS for name in self.group_by)
        if self.sort is not None and (not self.group_by or by_date):
            self.blocked = True  # "top" of nothing, or of a line in date order
        if any(not item.used and item.role not in NOT_USED_OK for item in self.items):
            self.blocked = True

    def _default_agg(self) -> None:
        """No "average" or "total" in the question: the answer says which one it took."""
        if self.agg is not None or self.blocked:
            return
        if self.column is not None and self._people_with():
            self.blocked = True  # "people with nps": how many gave one, or their average?
        elif self.column is not None:
            self.agg = "sum" if is_additive(self.column) else "mean"
            self.read_as.append(ReadAs(code="agg", words="", value=self.agg))
        elif (self.group_by or self.filters) and any(i.role == "row" for i in self.items):
            self.agg = "count"  # "respondents by country"

    def _people_with(self) -> bool:
        for row, intro, column in zip(self.items, self.items[1:], self.items[2:], strict=False):
            if row.role == "row" and intro.words in _WITH_WORDS and column.role == "column":
                return column.arg.name == self.column
        return False

    def _check_agg(self) -> None:
        if self.agg == "distinct" and self.column in self.group_by:
            self.blocked = True
        if self.agg in ("mean", "median") and any(
            item.short_id and item.arg.name in self.group_by for item in self.items
        ):
            self.blocked = True  # "average per order": of its rows, or of the orders?
        every = any(item.role == "every" for item in self.items)
        if self.agg in ("mean", "median") and every and self.column is not None and is_additive(self.column):
            self.blocked = True  # "average daily quantity": of the rows, or of the days?


def _without_compare(items: list[_Item], matcher: _Matcher) -> tuple[_Assembler, QueryDraft]:
    """"Compare satisfaction by country": the word changes nothing, unless it
    asks for a side that is not there."""
    for item in items:
        item.used = item.role == "compare"
    assembler = _Assembler([item for item in items if item.role != "compare"], matcher)
    draft = assembler.run()
    if draft.share is not None:
        clauses = [*draft.filters, *draft.share.part]
        two = any(isinstance(clause.value, list) for clause in clauses)  # "women and men": all of them
    else:
        two = not draft.group_by and any(clause.op == "eq" for clause in draft.filters)
    if two:
        assembler.blocked = True
    return assembler, draft


def parse_question(text: str, columns: Sequence[AskColumn]) -> ParsedQuestion:
    matcher = _Matcher(columns)
    scanned = _scan(_tokens(text[:MAX_QUESTION_CHARS], any("%" in c.name for c in columns)), matcher)
    language = _language(scanned)
    settle_words(scanned, matcher)
    mark_predicate(scanned)
    for before, item in zip(scanned, scanned[1:], strict=False):
        item.after_and = before.words in _AND_WORDS
    items = [item for item in scanned if item.role not in ("stop", "filler", "verb")]

    assembler = _Assembler(items, matcher)
    draft = assembler.run()
    if assembler.plain:
        assembler, draft = _without_compare(items, matcher)

    recognised = [i for i in items if i.role not in ("unknown", "literal") or (i.role == "literal" and i.used)]
    unknown = [i for i in items if i not in recognised]
    known_words = sum(len(i.words) for i in recognised)
    unknown_words = sum(len(i.words) for i in unknown)
    names_something = any(i.role in ("column", "row") for i in items) or draft.agg == "count"
    total = known_words + unknown_words
    confidence = round(known_words / total, 4) if names_something and total else 0.0

    query = None
    if not assembler.blocked and confidence > 0:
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
        read_as=[i.read_as for i in items if i.read_as is not None] + assembler.read_as,
    )


def _valid_query(draft: QueryDraft, matcher: _Matcher) -> AskQuery | None:
    try:
        query = settle_grain({name: c.finest for name, c in matcher.columns.items()}, draft.to_query())
        check_query({name: column.kind for name, column in matcher.columns.items()}, query)
    except (ValidationError, AppError):
        return None
    return query
