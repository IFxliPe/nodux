"""Lookup join of two parsed tables (M17).

A left join: every main row is kept, in order, with its columns unchanged;
the lookup adds columns, matched on one key column per side. The lookup key
must be unique once normalised (strip, casefold, "7.0" -> "7"), so a join
never multiplies rows. Every count and share in the summary is computed
here; the web app only formats them.
"""

from __future__ import annotations

import re
from collections import Counter
from dataclasses import dataclass, replace
from decimal import ROUND_HALF_UP, Decimal

import numpy as np
import pandas as pd

from app.core.errors import AppError
from app.schemas.errors import ErrorDetail
from app.schemas.explore import JoinSuggestion, JoinSummary, Notice, UnmatchedKey
from app.services.tabular import LoadedTable

MAX_EXAMPLES = 5
MAX_SUGGESTIONS = 3
MIN_SUGGESTION_SHARE = Decimal("0.2")
MAX_LOOKUP_DISTINCT = 50_000

_INTEGER_FLOAT = re.compile(r"^([+-]?\d+)\.0+$")


def normalise_key(value: str | None) -> str | None:
    """Key text used for matching; None means "never matches"."""
    if value is None:
        return None
    text = value.strip()
    if not text:
        return None
    whole = _INTEGER_FLOAT.match(text)
    if whole:
        return whole.group(1)
    return text.casefold()


def ratio(part: int, whole: int) -> str:
    """part / whole as a 4 dp half-up string; "0.0000" when whole is 0."""
    if whole == 0:
        return "0.0000"
    share = Decimal(part) / Decimal(whole)
    return str(share.quantize(Decimal("0.0001"), rounding=ROUND_HALF_UP))


@dataclass(frozen=True)
class JoinResult:
    table: LoadedTable
    summary: JoinSummary


def _normalised(column: pd.Series) -> list[str | None]:
    values = column.tolist()
    cache = {value: normalise_key(value) for value in set(values)}
    return [cache[value] for value in values]


def _check_column(table: LoadedTable, column: str, side: str) -> None:
    if column not in table.frame.columns:
        raise AppError(
            422, "join_unknown_column",
            f"The {side} table has no column '{column}'.",
            [ErrorDetail(field="side", message=side), ErrorDetail(field="column", message=column)],
        )


def _lookup_index(lookup: LoadedTable, key: str) -> tuple[dict[str, int], list[str | None]]:
    """Normalised key -> lookup row position; raises when a key repeats."""
    norms = _normalised(lookup.frame[key])
    originals = lookup.frame[key].tolist()
    index: dict[str, int] = {}
    repeats: dict[str, list[int]] = {}
    for position, norm in enumerate(norms):
        if norm is None:
            continue
        if norm in index:
            repeats.setdefault(norm, [index[norm]]).append(position)
        else:
            index[norm] = position
    if repeats:
        groups = list(repeats.values())
        examples = [originals[group[0]].strip() for group in groups[:MAX_EXAMPLES]]
        first = groups[0]
        forms = " and ".join(f"'{originals[p]}'" for p in first[:2])
        raise AppError(
            422, "lookup_key_not_unique",
            f"The lookup column '{key}' must name each row once, but {len(groups)} "
            f"value(s) repeat when case and spaces are ignored, for example {forms}.",
            [ErrorDetail(field="column", message=key),
             ErrorDetail(field="duplicates", message=str(len(groups)))]
            + [ErrorDetail(field="example", message=example) for example in examples],
        )
    return index, norms


def _added_names(main_columns: list[str], lookup_columns: list[str], stem: str) -> tuple[list[str], dict[str, str]]:
    taken = set(main_columns)
    names: list[str] = []
    renamed: dict[str, str] = {}
    for column in lookup_columns:
        name = column
        if name in taken:
            base = f"{column} ({stem})"
            name, suffix = base, 2
            while name in taken:
                name = f"{base}_{suffix}"
                suffix += 1
            renamed[column] = name
        taken.add(name)
        names.append(name)
    return names, renamed


def join_tables(
    main: LoadedTable,
    lookup: LoadedTable,
    main_key: str,
    lookup_key: str,
    lookup_stem: str,
    *,
    max_columns: int,
    max_cells: int,
) -> JoinResult:
    """Left join `lookup` onto `main` on the two key columns."""
    _check_column(main, main_key, "main")
    _check_column(lookup, lookup_key, "lookup")
    index, _ = _lookup_index(lookup, lookup_key)

    lookup_columns = [c for c in lookup.frame.columns if c != lookup_key]
    names, renamed = _added_names(list(main.frame.columns), lookup_columns, lookup_stem)
    rows = len(main.frame)
    columns = len(main.frame.columns) + len(names)
    if columns > max_columns or rows * columns > max_cells:
        raise AppError(
            422, "join_too_large",
            f"The joined table would have {columns} columns and {rows * columns} cells; "
            f"the limit is {max_columns} columns and {max_cells} cells.",
            [ErrorDetail(field="columns", message=str(columns)),
             ErrorDetail(field="cells", message=str(rows * columns)),
             ErrorDetail(field="max_columns", message=str(max_columns)),
             ErrorDetail(field="max_cells", message=str(max_cells))],
        )

    main_norms = _normalised(main.frame[main_key])
    positions = np.fromiter(
        (index.get(norm, -1) if norm is not None else -1 for norm in main_norms),
        dtype=np.int64, count=rows,
    )
    hit = positions >= 0
    added: dict[str, np.ndarray] = {}
    for column, name in zip(lookup_columns, names):
        source = lookup.frame[column].to_numpy(dtype=object)
        values = np.full(rows, None, dtype=object)
        values[hit] = source[positions[hit]]
        added[name] = values
    extra = pd.DataFrame(added, index=main.frame.index, columns=names, dtype=object)
    frame = pd.concat([main.frame, extra], axis=1)

    originals = main.frame[main_key].tolist()
    misses: Counter[str] = Counter()
    first_text: dict[str, str] = {}
    for position in np.flatnonzero(~hit):
        norm = main_norms[position]
        if norm is None:
            continue
        misses[norm] += 1
        first_text.setdefault(norm, originals[position].strip())
    examples = sorted(((first_text[n], count) for n, count in misses.items()), key=lambda e: (-e[1], e[0]))

    matched = int(hit.sum())
    used = set(positions[hit].tolist())
    notices = list(main.notices) + [
        Notice(
            code="join_renamed", params={"column": column, "name": name},
            message=f"Column '{column}' from the lookup file was renamed '{name}' (the main file has a column with that name).",
        )
        for column, name in renamed.items()
    ]
    summary = JoinSummary(
        main_key=main_key,
        lookup_key=lookup_key,
        lookup_filename=lookup_stem,
        main_rows=rows,
        matched_rows=matched,
        match_share=ratio(matched, rows),
        unmatched_rows=rows - matched,
        unmatched_examples=[UnmatchedKey(value=v, rows=c) for v, c in examples[:MAX_EXAMPLES]],
        unused_lookup_rows=len(lookup.frame) - len(used),
        added_columns=names,
        renamed=renamed,
    )
    table = replace(main, frame=frame, sheets=[], sheet=None, notices=notices)
    return JoinResult(table=table, summary=summary)


@dataclass(frozen=True)
class _MainKey:
    counts: Counter[str]
    present: int


@dataclass(frozen=True)
class _LookupKey:
    keys: frozenset[str]
    unique: bool


def _main_key(table: LoadedTable, column: str) -> _MainKey:
    counts = Counter(n for n in _normalised(table.frame[column]) if n is not None)
    return _MainKey(counts=counts, present=sum(counts.values()))


def _lookup_key(table: LoadedTable, column: str) -> _LookupKey:
    norms = [n for n in _normalised(table.frame[column]) if n is not None]
    keys = frozenset(norms)
    return _LookupKey(keys=keys, unique=len(keys) == len(norms))


def _suggestion(main_col: str, lookup_col: str, m: _MainKey, lk: _LookupKey) -> JoinSuggestion:
    matched = sum(m.counts[k] for k in m.counts.keys() & lk.keys)
    return JoinSuggestion(
        main_key=main_col, lookup_key=lookup_col, matched_rows=matched,
        main_rows=m.present, match_share=ratio(matched, m.present), lookup_unique=lk.unique,
    )


def suggest_keys(
    main: LoadedTable, lookup: LoadedTable, pair: tuple[str, str] | None = None,
) -> list[JoinSuggestion]:
    """Best key pairs (top 3), or the score of one given pair."""
    if pair is not None:
        main_col, lookup_col = pair
        _check_column(main, main_col, "main")
        _check_column(lookup, lookup_col, "lookup")
        return [_suggestion(main_col, lookup_col, _main_key(main, main_col), _lookup_key(lookup, lookup_col))]

    lookups: list[tuple[str, _LookupKey]] = []
    for column in lookup.frame.columns:
        if lookup.frame[column].nunique(dropna=True) > MAX_LOOKUP_DISTINCT:
            continue
        lk = _lookup_key(lookup, column)
        if lk.unique and lk.keys:
            lookups.append((column, lk))
    if not lookups:
        return []

    ranked: list[tuple[tuple, JoinSuggestion]] = []
    for main_col in main.frame.columns:
        m = _main_key(main, main_col)
        if not m.present:
            continue
        for lookup_col, lk in lookups:
            s = _suggestion(main_col, lookup_col, m, lk)
            share = Decimal(s.match_share)
            if share < MIN_SUGGESTION_SHARE:
                continue
            differ = normalise_key(main_col) != normalise_key(lookup_col)
            ranked.append(((-share, differ, len(m.counts)), s))
    ranked.sort(key=lambda item: item[0])
    return [s for _, s in ranked[:MAX_SUGGESTIONS]]
