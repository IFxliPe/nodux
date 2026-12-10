"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import { ApiError, dashboardPack } from "@/lib/api/client";
import type { DashboardPack } from "@/lib/api/dashboardTypes";
import type { ExploreResponse, KindOverrides } from "@/lib/api/exploreTypes";
import { sliceOf } from "@/lib/dashboard/state";
import { useDashboardState } from "@/lib/dashboard/useDashboardState";
import { formatCount } from "@/lib/format";
import { errorText, fill } from "@/lib/i18n/app";
import { useAppText } from "@/lib/i18n/app/useAppText";
import { usePrefersReducedMotion } from "@/lib/usePrefersReducedMotion";
import { prepareCube } from "@/lib/pack/cube";
import { blockParts, headlineFinding } from "@/lib/pack/findings";

import { OverviewPage } from "../explorer/pages/OverviewPage";
import { BlockFrame } from "./BlockFrame";
import { BlockChart } from "./charts/BlockChart";
import { blockText } from "./blockText";
import { blockView } from "./blockView";
import { visibleToFull } from "./dropIndex";
import { FilterBar } from "./FilterBar";
import { Headline } from "./Headline";
import { HoverProvider } from "./HoverContext";
import { KpiStrip } from "./KpiStrip";
import { pairRho, useAssociation, type DashboardSource } from "./useAssociation";
import { useDragReorder } from "./useDragReorder";
import { useFlip } from "./useFlip";
import "./dashboard.css";

type Props = {
  file: File;
  sheet: string | null;
  overrides: KindOverrides;
  explore: ExploreResponse | null;
  onPickExplore(column: string, value: string): void;
  onClearExploreFilters(): void;
};

type Load = {
  key: object;
  pack: DashboardPack | null;
  error: { code: string | null; message: string } | null;
};

/** The dashboard page: one /dashboard request per file, sheet and types;
 * every filter, drill and edit after that is answered from the cube. */
export function DashboardPage({ file, sheet, overrides, explore, onPickExplore, onClearExploreFilters }: Props) {
  const { t } = useAppText();
  const d = t.dashboard;
  // A new object per file/sheet/types or retry, so a late answer never wins.
  const [request, setRequest] = useState<object>({});
  const [load, setLoad] = useState<Load | null>(null);
  const key = useMemo(() => ({ file, sheet, overrides, request }), [file, sheet, overrides, request]);

  useEffect(() => {
    const controller = new AbortController();
    dashboardPack(file, { sheet, overrides }, controller.signal)
      .then((pack) => setLoad({ key, pack, error: null }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        const failure =
          error instanceof ApiError ? { code: error.code, message: error.message } : { code: null, message: "" };
        setLoad({ key, pack: null, error: failure });
      });
    return () => controller.abort();
  }, [file, sheet, overrides, key]);

  const current = load && load.key === key ? load : null;
  if (current?.error) {
    const message =
      current.error.code === null ? d.buildFailed : errorText(t, current.error.code, current.error.message);
    return (
      <div role="alert" className="mt-3 border border-warn/60 px-4 py-3">
        <p className="font-medium text-warn">{d.buildFailed}</p>
        {message !== d.buildFailed && <p className="mt-1 text-fg-soft">{message}</p>}
        <button type="button" className="btn-secondary mt-3" onClick={() => setRequest({})}>
          {t.common.retry}
        </button>
      </div>
    );
  }
  if (!current?.pack) {
    return (
      <p aria-live="polite" className="mt-3 text-small text-fg-soft">
        {d.building}
      </p>
    );
  }
  return (
    <Dashboard
      pack={current.pack}
      source={{ file, sheet, overrides }}
      explore={explore}
      onPickExplore={onPickExplore}
      onClearExploreFilters={onClearExploreFilters}
    />
  );
}

function Dashboard({
  pack,
  source,
  explore,
  onPickExplore,
  onClearExploreFilters,
}: {
  pack: DashboardPack;
  source: DashboardSource;
  explore: ExploreResponse | null;
  onPickExplore(column: string, value: string): void;
  onClearExploreFilters(): void;
}) {
  const { t, locale } = useAppText();
  const d = t.dashboard;
  const cube = useMemo(() => prepareCube(pack.cube), [pack]);
  const { state, auto, dispatch, canUndo, canRedo, announcement } = useDashboardState(pack);
  const reduced = usePrefersReducedMotion();
  const grid = useRef<HTMLDivElement>(null);
  const slice = sliceOf(state);
  const filtered = Object.keys(slice.where).length > 0 || slice.time !== null;
  const visible = state.blocks.filter((b) => !b.hidden);
  const hidden = state.blocks.filter((b) => b.hidden);
  const pairOf = (id: string) => {
    const parts = blockParts(pack, id);
    return parts.type === "association"
      ? pack.associations.find((a) => a.a === parts.measure && a.b === parts.second)
      : undefined;
  };
  const hasAssociation = visible.some((b) => pairOf(b.id) !== undefined);
  const assoc = useAssociation(source, cube, slice, pack.facts.grain, hasAssociation);
  const assocOf = (id: string) => {
    const pair = pairOf(id);
    return assoc.status === "ready" && assoc.explore && pair ? pairRho(assoc.explore, pair) : null;
  };
  const views = new Map(visible.map((b) => [b.id, blockView(pack, cube, b, state)]));
  const texts = new Map(
    visible.map((b) => {
      const view = views.get(b.id)!;
      return [b.id, blockText(t, locale, pack, cube, b, view.slice, assocOf(b.id), view.parts)];
    }),
  );

  const head = headlineFinding(
    pack,
    cube,
    slice,
    visible.map((b) => b.id),
  );
  const headline = head ? (texts.get(head.blockId)?.title ?? t.findings.empty) : t.findings.empty;
  const summary = visible
    .filter((b) => b.id !== head?.blockId)
    .map((b) => texts.get(b.id)!)
    .filter((x) => !x.empty)
    .slice(0, 3)
    .map((x) => ({ text: x.title, words: x.words }));
  const isAuto = JSON.stringify(state) === JSON.stringify(auto);
  const visibleIds = visible.map((b) => b.id);
  const moveTo = (id: string, slot: number) => {
    const to = visibleToFull(state.blocks, id, slot);
    if (to !== -1) dispatch({ type: "move", id, to });
  };
  const dnd = useDragReorder(grid, visibleIds, moveTo);
  useFlip(grid, visibleIds, reduced);
  const said = announcement
    ? fill(announcement.redo ? d.redone : d.undone, { action: d.changes[announcement.kind] })
    : "";

  return (
    <HoverProvider>
      <div className="dv-page">
        <p className="text-small text-fg-mute tabular-nums">
          {fill(d.facts, {
            rows: formatCount(pack.facts.rows, locale),
            columns: formatCount(pack.facts.columns, locale),
          })}
        </p>
        <Headline
          headline={headline}
          summary={summary}
          selected={(column, code) => (state.where[column] ?? []).includes(code)}
          onPick={(column, code) => dispatch({ type: "toggleFilter", column, code })}
        />
        <div className="dv-toolbar">
          <button
            type="button"
            className="btn-secondary dv-toolbtn"
            disabled={!canUndo}
            aria-keyshortcuts="Control+Z"
            onClick={() => dispatch({ type: "undo" })}
          >
            {d.undo}
          </button>
          <button
            type="button"
            className="btn-secondary dv-toolbtn"
            disabled={!canRedo}
            aria-keyshortcuts="Control+Y"
            onClick={() => dispatch({ type: "redo" })}
          >
            {d.redo}
          </button>
          <p className="dv-toolbar__said" aria-live="polite">
            <span key={announcement?.n}>{said}</span>
          </p>
        </div>
        <FilterBar pack={pack} cube={cube} state={state} dispatch={dispatch} />
        <KpiStrip pack={pack} cube={cube} slice={slice} filtered={filtered} />

        <div ref={grid} className="dv-grid" aria-label={d.blocks} role="region">
          {visible.map((block, index) => {
            const type = views.get(block.id)!.parts.type;
            const drag = dnd.drag;
            const rest = drag ? visibleIds.filter((id) => id !== drag.id) : [];
            const dragClass = !drag
              ? ""
              : drag.id === block.id
                ? "is-dragging"
                : drag.slot !== drag.from && rest[drag.slot] === block.id
                  ? "is-drop-before"
                  : drag.slot !== drag.from && drag.slot === rest.length && rest[rest.length - 1] === block.id
                    ? "is-drop-after"
                    : "";
            return (
              <BlockFrame
                key={block.id}
                block={block}
                text={texts.get(block.id)!}
                dispatch={dispatch}
                first={index === 0}
                last={index === visible.length - 1}
                aggOk={type === "rank_bars" || (type === "trend" && views.get(block.id)!.parts.measure !== null)}
                onMove={(delta) => moveTo(block.id, index + delta)}
                handle={dnd.enabled ? dnd.handle(block.id) : null}
                dragClass={dragClass}
              >
                <BlockChart
                  pack={pack}
                  cube={cube}
                  block={block}
                  view={views.get(block.id)!}
                  state={state}
                  title={texts.get(block.id)!.title}
                  explore={explore}
                  association={{ status: assoc.status, value: assocOf(block.id) }}
                  source={source}
                  dispatch={dispatch}
                />
              </BlockFrame>
            );
          })}
        </div>

        {hidden.length > 0 && (
          <section className="dv-hidden" aria-label={d.hiddenBlocks}>
            <h3 className="text-small font-semibold text-fg-soft">{d.hiddenBlocks}</h3>
            <ul className="mt-2 flex flex-col gap-1">
              {hidden.map((block) => (
                <li key={block.id} className="flex items-center justify-between gap-3">
                  <span className="min-w-0 truncate text-small text-fg-soft">
                    {blockText(t, locale, pack, cube, block, slice).title}
                  </span>
                  <button
                    type="button"
                    className="link-quiet text-small"
                    onClick={() => dispatch({ type: "show", id: block.id })}
                  >
                    {d.show}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
        {!isAuto && (
          <button type="button" className="link-quiet mt-4 text-small" onClick={() => dispatch({ type: "restore" })}>
            {d.restore}
          </button>
        )}

        {explore && (
          <section className="dv-about" aria-labelledby="dv-about-title">
            <h3 id="dv-about-title" className="text-lg font-semibold">
              {d.about}
            </h3>
            {explore.filters.length === 0 ? (
              <div className="mt-3">
                <OverviewPage data={explore} filters={[]} onPick={onPickExplore} onClear={onClearExploreFilters} />
              </div>
            ) : (
              <p className="mt-2 text-small text-fg-soft">
                {d.aboutFiltered}{" "}
                <button type="button" className="link-quiet" onClick={onClearExploreFilters}>
                  {d.clearExploreFilters}
                </button>
              </p>
            )}
          </section>
        )}
      </div>
    </HoverProvider>
  );
}
