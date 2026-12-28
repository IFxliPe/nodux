"""Read the dates that forms, shops and databases write (M22).

typing_rules.py tries its strptime formats first; this reader only sees the
columns they leave. It covers unpadded and two-digit parts, month names in
English, Spanish and French, AM/PM, fractions of a second and time zones.

One order (year, day or month first) holds for a whole column. A time zone is
dropped: the day and hour stay as written in the file. A value is read only
when the whole text matches and the date exists.
"""

import re
import unicodedata
from collections import Counter
from dataclasses import dataclass
from datetime import datetime
from typing import Literal

import pandas as pd

Order = Literal["ymd", "dmy", "mdy"]
# Month columns ("2024-03", "03/2024", "mars 2024") have no day to order.
MONTH_ORDER = "my"
MIN_MONTH_YEAR, MAX_MONTH_YEAR = 1900, 2100

SAMPLE_VALUES = 200
MIN_SHAPE_SHARE = 0.5
MIN_YEAR, MAX_YEAR = 1000, 2999
# Two-digit years, as strptime does: 00-68 is 20xx, 69-99 is 19xx.
CENTURY_PIVOT = 69

_MONTH_NAMES = (
    "jan january janv janvier ene enero",
    "feb february fev fevr fevrier febrero",
    "mar march mars marzo",
    "apr april avr avril abr abril",
    "may mai mayo",
    "jun june juin junio",
    "jul july juil juillet julio",
    "aug august aout ago agosto",
    "sep sept september septembre septiembre set setiembre",
    "oct october octobre octubre",
    "nov november novembre noviembre",
    "dec december decembre dic diciembre",
)
MONTHS: dict[str, int] = {
    name: number for number, names in enumerate(_MONTH_NAMES, start=1) for name in names.split()
}

_TAIL = (
    r"(?:(?:\s+|t|,\s*)(?P<hour>\d{1,2}):(?P<minute>\d{2})"
    r"(?::(?P<second>\d{2})(?:[.,](?P<fraction>\d{1,9}))?)?"
    r"(?:\s*(?P<half>[ap])\.?\s?m\.?)?"
    r"(?:\s*(?P<zone>z|(?:utc|gmt)(?:[+-]\d{1,2}(?::?\d{2})?)?|[+-]\d{2}(?::?\d{2})?))?)?\Z"
)
_NUMERIC = re.compile(r"(?P<a>\d{1,4})(?P<sep>[-/.])(?P<b>\d{1,2})(?P=sep)(?P<c>\d{1,4})" + _TAIL, re.IGNORECASE)
# Folded text: "12 janv. 2024", "1er fevrier 2024", "5 de enero de 2024", "12-jan-24".
_DAY_NAME = re.compile(
    r"(?P<day>\d{1,2})(?:st|nd|rd|th|er|o)?(?:\s+(?:de\s+)?|-)(?P<month>[a-z]{3,10})\.?"
    r"(?:,?\s+(?:de\s+|del\s+)?(?P<year>\d{4})|-(?P<dashed>\d{4}|\d{2}))" + _TAIL
)
# "jan 5, 2024", "september 25 2021".
_NAME_DAY = re.compile(
    r"(?P<month>[a-z]{3,10})\.?\s+(?P<day>\d{1,2})(?:st|nd|rd|th)?,?\s+(?P<year>\d{4})" + _TAIL
)
_MONTH_NUMBER = re.compile(r"(?:(?P<y1>\d{4})[-/](?P<m1>\d{1,2})|(?P<m2>\d{1,2})/(?P<y2>\d{4}))\Z")
_MONTH_NAME = re.compile(r"(?P<month>[a-z]{3,10})\.?\s+(?:de\s+|del\s+)?(?P<year>\d{4})\Z")


@dataclass(frozen=True)
class DateReading:
    order: Order
    rate: float  # share of the values read in that order
    ambiguous: bool  # day first and month first read the same number of values
    has_time: bool
    zone_dropped: bool


def _fold(text: str) -> str:
    decomposed = unicodedata.normalize("NFKD", text.lower())
    return "".join(ch for ch in decomposed if not unicodedata.combining(ch))


def _match(raw: str) -> re.Match[str] | None:
    match = _NUMERIC.match(raw)
    if match is not None or not any(ch.isalpha() for ch in raw):
        return match
    folded = _fold(raw)
    match = _DAY_NAME.match(folded) or _NAME_DAY.match(folded)
    return match if match is not None and match["month"] in MONTHS else None


def _year(text: str) -> int:
    if len(text) == 4:
        return int(text)
    return int(text) + (1900 if int(text) >= CENTURY_PIVOT else 2000)


def _day(match: re.Match[str], order: Order) -> tuple[int, int, int] | None:
    """(year, month, day) of a match read in that order, or None."""
    parts = match.groupdict()
    if "month" in parts:  # a month name leaves nothing to choose
        year = parts.get("dashed") or parts["year"]
        return _year(year), MONTHS[parts["month"]], int(parts["day"])
    a, b, c = parts["a"], parts["b"], parts["c"]
    if order == "ymd":
        return (int(a), int(b), int(c)) if len(a) == 4 and len(c) <= 2 else None
    # a two-digit year only with "/": "1.2.24" is as likely a version number
    if len(a) > 2 or not (len(c) == 4 or (len(c) == 2 and parts["sep"] == "/")):
        return None
    return (_year(c), int(b), int(a)) if order == "dmy" else (_year(c), int(a), int(b))


def _moment(match: re.Match[str], order: Order) -> datetime | None:
    day = _day(match, order)
    if day is None or not MIN_YEAR <= day[0] <= MAX_YEAR:
        return None
    hour = int(match["hour"] or 0)
    if match["half"] is not None:
        if not 1 <= hour <= 12:
            return None
        hour = hour % 12 + (12 if match["half"].lower() == "p" else 0)
    fraction = int((match["fraction"] or "0")[:6].ljust(6, "0"))
    try:
        return datetime(*day, hour, int(match["minute"] or 0), int(match["second"] or 0), fraction)
    except ValueError:
        return None


def read_dates(present: pd.Series) -> DateReading | None:
    """How a column of present texts reads as dates; None without the shape of one."""
    sample = Counter(present.head(SAMPLE_VALUES))
    shaped = sum(count for raw, count in sample.items() if _match(raw) is not None)
    if shaped < MIN_SHAPE_SHARE * sample.total() or not shaped:
        return None
    read: dict[Order, int] = {"dmy": 0, "mdy": 0, "ymd": 0}  # the first wins a tie
    numeric = 0
    has_time = zone = False
    for raw, count in present.value_counts().items():
        match = _match(raw)
        if match is None:
            continue
        has_time = has_time or match["hour"] is not None
        zone = zone or match["zone"] is not None
        numeric += count if match.re is _NUMERIC else 0
        for order in read:
            if _moment(match, order) is not None:
                read[order] += count
    best = max(read, key=lambda order: read[order])
    return DateReading(
        order=best,
        rate=read[best] / len(present),
        ambiguous=best == "dmy" and numeric > 0 and read["dmy"] == read["mdy"],
        has_time=has_time,
        zone_dropped=zone,
    )


def _month(raw: str) -> datetime | None:
    """First day of a "month and year" text, or None."""
    match = _MONTH_NUMBER.match(raw)
    if match is not None:
        year, month = int(match["y1"] or match["y2"]), int(match["m1"] or match["m2"])
    else:
        match = _MONTH_NAME.match(_fold(raw))
        if match is None or match["month"] not in MONTHS:
            return None
        year, month = int(match["year"]), MONTHS[match["month"]]
    if not MIN_MONTH_YEAR <= year <= MAX_MONTH_YEAR or not 1 <= month <= 12:
        return None
    return datetime(year, month, 1)


def month_rate(present: pd.Series) -> float:
    """Share of the present values that are a month and a year."""
    sample = present.head(SAMPLE_VALUES)
    if sample.empty or not any(_month(raw) is not None for raw in pd.unique(sample)):
        return 0.0
    counts = present.value_counts()
    return sum(count for raw, count in counts.items() if _month(raw) is not None) / len(present)


def _read(raw: str, order: str) -> datetime | None:
    if order == MONTH_ORDER:
        return _month(raw)
    match = _match(raw)
    return None if match is None else _moment(match, order)


def convert_dates(values: pd.Series, order: str) -> pd.Series:
    """datetime64 series; a value that does not read in that order is NaT."""
    codes, distinct = pd.factorize(values)
    moments: list[datetime | None] = [_read(raw, order) for raw in distinct.tolist()]
    moments.append(None)  # code -1 (a missing cell) reads the last slot
    read = pd.Series(moments, dtype="datetime64[us]")
    return pd.Series(read.array[codes], index=values.index, name=values.name)
