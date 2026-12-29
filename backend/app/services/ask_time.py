"""Periods written in words in a question (Ask, M23).

"May 2026", "Q1 2025", "mayo de 2026", "2025-07" are periods; "March" is a
month whose year the file may tell; "January to March 2025" is a range. A
bare year ("2025") or a bare month ("may") is read only after a word that
leads to a date: the parser says so with `led`.
"""

import re
from dataclasses import dataclass, field
from datetime import date, timedelta

from app.services.date_reader import MONTHS

MIN_YEAR, MAX_YEAR = 1000, 2999

_YEAR = re.compile(r"[12]\d{3}\Z")
_MONTH = re.compile(r"\d{4}-(0[1-9]|1[0-2])\Z")
_DAY = re.compile(r"\d{4}-\d{2}-\d{2}\Z")
_QUARTER = re.compile(r"[qt]([1-4])\Z")
_YEAR_WORDS = frozenset({"year", "ano", "annee"})
_MONTH_WORDS = frozenset({"month", "mes", "mois"})
_OF = frozenset({"of", "de", "del", "du"})
_ORDINALS = {
    "first": 1, "second": 2, "third": 3, "fourth": 4,
    "primer": 1, "primero": 1, "segundo": 2, "tercer": 3, "tercero": 3, "cuarto": 4,
    "premier": 1, "deuxieme": 2, "troisieme": 3, "quatrieme": 4,
}  # fmt: skip
_QUARTER_WORDS = frozenset({"quarter", "trimestre"})
_TO = (
    ("jusqu", "en"), ("jusqu", "au"), ("jusqu", "a"),
    ("to",), ("until",), ("till",), ("through",), ("hasta",), ("a",), ("al",), ("au",),
)  # fmt: skip


@dataclass(frozen=True)
class Period:
    """Filter values of its first and last part: a year, a month or a day."""

    first: str
    last: str


@dataclass(frozen=True)
class BareMonth:
    month: int
    word: str = field(default="", compare=False)


@dataclass(frozen=True)
class TimeRange:
    first: Period | BareMonth
    last: Period | BareMonth


Moment = Period | BareMonth


def _months_back(month: str, count: int) -> str:
    index = 12 * int(month[:4]) + int(month[5:7]) - 1 - count
    return f"{index // 12}-{index % 12 + 1:02d}"


def period_before(period: Period) -> Period:
    """The period of the same size that ends right before this one."""
    first, last = period.first, period.last
    if len(first) == 4:
        years = int(last) - int(first) + 1
        return Period(str(int(first) - years), str(int(last) - years))
    if len(first) == 7:
        months = 12 * (int(last[:4]) - int(first[:4])) + int(last[5:7]) - int(first[5:7]) + 1
        return Period(_months_back(first, months), _months_back(last, months))
    size = date.fromisoformat(last) - date.fromisoformat(first) + timedelta(days=1)
    return Period(*((date.fromisoformat(day) - size).isoformat() for day in (first, last)))


def is_year(text: str) -> bool:
    return bool(_YEAR.match(text))


def _is_day(text: str) -> bool:
    try:
        date.fromisoformat(text)
    except ValueError:
        return False
    return bool(_DAY.match(text))


def _year_after(words: tuple[str, ...], at: int) -> tuple[str, int] | None:
    """The year at this position, "of" allowed before it, and where it ends."""
    if at < len(words) and words[at] in _OF:
        at += 1
    return (words[at], at + 1) if at < len(words) and is_year(words[at]) else None


def read_period(words: tuple[str, ...], start: int) -> tuple[Moment, int] | None:
    """The period that starts here and how many words it takes. A bare year is
    left out; any month name alone is a BareMonth: the caller checks around it."""
    if start >= len(words):
        return None
    word = words[start]
    if _is_day(word) or _MONTH.match(word):
        return Period(word, word), 1
    if word in _MONTH_WORDS and words[start + 1 : start + 2] and words[start + 1] in _OF:
        named = read_period(words, start + 2) if words[start + 2 : start + 3] and words[start + 2] in MONTHS else None
        return None if named is None else (named[0], named[1] + 2)
    year = _year_after(words, start + 1)
    if word in MONTHS:
        if year is None:
            return BareMonth(MONTHS[word], word), 1
        month = f"{year[0]}-{MONTHS[word]:02d}"
        return Period(month, month), year[1] - start
    if word in _YEAR_WORDS and year is not None:
        return Period(year[0], year[0]), year[1] - start
    quarter = _QUARTER.match(word)
    number = int(quarter.group(1)) if quarter else None
    if word in _ORDINALS and start + 1 < len(words) and words[start + 1] in _QUARTER_WORDS:
        number, year = _ORDINALS[word], _year_after(words, start + 2)
    if number is None or year is None:
        return None
    last = 3 * number
    return Period(f"{year[0]}-{last - 2:02d}", f"{year[0]}-{last:02d}"), year[1] - start


def _read_moment(words: tuple[str, ...], start: int, led: bool) -> tuple[Moment, int] | None:
    found = read_period(words, start)
    if found is None and led and start < len(words) and is_year(words[start]):
        return Period(words[start], words[start]), 1
    return found


def _read_to(words: tuple[str, ...], start: int) -> int:
    return next((len(to) for to in _TO if words[start : start + len(to)] == to), 0)


def read_time(words: tuple[str, ...], start: int, led: bool) -> tuple[Moment | TimeRange, int] | None:
    """A period, a bare month or a range. Without a lead, only what has a year of its own."""
    found = _read_moment(words, start, led)
    if found is None:
        return None
    first, taken = found
    to = _read_to(words, start + taken)
    second = _read_moment(words, start + taken + to, led) if to else None
    if second is not None and (led or isinstance(second[0], Period)):
        return TimeRange(first, second[0]), taken + to + second[1]
    return found if led or isinstance(first, Period) else None
