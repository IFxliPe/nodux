"""Assemble the dashboard pack: facts, cube, ranked candidates, layout, KPIs.

The pack is computed once per upload; the browser then only combines its
parts (docs/METRICS.md, "Dashboard pack").
"""

import hashlib

from app.schemas.dashboard import (
    AssociationData,
    BlockCandidate,
    DashboardPack,
    DatasetFacts,
    KeyOption,
    KpiSpec,
    MeasureOption,
)
from app.services.dashboard_candidates import (
    EtaScorer,
    KeyColumns,
    chosen_measures,
    has_many_missing,
    key_measures,
    key_options,
    ordered_measures,
    score_candidates,
    select_keys,
)
from app.services.dashboard_cube import build_cube
from app.services.profiling import clean_float, numeric_summary
from app.services.tabular import LoadedTable
from app.services.typing_rules import ColumnKind, TypedTable, type_table

LAYOUT_SIZE = 6
MAX_KPIS = 5
MAX_POINTS = 1000
MAX_PER_TYPE = 2  # variety: at most 2 blocks of one type, rank_bars exempt
POINT_SEED = 14
OVERVIEW_ID = "overview:-:-:-"


def _uses(candidate: BlockCandidate, column: str) -> bool:
    return column in (candidate.measure, candidate.dimension, candidate.second)


def _with_added(
    layout: list[BlockCandidate], candidates: list[BlockCandidate], added: tuple[str, ...]
) -> list[BlockCandidate]:
    """Every calculated column that has a candidate gets a block (M20).

    The visitor asked for these columns, so they do not have to win a place
    by score. A block that uses more of them, then a comparison, comes
    first. The new blocks replace the last ones without a calculated
    column; the headline stays.
    """
    wanted: list[BlockCandidate] = []
    for column in added:
        if any(_uses(block, column) for block in layout + wanted):
            continue
        options = [c for c in candidates if _uses(c, column)]
        if options:
            wanted.append(
                max(options, key=lambda c: (sum(_uses(c, name) for name in added), c.type == "rank_bars", c.score))
            )
    layout = list(layout)
    for index in range(len(layout) - 1, 0, -1):
        if len(layout) + len(wanted) <= LAYOUT_SIZE:
            break
        if not any(_uses(layout[index], name) for name in added):
            del layout[index]
    room = LAYOUT_SIZE - len(layout)
    return layout + wanted[max(0, len(wanted) - room) :]  # no room for all: the newest


def pick_layout(candidates: list[BlockCandidate], added: tuple[str, ...] = ()) -> list[str]:
    """Greedy in score order: no dimension twice in a row, one association at
    most, and at most MAX_PER_TYPE blocks of any type except rank_bars (variety).
    `added`: the calculated columns, which get a block each."""
    layout: list[BlockCandidate] = []
    previous: str | None = None
    used: dict[str, int] = {}
    for candidate in candidates:
        if len(layout) == LAYOUT_SIZE:
            break
        if candidate.dimension is not None and candidate.dimension == previous:
            continue
        count = used.get(candidate.type, 0)
        if candidate.type == "association" and count >= 1:
            continue
        if candidate.type != "rank_bars" and count >= MAX_PER_TYPE:
            continue
        used[candidate.type] = count + 1
        layout.append(candidate)
        previous = candidate.dimension
    return [block.id for block in _with_added(layout, candidates, added)]


def pick_kpis(
    candidates: list[BlockCandidate], keys: KeyColumns, added: tuple[str, ...] = ()
) -> list[KpiSpec]:
    """Row count, then up to 4 figures: the measures the visitor added (M21),
    then the best-ranked candidates."""
    booleans = {name for name, kind in keys.dimensions if kind == "boolean"}
    kpis = [KpiSpec(type="rows")] + [KpiSpec(type="mean", measure=name) for name in added[: MAX_KPIS - 1]]
    for candidate in candidates:
        if len(kpis) == MAX_KPIS:
            break
        if candidate.type in ("rank_bars", "trend", "distribution") and candidate.measure:
            kpi = KpiSpec(type="mean", measure=candidate.measure)
        elif candidate.type == "share" and candidate.dimension in booleans:
            kpi = KpiSpec(type="share", dimension=candidate.dimension, value="true")
        else:
            continue
        if kpi not in kpis:
            kpis.append(kpi)
    return kpis


def _association(typed: TypedTable, candidate: BlockCandidate) -> AssociationData:
    a, b = candidate.measure or "", candidate.second or ""
    pairs = typed.frame[[a, b]].dropna().astype("float64")
    # DataFrame.corr ranks in pandas; Series.corr(spearman) would need scipy.
    value = clean_float(pairs.corr(method="spearman").iloc[0, 1]) or 0.0
    sample = pairs.sample(n=min(MAX_POINTS, len(pairs)), random_state=POINT_SEED)
    points = sorted(zip(sample[a].tolist(), sample[b].tolist(), strict=True))
    return AssociationData(a=a, b=b, method="spearman", value=value, n=len(pairs), points=points)


def table_fingerprint(raw: bytes, sheet: str | None) -> str:
    """Identifies file + sheet, for what the browser remembers. `sheet` is the
    resolved name: resolved_sheet(loaded, sheet)."""
    return hashlib.sha256(raw + b"\0" + (sheet or "").encode()).hexdigest()[:32]


def resolved_sheet(loaded: LoadedTable, sheet: str | None) -> str | None:
    """The sheet that was read: its real name when the default one was asked for."""
    return loaded.sheet if loaded.sheet is not None else sheet


def build_pack(
    loaded: LoadedTable,
    filename: str,
    raw: bytes,
    sheet: str | None,
    overrides: dict[str, ColumnKind] | None,
    typed: TypedTable | None = None,
    keys: list[str] | None = None,
    measures: list[str] | None = None,
) -> DashboardPack:
    # `typed`, when given, must equal type_table(loaded.frame, overrides) (the cached copy).
    if typed is None:
        typed = type_table(loaded.frame, overrides)
    scorer = EtaScorer(typed)
    chosen = keys or None
    options = key_options(typed, scorer)
    measured = chosen_measures(typed, measures) if measures else None
    key_cols = select_keys(typed, scorer, chosen, options, measured)
    # Measures the automatic pick does not have: the visitor asked for them.
    automatic = key_measures(typed)
    added = tuple(name for name in key_cols.measures if name not in automatic)
    cube = build_cube(typed, key_cols)
    in_use = {d.column for d in cube.dimensions}

    known = {d.column for d in cube.dimensions} | set(key_cols.measures)
    candidates = [
        c
        for c in score_candidates(typed, key_cols, scorer)
        if all(name in known for name in (c.measure, c.dimension, c.second) if name is not None)
    ]
    layout = pick_layout(candidates, tuple(dict.fromkeys(typed.calculated + added)))
    if all(c.type == "distribution" for c in candidates):
        # Weak file: nothing to compare or follow over time. The headline
        # describes the table; distributions follow.
        overview = BlockCandidate(id=OVERVIEW_ID, type="overview", measure=None, dimension=None, second=None, score=0)
        candidates.append(overview)
        layout = [OVERVIEW_ID] + layout[: LAYOUT_SIZE - 1]

    sheet = resolved_sheet(loaded, sheet)
    facts = DatasetFacts(
        filename=filename,
        sheet=sheet,
        rows=len(typed.frame),
        columns=len(typed.frame.columns),
        fingerprint=table_fingerprint(raw, sheet),
        time_column=key_cols.time[0] if key_cols.time else None,
        grain=key_cols.time[1] if key_cols.time else None,
    )
    return DashboardPack(
        facts=facts,
        cube=cube,
        candidates=candidates,
        layout=layout,
        headline=layout[0] if layout else None,
        kpis=pick_kpis(candidates, key_cols, added),
        associations=[_association(typed, c) for c in candidates if c.type == "association"],
        extras={m.column: numeric_summary(typed.frame[m.column]) for m in cube.measures},
        key_options=[KeyOption(column=name, kind=kind, in_use=name in in_use, weak=weak) for name, kind, weak in options],
        keys_source="user" if chosen else "auto",
        measure_options=[
            MeasureOption(
                column=name,
                kind=typed.typing[name].kind,
                in_use=name in key_cols.measures,
                weak=has_many_missing(typed, name),
            )
            for name in ordered_measures(typed)
        ],
        measures_source="user" if measured else "auto",
    )
