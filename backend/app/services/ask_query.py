"""Validate and run an Ask query on one typed file.

The query is a whitelist: every column must be one of the file's own
columns and the aggregation must suit the column kind. Nothing from the
user is evaluated (no eval, no DataFrame.query, no SQL). Rules: docs/ASK.md.
"""

from collections.abc import Mapping
from dataclasses import replace

import pandas as pd

from app.core.errors import AppError
from app.schemas.ask import AskQuery, ChartHint, QueryResult
from app.schemas.explore import FilterClause
from app.services.explore import coarser, period_axis
from app.services.filters import apply_filters
from app.services.profiling import clean_float, value_label
from app.services.typing_rules import Grain, TypedTable

DEFAULT_GROUP_LIMIT = 10
NUMERIC_AGGS = frozenset({"sum", "mean", "median", "min", "max"})
MEASURE_KINDS = frozenset({"number", "integer"})
SHARE_AGGS = frozenset({"count", "sum", "distinct"})  # a percentage of these only
SHARE_COLUMNS = ("part", "whole", "percentage")  # the value stays the last column
GROUP_KINDS = frozenset({"category", "boolean", "text", "id"})
DATE_KINDS = frozenset({"date", "datetime"})
PERIOD_FREQ = {"day": "D", "month": "M", "year": "Y"}

AGG_LABEL = {"sum": "sum", "mean": "mean", "median": "median", "min": "min", "max": "max", "distinct": "distinct"}
AGG_WORDS = {
    "sum": "Sum of",
    "mean": "Average of",
    "median": "Median of",
    "min": "Minimum of",
    "max": "Maximum of",
    "distinct": "Distinct values of",
}
OP_WORDS = {"gt": ">", "gte": ">=", "lt": "<", "lte": "<="}


def _invalid(message: str) -> AppError:
    return AppError(422, "invalid_query", message)


def _short(name: str) -> str:
    return repr(name[:80])


def settle_grain(finest: Mapping[str, Grain], query: AskQuery) -> AskQuery:
    """A year or month column takes its own grain, asked or not: a finer one
    would show months the file does not have. Other queries come back as they are."""
    if len(query.group_by) != 1 or finest.get(query.group_by[0], "day") == "day":
        return query
    own = finest[query.group_by[0]]
    grain = own if query.time_grain is None else coarser(own, query.time_grain)
    return query.model_copy(update={"time_grain": grain})


def finest_of(typed: TypedTable) -> dict[str, Grain]:
    return {name: typed.typing[name].finest for name in typed.frame.columns}


def validate_query(typed: TypedTable, query: AskQuery) -> None:
    check_query({name: typed.typing[name].kind for name in typed.frame.columns}, query)


def check_query(kinds: Mapping[str, str], query: AskQuery) -> None:
    """Raise invalid_query unless every column exists and suits its role."""
    columns = kinds
    agg, column = query.measure.agg, query.measure.column
    named = ([column] if column is not None else []) + list(query.group_by)
    for name in named:
        if name not in columns:
            raise _invalid(f"There is no column named {_short(name)} in this file.")

    if agg in NUMERIC_AGGS:
        if column is None:
            raise _invalid(f"'{agg}' needs a numeric column.")
        kind = kinds[column]
        if kind not in MEASURE_KINDS:
            raise _invalid(f"'{agg}' needs a numeric column; {_short(column)} is {kind}.")
    if agg == "distinct" and column is None:
        raise _invalid("'distinct' needs a column.")

    if len(set(query.group_by)) != len(query.group_by):
        raise _invalid("Group by each column only once.")
    dates = [name for name in query.group_by if kinds[name] in DATE_KINDS]
    for name in query.group_by:
        kind = kinds[name]
        if kind not in GROUP_KINDS and kind not in DATE_KINDS:
            raise _invalid(f"{_short(name)} is {kind}; group by a category, text or date column.")
    if dates and query.time_grain is None:
        raise _invalid(f"Grouping by the date column {_short(dates[0])} needs a time grain (day, month or year).")
    if query.time_grain is not None and (len(query.group_by) != 1 or not dates):
        raise _invalid("A time grain needs exactly one group: a date column.")
    if query.share is not None:
        _check_share(kinds, query)
    if query.compare is not None:
        _check_compare(kinds, query)


def _check_compare(kinds: Mapping[str, str], query: AskQuery) -> None:
    side, base = query.compare.side, query.compare.base
    if query.share is not None:
        raise _invalid("A query is a comparison or a percentage, not both.")
    if len(query.group_by) > 1 or query.time_grain is not None:
        raise _invalid("A comparison takes at most one group, and no time grain.")
    if not side or not base:
        raise _invalid("A comparison needs a condition for each of its two sides.")
    names = {clause.column for clause in [*side, *base]}
    if len(names) > 1:
        raise _invalid("The two sides of a comparison are conditions on one column.")
    column = side[0].column
    if column not in kinds:
        raise _invalid(f"There is no column named {_short(column)} in this file.")
    if column in query.group_by or any(clause.column == column for clause in query.filters):
        raise _invalid(f"{_short(column)} is what the comparison is about: it cannot also be a group or a filter.")
    if side == base:
        raise _invalid("The two sides of the comparison are the same.")


def _check_share(kinds: Mapping[str, str], query: AskQuery) -> None:
    agg, part = query.measure.agg, query.share.part
    if agg not in SHARE_AGGS:
        raise _invalid(f"A percentage needs a count, a sum or different values, not '{agg}'.")
    for clause in part:
        if clause.column not in kinds:
            raise _invalid(f"There is no column named {_short(clause.column)} in this file.")
        if clause.column in query.group_by:
            raise _invalid(f"{_short(clause.column)} cannot be both the part and the group.")
    if not part and len(query.group_by) != 1:
        raise _invalid("A percentage needs a part, or exactly one group.")
    if not part and agg == "distinct":
        raise _invalid("One value can be in several groups; a percentage of different values needs a part.")


def _value_name(query: AskQuery) -> str:
    agg = query.measure.agg
    return "count" if agg == "count" else f"{AGG_LABEL[agg]} of {query.measure.column}"


def aggregate(values, agg: str):
    """values: a Series or a SeriesGroupBy."""
    if agg == "count":
        return values.size()
    if agg == "distinct":
        return values.nunique()
    if agg == "sum":
        return values.sum(min_count=1)
    return getattr(values, agg)()


def cell(value: object, agg: str) -> int | float | None:
    if agg in ("count", "distinct"):
        return int(value)
    return clean_float(value)


def group_keys(typed: TypedTable, frame: pd.DataFrame, query: AskQuery) -> list[pd.Series]:
    keys = []
    for name in query.group_by:
        kind = typed.typing[name].kind
        series = frame[name]
        if kind in DATE_KINDS:
            keys.append(series.dt.to_period(PERIOD_FREQ[query.time_grain]).rename(name))
        else:
            labels = series.map(lambda v: None if v is None else value_label(v, kind)).astype(object)
            keys.append(labels.rename(name))
    return keys


def total_of(frame: pd.DataFrame, query: AskQuery) -> int | float | None:
    """The aggregation over all the rows, not rounded; NaN when there is nothing to add up."""
    agg, column = query.measure.agg, query.measure.column
    if agg == "count":
        return len(frame)
    values = frame[column]
    if agg == "distinct":
        return values.nunique()
    if agg == "sum":
        return values.sum(min_count=1)
    return getattr(values, agg)()


def _no_group(frame: pd.DataFrame, query: AskQuery) -> list[list]:
    return [[cell(total_of(frame, query), query.measure.agg)]]


def _over_time(values, grain: str):
    """The groups in date order, with a row for each period in between."""
    return values.reindex(period_axis(values.index, grain))


def ranked(values, query: AskQuery, **by):
    """The groups in order of their value, equal ones by label, cut at the limit."""
    ordered = values.sort_index().sort_values(**by, ascending=query.sort == "asc", na_position="last", kind="stable")
    return ordered.head(effective_limit(query))


def _group_hint(query: AskQuery) -> ChartHint:
    if query.time_grain is not None:
        return "line"
    return "bar" if len(query.group_by) == 1 else "table"


def _percentage(part: float, whole: float) -> float | None:
    return clean_float(100 * part / whole) if whole else None


def _execute_share(typed: TypedTable, query: AskQuery) -> tuple[QueryResult, ChartHint]:
    """Part, whole and percentage. A row without a value in the column of the
    part or of a group is in neither number."""
    filtered = apply_filters(typed, query.filters)
    part, agg, column = query.share.part, query.measure.agg, query.measure.column
    needed = list(dict.fromkeys([*(clause.column for clause in part), *query.group_by]))
    frame = filtered.frame.dropna(subset=needed)
    if agg == "sum" and (frame[column] < 0).any():
        raise AppError(
            422, "invalid_share",
            f"A percentage of {column} needs values of zero or more; this file has negative ones.",
        )  # fmt: skip
    matching = apply_filters(replace(filtered, frame=frame), part).frame
    header = [*query.group_by, *SHARE_COLUMNS]

    def result(rows: list[list]) -> QueryResult:
        return QueryResult(
            columns=header, rows=rows, rows_used=len(frame), rows_missing=len(filtered.frame) - len(frame)
        )

    def total(rows: pd.DataFrame) -> int | float:
        return _no_group(rows, query)[0][0] or 0

    if not query.group_by:
        numbers = [total(matching), total(frame)]
        return result([[*numbers, _percentage(*numbers)]]), "number"
    if frame.empty:
        return result([]), _group_hint(query)

    def per_group(rows: pd.DataFrame) -> pd.Series:
        target = rows[column] if agg != "count" else pd.Series(0, index=rows.index)
        return aggregate(target.groupby(group_keys(typed, rows, query), sort=False), agg)

    parts, wholes = per_group(matching), per_group(frame)
    table = pd.DataFrame({"part": parts.reindex(wholes.index), "whole": wholes if part else total(frame)})
    if query.time_grain is not None:
        table = _over_time(table, query.time_grain)
        if not part:
            table["whole"] = total(frame)
    table = table.fillna(0)
    table["percentage"] = 100 * table["part"] / table["whole"].where(table["whole"] != 0)
    if query.time_grain is None:
        table = ranked(table, query, by="percentage")
    rows = []
    for key, amount, whole, percentage in table.itertuples(name=None):
        labels = [str(label) for label in key] if isinstance(key, tuple) else [str(key)]
        rows.append([*labels, cell(amount, agg), cell(whole, agg), clean_float(percentage)])
    return result(rows), _group_hint(query)


def execute_query(
    typed: TypedTable, query: AskQuery, whole: TypedTable | None = None
) -> tuple[QueryResult, ChartHint]:
    """`whole` is the file before the explorer filtered it: only a comparison
    needs it, to say when a period is partly outside the file."""
    query = settle_grain(finest_of(typed), query)
    validate_query(typed, query)
    if query.compare is not None:
        from app.services.ask_compare import execute_compare  # it uses the helpers above

        return execute_compare(typed, query, whole)
    if query.share is not None:
        return _execute_share(typed, query)
    frame = apply_filters(typed, query.filters).frame
    agg, column = query.measure.agg, query.measure.column
    header = [*query.group_by, _value_name(query)]

    if not query.group_by:
        return QueryResult(columns=header, rows=_no_group(frame, query), rows_used=len(frame)), "number"

    keys = group_keys(typed, frame, query)
    target = frame[column] if column is not None and agg != "count" else pd.Series(0, index=frame.index)
    grouped = target.groupby(keys, dropna=True, sort=False)
    values = aggregate(grouped, agg) if len(frame) else pd.Series(dtype="float64")

    if query.time_grain is not None:
        rows: list[list] = []
        if len(values):
            values = _over_time(values, query.time_grain)
            if agg in ("count", "distinct"):
                values = values.fillna(0)
            rows = [[str(period), None if pd.isna(v) else cell(v, agg)] for period, v in values.items()]
        return QueryResult(columns=header, rows=rows, rows_used=len(frame)), _group_hint(query)

    values = ranked(values, query)
    rows = []
    for key, value in values.items():
        labels = list(key) if isinstance(key, tuple) else [key]
        rows.append([*labels, None if pd.isna(value) else cell(value, agg)])
    return QueryResult(columns=header, rows=rows, rows_used=len(frame)), _group_hint(query)


def _text(value: str | float) -> str:
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    return str(value)


def _describe_filter(clause: FilterClause) -> str:
    value = clause.value
    if clause.op == "eq":
        return f"{clause.column} is {_text(value)}"
    if clause.op == "ne":
        return f"{clause.column} is not {_text(value)}"
    if clause.op == "in":
        items = value if isinstance(value, list) else [value]
        return f"{clause.column} is one of {', '.join(_text(v) for v in items)}"
    if clause.op == "between":
        low, high = value if isinstance(value, list) else (value, value)
        return f"{clause.column} between {_text(low)} and {_text(high)}"
    return f"{clause.column} {OP_WORDS[clause.op]} {_text(value)}"


def _describe_share(query: AskQuery) -> str:
    """The percentage and what is the part; the groups and the whole follow."""
    agg, column = query.measure.agg, query.measure.column
    of = {"count": "rows", "sum": f"the sum of {column}", "distinct": f"distinct values of {column}"}
    text = f"Percentage of {of.get(agg, agg)}"
    if query.share.part:
        text += " where " + " and ".join(_describe_filter(f) for f in query.share.part)
    return text + ("," if query.group_by else "")


def describe_query(query: AskQuery) -> str:
    """One English sentence saying what was computed."""
    agg = query.measure.agg
    if query.share is not None:
        text = _describe_share(query)
    else:
        text = "Number of rows" if agg == "count" else f"{AGG_WORDS[agg]} {query.measure.column}"
    if query.time_grain is not None and query.group_by:
        text += f" per {query.time_grain}"
        if query.group_by[0].lower() != query.time_grain:  # not "per year of year"
            text += f" of {query.group_by[0]}"
    elif query.group_by:
        text += " by " + " and ".join(query.group_by)
    if query.compare is not None:
        side, base = (" and ".join(map(_describe_filter, part)) for part in (query.compare.side, query.compare.base))
        text += f": {side} compared with {base}"
    if query.filters:
        text += " where " if query.share is None and query.compare is None else ", among rows where "
        text += " and ".join(_describe_filter(f) for f in query.filters)
    limit = effective_limit(query)
    if limit is not None:
        text += f", {'bottom' if query.sort == 'asc' else 'top'} {limit}"
    return text


def effective_limit(query: AskQuery) -> int | None:
    """Rows kept for a grouped query; time series and single values are never cut."""
    if not query.group_by or query.time_grain is not None:
        return None
    return query.limit or DEFAULT_GROUP_LIMIT
