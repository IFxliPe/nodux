"""Run an Ask comparison: one aggregation over two sides of the same rows (M25).

Difference = side - base. The percent exists only for what adds up and only
over a base above zero. Figures are rounded at the end, after the difference,
the percent and the order. Rules: docs/ASK.md.
"""

import pandas as pd

from app.schemas.ask import AskQuery, ChartHint, Compared, PartialPeriod, QueryResult
from app.schemas.explore import FilterClause
from app.services.ask_query import DATE_KINDS, SHARE_AGGS, aggregate, cell, group_keys, ranked, total_of
from app.services.filters import apply_filters, as_days
from app.services.typing_rules import TypedTable

COMPARE_COLUMNS = ("value", "base", "percent", "difference")  # the difference stays the last column
PARTIAL_FROM = 0.1  # part of the days of a period that must be outside the file


def execute_compare(
    typed: TypedTable, query: AskQuery, whole: TypedTable | None = None
) -> tuple[QueryResult, ChartHint]:
    filtered = apply_filters(typed, query.filters)
    side, base = (apply_filters(filtered, part).frame for part in (query.compare.side, query.compare.base))
    both_have_rows = len(side) > 0 and len(base) > 0
    agg = query.measure.agg

    def compared(value: float | None, other: float | None) -> list[int | float | None]:
        difference = value - other if both_have_rows and value is not None and other is not None else None
        percent = 100 * difference / other if difference is not None and agg in SHARE_AGGS and other > 0 else None
        return [_shown(value, agg), _shown(other, agg), cell(percent, "mean"), _shown(difference, agg)]

    if query.group_by:
        rows = [[str(label), *compared(*pair)] for label, *pair in _per_group(typed, side, base, query)]
    else:
        rows = [compared(_total(side, query), _total(base, query))]
    result = QueryResult(
        columns=[*query.group_by, *COMPARE_COLUMNS],
        rows=rows,
        rows_used=len(side.index.union(base.index)),
        compared=Compared(side_rows=len(side), base_rows=len(base), partial=_partial(whole or typed, query)),
    )
    return result, "table" if query.group_by else "number"


def _shown(value: float | None, agg: str) -> int | float | None:
    if value is None:
        return None
    return cell(value, agg) + 0  # "+ 0": never "-0"


def _number(value: object) -> float | None:
    return None if pd.isna(value) else float(value)


def _total(frame: pd.DataFrame, query: AskQuery) -> float | None:
    return _number(total_of(frame, query))


def _per_group(typed: TypedTable, side: pd.DataFrame, base: pd.DataFrame, query: AskQuery):
    """(label, value, base) of each group of either side, in the order of the answer."""

    def values(frame: pd.DataFrame) -> pd.Series:
        if frame.empty:
            return pd.Series(dtype="float64")
        agg = query.measure.agg
        target = frame[query.measure.column] if agg != "count" else pd.Series(0, index=frame.index)
        return aggregate(target.groupby(group_keys(typed, frame, query)[0], sort=False), agg).astype("float64")

    sides = [values(side), values(base)]
    labels = sides[0].index.union(sides[1].index)
    # A group that one side does not have adds nothing there, and has no average.
    absent = 0.0 if query.measure.agg in SHARE_AGGS else float("nan")
    table = pd.DataFrame(
        {name: found.reindex(labels, fill_value=absent) for name, found in zip(("side", "base"), sides, strict=True)}
    )
    table["difference"] = table["side"] - table["base"] if len(side) and len(base) else float("nan")
    for label, value, other, _ in ranked(table, query, by="difference").itertuples(name=None):
        yield label, _number(value), _number(other)


def _partial(typed: TypedTable, query: AskQuery) -> list[PartialPeriod]:
    """The sides whose period the file has only in part, with the file's own dates."""
    column = query.compare.side[0].column
    if typed.typing[column].kind not in DATE_KINDS or typed.typing[column].finest != "day":
        return []
    days = typed.frame[column].dropna()
    if days.empty:
        return []
    first, last = days.min().normalize(), days.max().normalize()
    found = []
    for which, clauses in (("side", query.compare.side), ("base", query.compare.base)):
        period = _period(clauses)
        if period is None or period[1] < first or period[0] > last:
            continue  # no period, or none of it is there: the side is empty
        outside = max((first - period[0]).days, 0) + max((period[1] - last).days, 0)
        if outside >= PARTIAL_FROM * ((period[1] - period[0]).days + 1):
            found.append(PartialPeriod(which=which, first=first.date().isoformat(), last=last.date().isoformat()))
    return found


def _period(clauses: list[FilterClause]) -> tuple[pd.Timestamp, pd.Timestamp] | None:
    """First and last day of a side; None when it has no beginning or no end."""
    first = last = None
    for clause in clauses:
        values = clause.value if isinstance(clause.value, list) else [clause.value]
        spans = sorted(as_days(clause.column, value) for value in values)
        if clause.op in ("eq", "between"):
            low, high = spans[0][0], spans[-1][1]
        elif clause.op in ("gt", "gte"):
            low, high = (spans[0][0] if clause.op == "gte" else spans[0][1] + pd.Timedelta(days=1)), None
        elif clause.op in ("lt", "lte"):
            low, high = None, (spans[0][1] if clause.op == "lte" else spans[0][0] - pd.Timedelta(days=1))
        else:
            return None  # "in" and "ne" are no single period
        first = low if first is None else first if low is None else max(first, low)
        last = high if last is None else last if high is None else min(last, high)
    return (first, last) if first is not None and last is not None and first <= last else None
