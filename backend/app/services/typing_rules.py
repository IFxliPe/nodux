"""Infer one kind per column of a string-only frame, and build a typed frame.

Rules run on present values only (null markers such as "N/A" or "-" are
missing, not text). A column is numeric or a date when at least 95 % of its
present values parse; the rest are counted as `unparsed`. Thresholds are
documented in docs/METRICS.md, section "Generic explorer".
"""

import re
import unicodedata
from dataclasses import dataclass, field
from typing import Literal, get_args

import numpy as np
import pandas as pd

from app.core.errors import AppError
from app.services.date_reader import MONTH_ORDER, DateReading, convert_dates, month_rate, read_dates
from app.services.derived import DerivedColumns, find_derived

ColumnKind = Literal["number", "integer", "date", "datetime", "boolean", "category", "text", "id", "empty", "constant"]
Grain = Literal["day", "month", "year"]
Role = Literal["measure", "dimension", "time", "identifier", "free_text", "ignored"]
KINDS: frozenset[str] = frozenset(get_args(ColumnKind))

ROLE_OF: dict[str, Role] = {
    "number": "measure",
    "integer": "measure",
    "category": "dimension",
    "boolean": "dimension",
    "date": "time",
    "datetime": "time",
    "id": "identifier",
    "text": "free_text",
    "empty": "ignored",
    "constant": "ignored",
}

NULL_MARKERS: frozenset[str] = frozenset({"", "na", "n/a", "null", "none", "-", "—", "nan", "#n/a"})

# Ways to write "no answer" in a column of numbers, folded. They count as
# missing there only: in a column of words "NSP" is an answer.
NO_ANSWER_WORDS: frozenset[str] = frozenset({
    "n.c.", "n.c", "nc", "n.d.", "n.d", "nd", "n/d", "s/d", "n.r.", "n.r", "nr", "nsp", "ns/nc",
    "sin dato", "sin datos", "no data", "missing", "unknown", "inconnu", "desconocido",
    "?", ".", "..", "...", "--", "---", "*", "#ref!", "#value!", "#div/0!", "#name?", "#num!",
})
_NO_ANSWER_LENGTH = max(map(len, NO_ANSWER_WORDS))
# With such words around, at least this share of the present values are numbers.
NO_ANSWER_MIN_NUMBERS = 0.5

PARSE_RATE = 0.95
ID_UNIQUE_RATIO = 0.98
ID_MIN_PRESENT = 20
ID_MAX_MEAN_LENGTH = 40
CATEGORY_MAX_DISTINCT = 50
CATEGORY_MAX_RATIO = 0.05
# Names repeat five times or more on average (countries, cities, products).
REPEATED_MAX_RATIO = 0.20
REPEATED_MAX_LENGTH = 40

TRUE_WORDS = frozenset({"yes", "y", "true", "si", "oui", "vrai", "1"})
FALSE_WORDS = frozenset({"no", "n", "false", "non", "faux", "0"})
# Distinct raw spellings (case, accents) a boolean column may show.
MAX_BOOLEAN_SPELLINGS = 30

DATE_FORMATS = (
    "%Y-%m-%d",
    "%Y/%m/%d",
    "%d/%m/%Y",
    "%m/%d/%Y",
    "%d-%m-%Y",
    "%d.%m.%Y",
    "%Y-%m-%dT%H:%M:%S",
    "%Y-%m-%d %H:%M:%S",
    "%d/%m/%Y %H:%M",
)
_DATE_SHAPE = re.compile(r"^\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}")
# Matched on name_words joined by "_" ("N°" -> "no", "Código cliente" ->
# "codigo_cliente"), for nearly unique columns only. A bare "n" stays a count.
_ID_NAME = re.compile(
    r"(^|_)(id|ids|identifier|identifiant|identificador|code|codigo|key|cle|clave"
    r"|no|nro|num|numero|number|ref|reference)($|_)"
)
# Whole numbers under these names are codes even when they repeat: counted and
# compared, never averaged. "num", "numero" and "number" are left out: "number
# of children" is a count.
CODE_WORDS = frozenset({
    "id", "ids", "identifier", "identifiant", "identificador", "code", "codigo", "zip", "zipcode",
    "postal", "postcode", "siret", "siren", "insee", "isbn", "ean", "sku",
})
# Codes only at the end of the name ("InvoiceNo"; "phone_calls" is a count).
CODE_LAST_WORDS = frozenset({
    "no", "nro", "ref", "reference", "key", "cle", "clave", "phone", "telephone", "telefono", "tel",
})
# A whole number from 1800 to 2100 under these names is a year, unless it is a
# year of birth, which people average.
YEAR_WORDS = frozenset({"year", "annee", "ano", "anio"})
BIRTH_WORDS = frozenset({"birth", "born", "naissance", "nacimiento"})
MIN_YEAR, MAX_YEAR = 1800, 2100
YEAR_FORMAT = "%Y"
# Two characters before the capital, so "iPhone" stays one word.
_CAPITALS = re.compile(r"(?<=[a-z0-9]{2})(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])")
_LEADING_ZERO = re.compile(r"0\d+\Z")
_CURRENCY = re.compile(r"[$€£¥\s  ]")
_PLAIN = re.compile(r"^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$")
_GROUPED = {
    ",": re.compile(r"^[+-]?\d{1,3}(,\d{3})+$"),
    ".": re.compile(r"^[+-]?\d{1,3}(\.\d{3})+$"),
}


@dataclass(frozen=True)
class ColumnTyping:
    kind: ColumnKind
    unparsed: int  # present values that did not parse as kind
    decimal_separator: str | None = None  # "." or "," for number/integer
    # strptime format for date/datetime, YEAR_FORMAT for a year column, or
    # "flex:<order>[:zone]" (date_reader.py)
    date_format: str | None = None
    ambiguous_dates: bool = False
    reading: tuple[str, ...] = ()  # notes for the profile: schemas.explore.ReadingCode

    @property
    def finest(self) -> Grain:
        """The finest period a date column can show: a year column has no months."""
        if self.date_format == YEAR_FORMAT:
            return "year"
        return "month" if self.date_format == MONTH_FORMAT else "day"


@dataclass(frozen=True)
class TypedTable:
    frame: pd.DataFrame  # number/integer→float64, date/datetime→datetime64, boolean→object, others→object str/None
    typing: dict[str, ColumnTyping]
    overridden: list[str]
    # Whole-file answer (found before any filter): brackets and code/label pairs.
    derived: DerivedColumns = field(default_factory=DerivedColumns)
    # Columns the visitor added (M20, services/calculated.py), in order.
    calculated: tuple[str, ...] = ()
    # (column, formula column computed from it, directly or not): never a finding.
    formula_pairs: frozenset[tuple[str, str]] = frozenset()


# ---------------------------------------------------------------- helpers


def _plain_letters(text: str) -> str:
    decomposed = unicodedata.normalize("NFKD", text)
    return "".join(ch for ch in decomposed if not unicodedata.combining(ch))


def _fold(text: str) -> str:
    """Lower-case and remove accents ("Sí" -> "si")."""
    return _plain_letters(text.strip().lower())


def name_words(name: str) -> list[str]:
    """Folded words of a column name: "CustomerID" -> ["customer", "id"]."""
    spaced = _CAPITALS.sub(" ", _plain_letters(name).replace("°", "o"))
    return re.findall(r"[a-z0-9]+", spaced.lower())


def is_code_name(name: str) -> bool:
    words = name_words(name)
    return not CODE_WORDS.isdisjoint(words) or (bool(words) and words[-1] in CODE_LAST_WORDS)


def is_year_name(name: str) -> bool:
    words = set(name_words(name))
    return not YEAR_WORDS.isdisjoint(words) and BIRTH_WORDS.isdisjoint(words)


def _year_starts(present: pd.Series) -> pd.Series:
    """1 January of each value that is a year (also "2007.0"), else NaT."""
    numbers, _ = _numbers(present, _vote_separator(_without_no_answer(present)))
    years = numbers.where(numbers.between(MIN_YEAR, MAX_YEAR) & (numbers == np.floor(numbers)))
    texts = years.map(lambda year: None if np.isnan(year) else f"{int(year)}-01-01")
    return pd.to_datetime(texts, format="%Y-%m-%d").astype("datetime64[us]")


def has_leading_zero(present: pd.Series) -> bool:
    """A value such as "07030": as a number it would lose a digit."""
    return any(raw[:1] == "0" and _LEADING_ZERO.match(raw) for raw in pd.unique(present))


def _is_missing(value: object) -> bool:
    return value is None or (isinstance(value, float) and np.isnan(value)) or str(value).strip().lower() in NULL_MARKERS


# Performance: columns repeat values a lot, so every per-value Python step
# below runs once per distinct value and the result is mapped back.


def _missing_mask(values: pd.Series) -> pd.Series:
    markers = [
        u for u in pd.unique(values)
        if u is not None and (u.strip().lower() in NULL_MARKERS if type(u) is str else _is_missing(u))
    ]
    return (values.isna() | values.isin(markers)).astype(bool)


def _present(values: pd.Series) -> pd.Series:
    return values[~_missing_mask(values)].astype(object)


# A plain number with no currency, space, % or thousands group: the full
# rules below would leave it unchanged, so it goes straight to float().
# One pattern per decimal separator; \Z so a trailing newline never passes.
_FAST = {
    ".": re.compile(r"[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?\Z"),
    ",": re.compile(r"[+-]?(\d+(,\d*)?|,\d+)([eE][+-]?\d+)?\Z"),
}


def _vote_separator(present: pd.Series) -> str:
    """Majority vote over rows (each distinct value weighted by its count)."""
    votes = {".": 0, ",": 0}
    fast_dot = _FAST["."].match
    for raw, weight in present.value_counts().items():
        if "." not in raw and "," not in raw:
            continue  # no separator: no vote (stripping cannot add one)
        if fast_dot(raw):
            # plain "12.5": the "." branch below, without the stripping
            if not _GROUPED["."].match(raw):
                votes["."] += weight
            continue
        text = _CURRENCY.sub("", raw).rstrip("%")
        if "." in text and "," in text:
            votes["." if text.rfind(".") > text.rfind(",") else ","] += weight
        elif "," in text:
            if not _GROUPED[","].match(text):
                votes[","] += weight
        elif "." in text:
            if not _GROUPED["."].match(text):
                votes["."] += weight
    return "," if votes[","] > votes["."] else "."


def _without_no_answer(present: pd.Series) -> pd.Series:
    """The present values that are not a "no answer" word."""
    words = [
        raw for raw in pd.unique(present)
        if len(raw) <= _NO_ANSWER_LENGTH and not raw[:1].isdigit() and _fold(raw) in NO_ANSWER_WORDS
    ]
    return present[~present.isin(words)] if words else present


def _parse_number(raw: str, separator: str) -> tuple[float | None, bool]:
    """Return (value or None, had_marker). Marker = currency symbol or %."""
    stripped = _CURRENCY.sub("", raw)
    marker = any(symbol in raw for symbol in "$€£¥")
    if stripped.endswith("%"):
        stripped = stripped[:-1]
        marker = True
    thousands = "," if separator == "." else "."
    if thousands in stripped:
        whole, _, fraction = stripped.partition(separator)
        if not _GROUPED[thousands].match(whole):
            return None, marker
        stripped = whole.replace(thousands, "") + (separator + fraction if separator in stripped else "")
    if separator == ",":
        stripped = stripped.replace(",", ".")
    if not _PLAIN.match(stripped):
        return None, marker
    value = float(stripped)
    if not np.isfinite(value):
        return None, marker
    return value, marker


def _numbers(present: pd.Series, separator: str) -> tuple[pd.Series, bool]:
    """Parse every present value; returns (float series with NaN, any_marker).

    Each distinct value is parsed once. Plain numbers take the fast pattern
    (same result as _parse_number, which handles every other spelling).
    """
    codes, distinct = pd.factorize(present)
    fast = _FAST[separator].match
    parsed = np.empty(len(distinct), dtype=np.float64)
    any_marker = False
    for i, raw in enumerate(distinct.tolist()):
        if fast(raw):
            value = float(raw if separator == "." else raw.replace(",", "."))
            parsed[i] = value if value - value == 0 else np.nan  # inf -> NaN
            continue
        value, marker = _parse_number(raw, separator)
        any_marker = any_marker or marker
        parsed[i] = np.nan if value is None else value
    return pd.Series(parsed[codes], index=present.index, name=present.name, dtype="float64"), any_marker


def _best_date_format(present: pd.Series) -> tuple[str | None, float, bool]:
    """Return (format, parse rate, ambiguous day/month)."""
    counts = present.value_counts()
    total = int(counts.sum())
    rates: dict[str, float] = {}
    for fmt in DATE_FORMATS:
        parsed = pd.to_datetime(counts.index, format=fmt, errors="coerce")
        rates[fmt] = float(counts[~parsed.isna()].sum()) / total
    best = max(DATE_FORMATS, key=lambda fmt: rates[fmt])  # first wins a tie
    ambiguous = best in ("%d/%m/%Y", "%m/%d/%Y") and rates["%d/%m/%Y"] == rates["%m/%d/%Y"]
    if ambiguous:
        best = "%d/%m/%Y"
    return (best if rates[best] > 0 else None), rates[best], ambiguous


FLEX = "flex:"
MONTH_FORMAT = f"{FLEX}{MONTH_ORDER}"


def _flex_format(reading: DateReading) -> str:
    return f"{FLEX}{reading.order}{':zone' if reading.zone_dropped else ''}"


def _looks_like_dates(present: pd.Series) -> bool:
    sample = present.head(200)
    return bool(sample.map(lambda v: bool(_DATE_SHAPE.match(v))).mean() >= 0.5)


def _booleans(present: pd.Series) -> pd.Series:
    lookup: dict[str, bool | None] = {}
    for raw in pd.unique(present):
        folded = _fold(raw)
        lookup[raw] = True if folded in TRUE_WORDS else (False if folded in FALSE_WORDS else None)
    return present.map(lookup).astype(object)


def _all_boolean(present: pd.Series, distinct: int) -> bool:
    if distinct > MAX_BOOLEAN_SPELLINGS:
        return False
    return all(_fold(raw) in TRUE_WORDS or _fold(raw) in FALSE_WORDS for raw in pd.unique(present))


# ---------------------------------------------------------------- inference


def infer_column(name: str, values: pd.Series) -> ColumnTyping:
    present = _present(values)
    count = len(present)
    if count == 0:
        return ColumnTyping("empty", 0)
    distinct = present.nunique()
    if distinct == 1:
        return ColumnTyping("constant", 0)

    if _all_boolean(present, distinct):
        return ColumnTyping("boolean", 0)

    if _looks_like_dates(present):
        fmt, rate, ambiguous = _best_date_format(present)
        if fmt is not None and rate >= PARSE_RATE:
            kind: ColumnKind = "datetime" if "%H" in fmt else "date"
            unparsed = count - round(rate * count)
            if fmt == "%d/%m/%Y %H:%M":  # no month-first twin among the formats
                second = read_dates(present)
                ambiguous = second is not None and second.ambiguous
            return ColumnTyping(kind, unparsed, date_format=fmt, ambiguous_dates=ambiguous)
    reading = read_dates(present)
    if reading is not None and reading.rate >= PARSE_RATE:
        return ColumnTyping(
            "datetime" if reading.has_time else "date",
            count - round(reading.rate * count),
            date_format=_flex_format(reading),
            ambiguous_dates=reading.ambiguous,
            reading=("zone_dropped",) if reading.zone_dropped else (),
        )
    months = month_rate(present)
    if months >= PARSE_RATE:
        return ColumnTyping("date", count - round(months * count), date_format=MONTH_FORMAT, reading=("month",))

    separator = _vote_separator(present)
    numbers, marker = _numbers(present, separator)
    parsed = numbers.dropna()
    numeric = len(parsed) / count >= PARSE_RATE
    words: tuple[str, ...] = ()
    if not numeric:
        answers = _without_no_answer(present)
        if NO_ANSWER_MIN_NUMBERS * count <= len(answers) < count:
            separator = _vote_separator(answers)  # the dots of "n.c." are not decimals
            numbers, marker = _numbers(answers, separator)
            parsed = numbers.dropna()
            numeric = len(parsed) >= max(PARSE_RATE * len(answers), NO_ANSWER_MIN_NUMBERS * count)
            words = ("no_answer_words",) if numeric else ()
    integral = numeric and not marker and bool((parsed == np.floor(parsed)).all())

    if integral and is_year_name(name) and bool(parsed.between(MIN_YEAR, MAX_YEAR).all()):
        return ColumnTyping("date", count - len(parsed), date_format=YEAR_FORMAT, reading=("year", *words))

    code = integral and (is_code_name(name) or has_leading_zero(present))
    note = ("code",) if code else ()
    unique_ratio = distinct / count
    if unique_ratio >= ID_UNIQUE_RATIO and count >= ID_MIN_PRESENT:
        if integral and _ID_NAME.search("_".join(name_words(name))):
            return ColumnTyping("id", 0)  # a plain identifier needs no note
        if code:
            return ColumnTyping("id", 0, reading=note)
        if not numeric and present.str.len().mean() <= ID_MAX_MEAN_LENGTH:
            return ColumnTyping("id", 0)

    if numeric and not code:
        kind = "integer" if integral else "number"
        return ColumnTyping(kind, count - len(parsed), decimal_separator=separator, reading=words)

    if distinct <= CATEGORY_MAX_DISTINCT or unique_ratio <= CATEGORY_MAX_RATIO:
        return ColumnTyping("category", 0, reading=note)
    if unique_ratio <= REPEATED_MAX_RATIO and present.str.len().mean() <= REPEATED_MAX_LENGTH:
        return ColumnTyping("category", 0, reading=note)
    return ColumnTyping("id" if code else "text", 0, reading=note)


def _forced(kind: ColumnKind, values: pd.Series) -> ColumnTyping:
    """Typing for a user override: conversion is forced, failures counted."""
    present = _present(values)
    count = len(present)
    if kind in ("number", "integer"):
        separator = _vote_separator(_without_no_answer(present)) if count else "."
        numbers, _ = _numbers(present, separator)
        return ColumnTyping(kind, int(numbers.isna().sum()), decimal_separator=separator)
    if kind in ("date", "datetime"):
        fmt, rate, ambiguous = _best_date_format(present) if count else (None, 0.0, False)
        reading = read_dates(present) if count and rate < 1 else None
        if reading is not None and reading.rate > rate:
            fmt, rate, ambiguous = _flex_format(reading), reading.rate, reading.ambiguous
        if fmt is None and count:
            months, years = month_rate(present), float(_year_starts(present).notna().mean())
            if max(months, years) > 0:
                fmt, rate = (MONTH_FORMAT, months) if months >= years else (YEAR_FORMAT, years)
        fmt = fmt or ("%Y-%m-%dT%H:%M:%S" if kind == "datetime" else "%Y-%m-%d")
        return ColumnTyping(kind, count - round(rate * count), date_format=fmt, ambiguous_dates=ambiguous)
    if kind == "boolean":
        return ColumnTyping(kind, int(_booleans(present).isna().sum()))
    return ColumnTyping(kind, 0)


def _convert(values: pd.Series, typing: ColumnTyping) -> pd.Series:
    # Series.map would infer pandas' `str` dtype and turn None into NaN, so
    # missing cells are set on an object copy instead.
    clean = values.astype(object).copy()
    clean[_missing_mask(values)] = None
    present = clean.dropna()
    if typing.kind in ("number", "integer"):
        numbers, _ = _numbers(present, typing.decimal_separator or ".")
        return numbers.reindex(values.index)
    if typing.kind in ("date", "datetime"):
        if typing.date_format is not None and typing.date_format.startswith(FLEX):
            dates = convert_dates(present, typing.date_format.split(":")[1])
        elif typing.date_format == YEAR_FORMAT:
            dates = _year_starts(present)
        else:
            dates = pd.to_datetime(present, format=typing.date_format, errors="coerce")
        return dates.reindex(values.index)
    if typing.kind == "boolean":
        return _booleans(present).reindex(values.index).astype(object).where(lambda s: s.notna(), None)
    return clean


def derived_of(
    frame: pd.DataFrame, typing: dict[str, ColumnTyping], prefer: frozenset[str] = frozenset()
) -> DerivedColumns:
    """find_derived over the columns of a typed frame, by their roles."""
    dimensions = [
        c for c in frame.columns if ROLE_OF[typing[c].kind] == "dimension" and frame[c].nunique(dropna=True) >= 2
    ]
    measures = [c for c in frame.columns if ROLE_OF[typing[c].kind] == "measure"]
    return find_derived(frame, dimensions, measures, prefer)


def type_table(frame: pd.DataFrame, overrides: dict[str, ColumnKind] | None = None) -> TypedTable:
    overrides = overrides or {}
    unknown = [column for column in overrides if column not in frame.columns]
    if unknown:
        raise AppError(422, "invalid_overrides", f"Type overrides name unknown columns: {', '.join(unknown[:5])}.")
    bad_kinds = sorted({str(kind) for kind in overrides.values() if kind not in KINDS})
    if bad_kinds:
        raise AppError(422, "invalid_overrides", f"Unknown column types: {', '.join(bad_kinds[:5])}.")

    typing: dict[str, ColumnTyping] = {}
    columns: dict[str, pd.Series] = {}
    for column in frame.columns:
        values = frame[column]
        if column in overrides:
            typing[column] = _forced(overrides[column], values)
        else:
            typing[column] = infer_column(column, values)
        columns[column] = _convert(values, typing[column])
    typed = pd.DataFrame(columns, index=frame.index)
    return TypedTable(
        frame=typed,
        typing=typing,
        overridden=[c for c in frame.columns if c in overrides],
        derived=derived_of(typed, typing),
    )
