"""Rule-based insights for any dataset (no LLM).

Each insight is a code plus the numbers that triggered it; the client turns
it into a sentence. Rules run in priority order and at most MAX_INSIGHTS are
returned. Thresholds are documented in docs/METRICS.md, "Generic explorer".
"""

from app.schemas.explore import ColumnProfile, GenericInsight, Relationships, TimeSeries
from app.services.profiling import HIGH_MISSING_PCT, clean_float
from app.services.typing_rules import TypedTable

MAX_INSIGHTS = 8
STRONG_SPEARMAN = 0.5
STRONG_CRAMERS_V = 0.3
DOMINANT_MIN_CATEGORIES = 3
DOMINANT_SHARE_PCT = 50.0
OUTLIER_SHARE_PCT = 5.0
PERIOD_MIN_WITH_ROWS = 3
PERIOD_CHANGE_PCT = 20.0
SMALL_SAMPLE_ROWS = 30


def _strong_associations(rel: Relationships) -> list[GenericInsight]:
    result = []
    for pair in rel.top_pairs:
        threshold = STRONG_SPEARMAN if pair.method == "spearman" else STRONG_CRAMERS_V
        if abs(pair.value) >= threshold:
            result.append(
                GenericInsight(
                    code="strong_association",
                    params={"a": pair.a, "b": pair.b, "method": pair.method, "value": pair.value},
                )
            )
    return result


def _dominant_categories(profiles: list[ColumnProfile]) -> list[GenericInsight]:
    result = []
    for profile in profiles:
        if profile.role != "dimension" or profile.distinct < DOMINANT_MIN_CATEGORIES or not profile.top_values:
            continue
        top = profile.top_values[0]
        share = clean_float(top.count / profile.present * 100)
        if share is not None and share >= DOMINANT_SHARE_PCT:
            result.append(
                GenericInsight(
                    code="dominant_category",
                    params={"column": profile.name, "value": top.value, "share_pct": share},
                )
            )
    return result


def _outliers(profiles: list[ColumnProfile]) -> list[GenericInsight]:
    result = []
    for profile in profiles:
        if profile.numeric is None or not profile.present or not profile.numeric.outliers:
            continue
        share = clean_float(profile.numeric.outliers / profile.present * 100)
        if share is not None and share >= OUTLIER_SHARE_PCT:
            result.append(
                GenericInsight(
                    code="outliers",
                    params={"column": profile.name, "outliers": profile.numeric.outliers, "share_pct": share},
                )
            )
    return result


def _high_missing(profiles: list[ColumnProfile]) -> list[GenericInsight]:
    return [
        GenericInsight(code="high_missing", params={"column": p.name, "missing_pct": p.missing_pct})
        for p in profiles
        if p.kind != "empty" and p.missing_pct > HIGH_MISSING_PCT
    ]


def _period_change(time: TimeSeries | None) -> list[GenericInsight]:
    if time is None or sum(1 for p in time.periods if p.count) < PERIOD_MIN_WITH_ROWS:
        return []
    previous, last = time.periods[-2], time.periods[-1]
    if previous.count == 0:
        return []
    change = clean_float((last.count - previous.count) / previous.count * 100)
    if change is None or abs(change) < PERIOD_CHANGE_PCT:
        return []
    return [
        GenericInsight(
            code="period_change",
            params={"column": time.column, "from": previous.period, "to": last.period, "change_pct": change},
        )
    ]


def build_insights(
    typed: TypedTable,
    profiles: list[ColumnProfile],
    rel: Relationships,
    time: TimeSeries | None,
) -> tuple[list[GenericInsight], list[GenericInsight]]:
    """Return (insights, limitations)."""
    rows = len(typed.frame)
    if rows == 0:
        # Rows can only reach 0 through filters: the loader rejects empty files.
        return [], [GenericInsight(code="no_rows_after_filters", params={})]

    insights = (
        _strong_associations(rel)
        + _dominant_categories(profiles)
        + _outliers(profiles)
        + _high_missing(profiles)
        + _period_change(time)
    )

    limitations: list[GenericInsight] = []
    if rows < SMALL_SAMPLE_ROWS:
        limitations.append(GenericInsight(code="small_sample", params={"rows": rows}))
    for name, typing in typed.typing.items():
        if typing.ambiguous_dates:
            limitations.append(GenericInsight(code="ambiguous_dates", params={"column": name}))
    return insights[:MAX_INSIGHTS], limitations
