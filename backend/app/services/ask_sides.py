"""Comparisons in a question: which two sides, and which one is subtracted.

"Quantity in December 2025 vs November 2025", "difference in nps between women
and men" and "how much did quantity grow in December 2025" are one figure for
two sides. The assembler (services/ask_parser.py) reads the conditions as in
any question; two of them on one column are the sides, and the others filter
both. When a side is missing or has two readings, the builder opens.
Rules: docs/ASK.md.
"""

from app.schemas.ask import Compare, ReadAs
from app.schemas.explore import FilterClause
from app.services.ask_names import is_additive
from app.services.ask_query import DATE_KINDS, MEASURE_KINDS, SHARE_AGGS
from app.services.ask_time import BareMonth, Period, period_before
from app.services.typing_rules import is_code_name

COMPARE_ROLES = frozenset({"versus", "compare", "change"})
# They name two sides, and never mean "than the period before".
_DIFFERENCE = frozenset({("difference",), ("diferencia",)})
# "The category with the highest quantity grew": the rank is not of the change.
_VERBS_OF_CHANGE = frozenset(
    (word,)
    for word in "grow grew increased decreased fell dropped changed crecio subio bajo cayo augmente".split()
)


def is_yes_no(item) -> bool:
    return item is not None and item.role == "column" and item.arg.kind == "boolean"


def _is_code(column) -> bool:
    return column.kind == "id" or (column.kind == "text" and is_code_name(column.name))


def _size(period: Period) -> tuple[int, int]:
    """Periods of one size can be compared: two months, two quarters."""
    first, last = period.first, period.last
    months = 12 * (int(last[:4]) - int(first[:4])) + (int(last[5:7]) - int(first[5:7]) if len(first) > 4 else 0)
    return len(first), months


def _text(period: Period) -> str:
    return period.first if period.first == period.last else f"{period.first} to {period.last}"


class CompareReader:
    """The comparison half of the assembler; it uses its items, filters and helpers."""

    compare: Compare | None = None
    comparing = False  # a word of comparison is there, and the question is not a percentage
    plain = False  # "compare" with no two sides: the question without that word
    two_ends = False  # a range is its two ends: "from November to December 2025"
    from_range = False
    percent = False  # "percentage change", "growth rate"

    def _start_compare(self) -> None:
        self._percent_of_change()
        roles = {item.role for item in self.items}
        if roles.isdisjoint(COMPARE_ROLES):
            return
        if "share" in roles:
            self.plain = roles.isdisjoint({"versus", "change"})
            return
        self.comparing = True
        self.two_ends = not roles.isdisjoint({"compare", "change"})
        self.moments: dict[int, Period] = {}  # the filters that are one whole period
        self._month_next_to_a_period()

    def _percent_of_change(self) -> None:
        """"Percentage change", "growth rate": a change, not a share."""
        for item, after in zip(self.items, self.items[1:], strict=False):
            for share, change in ((item, after), (after, item)):
                if share.role == "share" and change.role == "change" and share.arg.arg != "split":
                    share.role, share.used, self.percent = "percent", True, True
        self.percent = self.percent or any(i.role == "change" and "porcentual" in i.words for i in self.items)

    def _month_next_to_a_period(self) -> None:
        """"November vs December 2025": the month takes the year of the other side."""
        moments = [k for k, item in enumerate(self.items) if item.role == "period"]
        if len(moments) != 2 or (moments[0] > 0 and self.items[moments[0] - 1].role == "between"):
            return
        for bare, other in (moments, moments[::-1]):
            month, period = self.items[bare].arg, self.items[other].arg
            if not isinstance(month, BareMonth) or not isinstance(period, Period) or len(period.first) < 7:
                continue
            year, end = int(period.first[:4]), int(period.first[5:7])
            values = [f"{y}-{month.month:02d}" for y in ((year,) if month.month <= end else (year - 1, year))]
            found = [value for value in values if self._any_date_has(Period(value, value))]
            if len(found) == 1:
                self.items[bare].arg = Period(found[0], found[0])

    def _any_date_has(self, period: Period) -> bool:
        return any(self._has(name, period) for name, c in self.matcher.columns.items() if c.kind in DATE_KINDS)

    def _has(self, name: str, period: Period) -> bool:
        """Whether the dates of the column reach this period."""
        column, first, last = self.matcher.columns[name], period.first, period.last
        if column.finest != "day":
            return any(first <= known[: len(first)] and known[: len(last)] <= last for known in column.periods)
        if column.span is None:
            return False
        start, end = (day.isoformat() for day in column.span)
        return start[: len(last)] <= last and end[: len(first)] >= first

    # -- what the handlers of the assembler ask for ----------------------------

    def _add_moment(self, column: str, period: Period) -> None:
        self.moments[len(self.filters)] = period
        same = period.first == period.last
        value = period.first if same else [period.first, period.last]
        self.filters.append(FilterClause(column=column, op="eq" if same else "between", value=value))

    def _add_ends(self, column: str, first: Period, last: Period) -> None:
        self.from_range = True
        self._add_moment(column, first)
        self._add_moment(column, last)

    def _on_to(self, k: int, item) -> None:
        """"Compare women to men"."""
        before, after = self.at(k - 1), self.at(k + 1)
        if self.comparing and before is not None and after is not None:
            item.used = before.role == after.role == "value" and any(i.role == "compare" for i in self.items)

    # -- the sides ---------------------------------------------------------------

    def _read_compare(self) -> None:
        self._yes_no_conditions()
        found = self._conditions()
        several = [places for places in found.values() if len(places) > 1]
        words = [item for item in self.items if item.role in ("versus", "change")]
        if not words and not several:
            self.plain = True
            return
        if not words and self.from_range and any(self._is_date(k) for k in several[0]) and self._over_time():
            self.plain = True  # "compare quantity by month from January to June"
            return
        for item in self.items:
            item.used = item.used or item.role == "compare"
        if not words and len(several) == 1 and len(several[0]) > 2 and not self._is_date(several[0][0]):
            self._side_by_side(several[0])
            return
        if len(several) == 1:
            self._two_sides(several[0], words)
        elif not several:
            self._one_side(words)
        else:  # "women vs men in Germany vs France"
            self.blocked = True
            self._set_sides(several[0][:2])
        self._what_is_compared()

    def _over_time(self) -> bool:
        return any(self.matcher.columns[name].kind in DATE_KINDS for name in self.group_by)

    def _is_date(self, index: int) -> bool:
        return self.matcher.columns[self.filters[index].column].kind in DATE_KINDS

    def _yes_no_conditions(self) -> None:
        for k, item in enumerate(self.items):
            if is_yes_no(item) and not item.used:
                item.used = True
                self._add(k, FilterClause(column=item.arg.name, op="eq", value="true"))

    def _conditions(self) -> dict[str, list[int]]:
        """The filters that can be a side, by column, as they come in the question."""
        found: dict[str, list[int]] = {}
        for index in sorted(range(len(self.filters)), key=lambda i: self.places[i][0]):
            clause = self.filters[index]
            if index in self.moments or (clause.op == "eq" and not self._is_date(index) and isinstance(clause.value, str)):
                found.setdefault(clause.column, []).append(index)
        return found

    def _set_sides(self, chosen: list[int], base: FilterClause | None = None) -> None:
        """Move these filters to the comparison; the others stay for both sides."""
        clauses = [self.filters[index] for index in chosen] + ([base] if base is not None else [])
        self.compare = Compare(side=clauses[:1], base=clauses[1:])
        self.filters = [clause for index, clause in enumerate(self.filters) if index not in chosen]

    def _two_sides(self, chosen: list[int], words: list) -> None:
        dates = self._is_date(chosen[0])
        places = [self.places[index][0] for index in chosen]
        for item in words:
            if item.role == "change":  # growth is about time, a difference also about groups
                item.used = dates or item.words in _DIFFERENCE
            else:
                item.used = places[0] < self.items.index(item) < places[-1]
        inside = any(
            places[0] < self.places[index][0] < places[-1] for index in range(len(self.filters)) if index not in chosen
        )
        if inside or len(chosen) > 2 or len(words) > 1 + (words[0].role != words[-1].role if words else 0):
            self.blocked = True  # "women in Germany vs men": Germany for both?
        if dates:
            self._two_periods(chosen)
        else:
            self._one_period_each()
        self._set_sides(chosen[:2])

    def _two_periods(self, chosen: list[int]) -> None:
        """The later period is the side, however they are written."""
        first, second = (self.moments[index] for index in chosen[:2])
        name = self.filters[chosen[0]].column
        if _size(first) != _size(second) or not (self._has(name, first) and self._has(name, second)):
            self.blocked = True
        elif first.first < second.first:
            chosen[:2] = chosen[1::-1]
        only_compare = not any(item.role in ("versus", "change") for item in self.items)
        if self.from_range and only_compare and self.group_by:
            self.blocked = True  # "compare categories between January and March": a range, or its two ends?

    def _one_period_each(self) -> None:
        """With groups as sides, two periods on one column would leave no rows."""
        dates = [clause for index, clause in enumerate(self.filters) if self._is_date(index)]
        for clause in dates:
            others = [other for other in dates if other.column == clause.column]
            if len(others) > 1 and clause.op in ("eq", "between"):
                self.blocked = True

    def _one_side(self, words: list) -> None:
        """"How much did quantity grow in December 2025": against the period before."""
        periods = list(self.moments)
        grows = [item for item in words if item.role == "change" and item.words not in _DIFFERENCE]
        if len(words) == len(grows) == len(periods) == 1:
            period = self.moments[periods[0]]
            name, before = self.filters[periods[0]].column, period_before(period)
            if self._has(name, period) and self._has(name, before):
                grows[0].used = True
                self.read_as.append(ReadAs(code="previous", words=_text(period), value=_text(before)))
                self._add_moment(name, before)
                base = self.filters.pop()
                self._set_sides(periods, base)
                return
        self.blocked = True
        versus = next((k for k, item in enumerate(self.items) if item.role == "versus"), None)
        eligible = sorted((index for places in self._conditions().values() for index in places), key=lambda i: self.places[i])
        named = [i for i in eligible if versus is not None and self.places[i][0] < versus]
        self._set_sides(named[:1] or periods[:1])

    def _side_by_side(self, chosen: list[int]) -> None:
        """"Compare Germany, France and Spain by satisfaction": one group for each label."""
        column = self.filters[chosen[0]].column
        labels = list(dict.fromkeys(self.filters[index].value for index in chosen))
        self.filters = [clause for index, clause in enumerate(self.filters) if index not in chosen]
        self.filters.append(FilterClause(column=column, op="in", value=labels))
        if column in self.group_by:
            self.group_by.remove(column)
        self.group_by.insert(0, column)
        self._what_is_compared()

    # -- what is measured ----------------------------------------------------------

    def _what_is_compared(self) -> None:
        for item in self.items:
            if item.role == "howmuch":
                item.used = any(i.role == "change" for i in self.items)
        ranked = self._rank_of_changes()
        free = [item for item in self.items if item.role == "column" and not item.used]
        numbers = [item for item in free if item.arg.kind in MEASURE_KINDS]
        codes = [item for item in free if _is_code(item.arg)]
        groups = [item for item in free if item not in numbers and item not in codes]
        measured = numbers or codes
        if ranked:
            groups = groups if groups and not numbers else [item for item in free if item not in numbers]
            measured = numbers or [item for item in codes if item not in groups]
            if len(groups) != 1 or self.group_by:
                self.blocked = True  # "which category grew the most by region"
            for item in groups:
                item.used = True
                self._group(item.arg.name)
        names = {item.arg.name for item in measured} | ({self.column} if self.column else set())
        if len(names) > 1 or (measured and self.agg == "count") or (codes and self.agg not in (None, "distinct")):
            self.blocked = True  # "satisfaction vs nps"
        if measured and self.column is None:
            self.column = measured[0].arg.name
            if not numbers and self.agg is None:
                self.agg = "distinct"
        for item in measured:
            item.used = True
        if self.agg is None and self.column is None and any(item.role == "row" for item in self.items):
            self.agg = "count"
        self._check()
        self._default_agg()
        self._check_agg()
        if self._aggregates_changes():
            self.blocked = True
        if self.agg is None or self.ranked:
            self.blocked = True  # "Germany vs France": nothing to measure
        if self.percent and self.agg not in SHARE_AGGS:
            self.blocked = True  # an average grows in points, not in percent

    def _aggregates_changes(self) -> bool:
        """"Maximum drop", "average growth": of many changes, not the change of one figure."""
        changes = [k for k, item in enumerate(self.items) if item.role == "change"]
        for k, item in enumerate(self.items):
            agg = item.arg.arg if item.role == "agg" else None
            if not changes or agg in (None, "count", "sum", "distinct"):
                continue
            next_to_it, before = abs(k - changes[0]) == 1, k < changes[0]
            added_up = self.column is not None and is_additive(self.column)
            if agg in ("min", "max") or added_up:
                if next_to_it or before:
                    return True
            elif agg == "median" and next_to_it:
                return True
        return False

    def _rank_of_changes(self) -> bool:
        """"Grew the most", "the biggest drop", "top 3 products by growth"."""
        changes = [k for k, item in enumerate(self.items) if item.role == "change"]
        ranks = [k for k, item in enumerate(self.items) if item.role in ("most", "super", "top")]
        within = [k for k in changes if len(self.items[k].words) > 1 and "plus" in self.items[k].words]
        if not ranks and not within:
            return False
        if len(changes) != 1 or len(ranks) + len(within) != 1:
            self.blocked = True  # "top 3 products by quantity in December vs November": of which figure?
            return False
        direction = self.items[changes[0]].arg.arg
        lowest = bool(ranks) and self.items[ranks[0]].arg.arg == "asc"
        if direction == "both" or (direction == "down" and lowest):
            self.blocked = True  # "changed the most": up or down?
        if ranks:
            self.items[ranks[0]].used = True
            if not self._ranks_the_change(ranks[0], changes[0]):
                self.blocked = True
        self.sort = "asc" if direction == "down" or lowest else "desc"
        return True

    def _ranks_the_change(self, rank: int, change: int) -> bool:
        between = self.items[min(rank, change) + 1 : max(rank, change)]
        measures = all(i.role == "agg" or (i.role == "column" and i.arg.kind in MEASURE_KINDS) for i in between)
        role, verb = self.items[rank].role, self.items[change].words in _VERBS_OF_CHANGE
        if role == "most":
            return not between or (change < rank and all(i.role in ("intro", "column") for i in between))
        if role == "super":
            return not verb and (not between or (rank < change and measures))
        return not verb
