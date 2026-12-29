"""Percentages in a question: which rows are the part and which are the whole.

"Percentage of women in Germany" is women among the people of Germany;
"what percentage of women are in Germany" is Germans among the women: the
verb splits the question. The assembler (services/ask_parser.py) reads the
conditions as in any question; this module puts each one in the part or in
the whole, and opens the builder when both fit. Rules: docs/ASK.md.
"""

from app.schemas.ask import MAX_PART, Share
from app.schemas.explore import FilterClause
from app.services.ask_names import can_be_shared
from app.services.typing_rules import is_code_name

MEASURES = frozenset({"number", "integer"})
DATES = frozenset({"date", "datetime"})
# "Women in Germany": the words that may lead to the whole. "From" and "with"
# also describe the women themselves, so they open the builder.
_PLACE_WORDS = frozenset({(w,) for w in ("in", "where", "among", "for", "en", "donde", "para", "dans", "pour", "chez")})
# "Not" may belong to the part ("women not subscribed").
_PLAIN_NOT = frozenset({("not",), ("not", "from")})
# Fillers that split a share question too; the verbs of the table need a condition after them.
_VERBS = frozenset(
    (word,)
    for word in (
        "is are was were has have had that answered responded "
        "es son fue que tiene tienen respondieron est sont ont qui"
    ).split()
) | {("ont", "repondu")}
# "Women who responded" are just the women of the file.
_RELATIVE = frozenset({("who",), ("that",), ("que",), ("qui",)})
_RESPONDED = frozenset({("answered",), ("responded",), ("respondieron",), ("ont", "repondu")})
_SKIPPED = ("stop", "filler", "verb")
_CONDITIONS = ("value", "ne", "cmp", "age", "period", "when", "between")


def settle_words(items: list, matcher) -> None:
    """Verbs without a condition after them are unknown words; a share word
    that is part of a column name is that column in "average rate"."""
    averaged = any(item.role == "agg" and item.arg.arg in ("mean", "median", "min", "max") for item in items)
    for k, item in enumerate(items):
        if item.role == "verb" and not _asks(items[k + 1 :]):
            item.role = "unknown"
        elif item.role in ("share", "change") and averaged and (named := matcher.named(item.words)) is not None:
            item.role, item.arg, item.read_as = named.role, named.arg, named.read_as


def _asks(after: list) -> bool:
    """Whether a condition follows: "live in Germany", "use the app", "come from people over 40"."""
    said = [item for item in after if item.role not in _SKIPPED]
    while said and said[0].role in ("intro", "column") and not _is_yes_no(said[0]):
        said.pop(0)
    return bool(said) and (said[0].role in _CONDITIONS or _is_yes_no(said[0]))


def _is_yes_no(item) -> bool:
    return item.role == "column" and item.arg.kind == "boolean"


def mark_predicate(items: list) -> None:
    """What comes after "percentage of <somebody> are ..." is said of them."""
    share = split = False
    said: list = []
    for item, before, after in zip(items, [None, *items], [*items[1:], None], strict=False):
        if item.role == "share":
            share = True
        elif item.words in _RELATIVE and after is not None and after.words in _RESPONDED:
            continue
        elif item.words in _RESPONDED and before is not None and before.words in _RELATIVE:
            continue
        elif item.role == "verb" or item.words in _VERBS:
            names_a_filter = len(said) > 1 and said[-1].role == "column" and said[-2].role == "intro"
            split = split or (bool(said) and not names_a_filter)  # "where country is Germany"
        elif item.role not in _SKIPPED and share:
            item.predicate = split
            said.append(item)


class ShareReader:
    """The share half of the assembler; it uses its items, filters and helpers."""

    share: Share | None = None

    def _read_share(self, at: int) -> None:
        word = self.items[at]
        kind = word.arg.arg
        self.share = Share()
        word.used = kind != "rate" or any(
            item is not None and _is_yes_no(item) for item in (self.at(at - 1), self.at(at + 1))
        )
        before = self.at(at - 1)
        if before is not None and before.role == "literal":
            self.blocked = True  # "50 percent of women"
        if self.agg not in (None, "sum") or sum(item.role == "share" for item in self.items) > 1:
            self.blocked = True  # "average percentage"
        self.agg = None
        self._share_subject(at)
        self._share_groups(at)
        self._yes_no_filters()
        sides = self._sides(at, kind)
        part = [clause for clause, side in zip(self.filters, sides, strict=True) if side == "part"]
        whole = [clause for clause, side in zip(self.filters, sides, strict=True) if side == "whole"]
        columns = {clause.column for clause in part}
        if len(columns) > 1 or columns & {clause.column for clause in whole} or len(part) > MAX_PART:
            self.blocked = True  # "are women in Germany"
        if not part and not self.group_by:
            self.blocked = True
        if len(part) + len(whole) == len(self.filters) and len(part) <= MAX_PART:
            self.share, self.filters = Share(part=part), whole

    def _share_subject(self, at: int) -> None:
        """What is added up: rows, the sum of a column, or different orders."""
        free = [(k, item) for k, item in enumerate(self.items) if item.role == "column" and not item.used]
        measures = [item for _, item in free if item.arg.kind in MEASURES]
        codes = [
            item for k, item in free
            if k > at and item.arg.kind not in (*MEASURES, *DATES)
            and (item.arg.kind == "id" or is_code_name(item.arg.name))
        ]  # fmt: skip
        if len(measures) + len(codes) > 1:
            self.blocked = True
        elif measures:
            measures[0].used = True
            self.agg, self.column = "sum", measures[0].arg.name
            if not can_be_shared(self.column):
                self.blocked = True  # "percentage of nps"
        elif codes:
            codes[0].used = True
            self.agg, self.column = "distinct", codes[0].arg.name
        self.agg = self.agg or "count"
        subject = self.at(at + 1)
        if self.agg == "count" and subject is not None and subject.role == "column" and can_be_shared(subject.arg.name):
            self.blocked = True  # "percentage of spend over 50": of the rows, or of the money?

    def _share_groups(self, at: int) -> None:
        """"By country", or the country of "which country has the highest share"."""
        if self.super is not None:
            if self.sort not in (None, self.super):
                self.blocked = True
            self.sort = self.super
        for k, item in enumerate(self.items):
            if item.role != "column" or item.used or _is_yes_no(item):
                continue
            item.used = True
            before = self.at(k - 1)
            together = before is not None and before.role == "column" and before.arg.name in self.group_by
            if not together and (k > at or self.sort is None or self.group_by):
                self.blocked = True  # "percentage of products in Electronics"
            self._group(item.arg.name)

    def _yes_no_filters(self) -> None:
        for k, item in enumerate(self.items):
            if _is_yes_no(item) and not item.used:
                item.used = True
                if any(clause.column == item.arg.name for clause in self.filters):
                    self.blocked = True
                self._add(k, FilterClause(column=item.arg.name, op="eq", value="true"))

    def _sides(self, at: int, kind: str) -> list[str]:
        """"part", "whole" or "" (two readings) for each filter."""
        if kind == "split":
            if any(self.items[k].predicate for places in self.places for k in places):
                self.blocked = True
            return ["whole"] * len(self.filters)  # "breakdown of women by country"
        said = any(self.items[places[0]].predicate for places in self.places)
        named = any(places[-1] == at - 1 and self._lead(places[0]) not in _PLACE_WORDS for places in self.places)
        sides = [self._side(at, places, said, named) for places in self.places]
        # A period is the whole when something else is the part.
        periods = [self.matcher.columns[clause.column].kind in DATES for clause in self.filters]
        others = any(side == "part" and not period for side, period in zip(sides, periods, strict=True))
        if others:
            sides = ["whole" if period else side for side, period in zip(sides, periods, strict=True)]
        if "" in sides:
            self.blocked = True
        return sides

    def _side(self, at: int, places: list[int], said: bool, named: bool) -> str:
        """`said`: a verb splits the question; `named`: the part is right before the share word."""
        first = places[0]
        if len({(k > at, self.items[k].predicate) for k in places}) > 1:
            return ""  # one column on both sides: "percentage of women are men"
        if first < at:
            if self._lead(first) in _PLACE_WORDS:
                return "whole"  # "in Germany, what percentage ..."
            return "part" if places[-1] == at - 1 and not said else ""  # "women percentage"
        if said:
            return "part" if self.items[first].predicate else "whole"
        group = next((k for k in range(at + 1, len(self.items)) if self.items[k].role in ("group", "every")), None)
        if named or (group is not None and first > group):
            return "whole" if self._leads_to_whole(first) else ""
        if self._subject_is_condition(at):
            if self._run_from(at + 1, first):
                between = self.items[first : places[-1]]
                return "" if any(item.role == "intro" for item in between) else "part"  # "Canada in Germany"
            return "whole" if self._leads_to_whole(first) else ""
        if self.sort is not None and self._lead(first) in _PLACE_WORDS:
            return ""  # "which product has the highest share of units in Electronics"
        return "part" if group is None else ""  # "respondents from Germany by channel"

    def _subject_is_condition(self, at: int) -> bool:
        subject = self.at(at + 1)
        return subject is not None and (subject.role in ("value", "ne") or _is_yes_no(subject))

    def _run_from(self, start: int, k: int) -> bool:
        """Whether the condition at k is the subject that starts right after the share word."""
        return k == start or (self.items[start].role == "column" and k == start + 1)

    def _lead(self, k: int) -> tuple[str, ...]:
        """The word that leads to the condition at k ("in", past "country")."""
        k -= 1
        while (item := self.at(k)) is not None and item.role == "column" and item.arg.kind != "boolean":
            k -= 1
        return item.words if item is not None else ()

    def _leads_to_whole(self, k: int) -> bool:
        item = self.items[k]
        if item.role == "ne":
            after = self.at(k + 1)
            return item.words not in _PLAIN_NOT and not (after is not None and _is_yes_no(after))
        if item.role == "between":  # two dates, or the ages of the women?
            following = self.at(k + 1)
            return following is not None and following.role == "period"
        return item.role in ("period", "when") or self._lead(k) in _PLACE_WORDS
