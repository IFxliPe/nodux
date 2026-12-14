"use client";

import { useState } from "react";

import type { Measure } from "@/lib/api/askTypes";
import type { DashboardPack } from "@/lib/api/dashboardTypes";
import type { ExploreResponse } from "@/lib/api/exploreTypes";
import { remoteDrillQuery } from "@/lib/dashboard/remoteDrill";
import type { Action, BlockState, DashboardState } from "@/lib/dashboard/state";
import { formatCount, formatNumber, formatPercent } from "@/lib/format";
import { fill } from "@/lib/i18n/app";
import { useAppText } from "@/lib/i18n/app/useAppText";
import { codeKind, total, type PackCube, type Slice } from "@/lib/pack/cube";
import { roundText } from "@/lib/pack/decimal";
import { drivers, gapText } from "@/lib/pack/drivers";
import {
  associationFinding,
  distributionFinding,
  rankFinding,
  shareFinding,
  trendFinding,
} from "@/lib/pack/findings";

import {
  filtersText,
  labelText,
  numberText,
  signedText,
  type FilteredAssociation,
} from "../blockText";
import type { BlockView } from "../blockView";
import type { DrillItem } from "../DrillMenu";
import { useHover } from "../HoverContext";
import { RemoteDrill, type RemoteRequest } from "../RemoteDrill";
import type { AssociationStatus, DashboardSource } from "../useAssociation";
import { whyLines } from "../whyText";
import { WhyPopover } from "../WhyPopover";
import { Association } from "./Association";
import { BlockTable } from "./BlockTable";
import { Distribution } from "./Distribution";
import { OverviewBlock } from "./OverviewBlock";
import { AggToggle, RankBars } from "./RankBars";
import { ShareBars } from "./ShareBars";
import { TrendLine } from "./TrendLine";
import type { ChartLinks } from "./types";

type Props = {
  pack: DashboardPack;
  cube: PackCube;
  block: BlockState;
  view: BlockView;
  state: DashboardState;
  title: string;
  explore: ExploreResponse | null;
  association: { status: AssociationStatus; value: FilteredAssociation };
  source: DashboardSource;
  dispatch(action: Action): void;
  /** Codes of `column` that carry a note in this block. */
  notedFor?(column: string): ReadonlySet<number> | undefined;
  /** "Add note" from a bar menu. */
  onNote?(column: string, code: number): void;
  /** Simulator ghost bar for rank blocks. */
  ghost?: { code: number; value: string } | null;
};

/** The chart (or its table view) for one block type, wired to the linked
 * hover, the cross-filter, the brush, drill-down and "Why?". */
export function BlockChart({
  pack,
  cube,
  block,
  view,
  state,
  title,
  explore,
  association,
  source,
  dispatch,
  notedFor,
  onNote,
  ghost,
}: Props) {
  const { t, locale } = useAppText();
  const d = t.dashboard;
  const c = d.chart;
  const { hover, setHover } = useHover();
  const [remote, setRemote] = useState<RemoteRequest | null>(null);
  const { parts, slice } = view;
  const grain = pack.facts.grain;
  const dimOf = (column: string | null) => {
    const index = column === null ? undefined : cube.dimIndex.get(column);
    return index === undefined ? null : cube.dims[index];
  };
  const labelOf = (column: string, code: number) => {
    const dim = dimOf(column);
    return dim ? labelText(t, locale, dim, code, grain) : String(code);
  };
  const linksFor = (column: string | null): ChartLinks => ({
    labels: (code) => (column === null ? String(code) : labelOf(column, code)),
    highlight: hover,
    selected: column === null ? [] : (state.where[column] ?? []),
    onHover: setHover,
    onPick: (code) => {
      if (column !== null) dispatch({ type: "toggleFilter", column, code });
    },
    noted: column === null ? undefined : notedFor?.(column),
  });
  const table = block.view === "table";
  const onAgg = (agg: "mean" | "sum") =>
    dispatch({ type: "setAgg", id: block.id, agg });
  const steps = state.drill?.blockId === block.id ? state.drill.steps : [];

  /** "Drill down by …" for one bar: cube dimensions answer at once; Other
   * and dimensions dropped by the cube cap go to /query. */
  const menuFor =
    (column: string, measure: Measure) =>
    (code: number): DrillItem[] => {
      const dim = dimOf(column);
      if (!dim) return [];
      if (codeKind(dim, code) === "missing")
        return onNote ? [{ key: "note", label: t.tools.addNote, onSelect: () => onNote(column, code) }] : [];
      const used = new Set([
        column,
        ...steps.flatMap((s) => [s.dimension, s.by]),
      ]);
      const isOther = codeKind(dim, code) === "other";
      const pickText = fill(d.filterLine, {
        column,
        values: labelOf(column, code),
      });
      const remoteItem = (by: string): DrillItem => {
        const query = remoteDrillQuery(
          cube,
          slice,
          grain,
          { column, code },
          by,
          measure,
        );
        const others = filtersText(t, locale, pack, cube, slice);
        return {
          key: `remote:${by}`,
          label: fill(d.drillBy, { dimension: by }),
          reason: query === null ? d.drillUnsupported : undefined,
          onSelect: () => {
            if (query)
              setRemote({
                query,
                caption: fill(d.drillCaption, {
                  column: by,
                  filters: others ? `${pickText} · ${others}` : pickText,
                }),
              });
          },
        };
      };
      const items: DrillItem[] = [];
      // time last: double-click drills by the first item
      const order = [...cube.dims].sort(
        (a, b) => Number(a.kind === "time") - Number(b.kind === "time"),
      );
      for (const other of order) {
        if (used.has(other.column)) continue;
        items.push(
          isOther
            ? remoteItem(other.column)
            : {
                key: other.column,
                label: fill(d.drillBy, { dimension: other.column }),
                onSelect: () => {
                  setRemote(null);
                  dispatch({
                    type: "drill",
                    blockId: block.id,
                    step: { dimension: column, code, by: other.column },
                  });
                },
              },
        );
      }
      for (const dropped of pack.cube.dropped_dimensions) {
        if (!used.has(dropped)) items.push(remoteItem(dropped));
      }
      if (onNote) items.push({ key: "note", label: t.tools.addNote, onSelect: () => onNote(column, code) });
      return items;
    };
  const remoteBox = remote && (
    <RemoteDrill
      source={source}
      request={remote}
      onClose={() => setRemote(null)}
    />
  );

  switch (parts.type) {
    case "rank_bars": {
      if (!parts.measure || !parts.dimension) return null;
      const measure = parts.measure;
      const column = parts.dimension;
      const finding = rankFinding(cube, slice, measure, column, block.agg);
      const links = linksFor(column);
      const top = finding.top;
      const why =
        block.agg === "mean" &&
        top !== null &&
        top.gap !== null &&
        !/^-?0(\.0+)?$/.test(top.gap) ? (
          <WhyPopover
            title={title}
            head={fill(d.whyGroup, {
              group: labelOf(column, top.code),
              gap: signedText(top.gap, locale),
            })}
            lines={() => {
              const group: Slice = {
                where: { ...slice.where, [column]: [top.code] },
                time: slice.time,
              };
              const gap = gapText(cube, group, slice, measure);
              return gap === null
                ? []
                : whyLines(
                    t,
                    locale,
                    cube,
                    labelOf,
                    gap,
                    drivers(cube, group, slice, measure),
                  );
            }}
          />
        ) : null;
      return (
        <>
          <div className="dv-block__actions">
            <AggToggle agg={block.agg} onAgg={onAgg} />
            {why}
          </div>
          {table ? (
            <BlockTable
              caption={title}
              head={[column, c[block.agg], c.rows, c.share, c.gap]}
              rows={finding.groups.map((g) => [
                links.labels(g.code),
                numberText(g.value, locale),
                formatCount(g.n, locale),
                formatPercent(g.share, locale),
                signedText(g.gap, locale),
              ])}
            />
          ) : (
            <RankBars
              finding={finding}
              column={column}
              links={links}
              menu={menuFor(column, { agg: block.agg, column: measure })}
              ghost={ghost}
            />
          )}
          {remoteBox}
        </>
      );
    }
    case "trend": {
      const finding = trendFinding(cube, slice, parts.measure, block.agg);
      const time = view.column;
      const links = linksFor(time);
      const measure = parts.measure;
      const { first, last } = finding;
      const why =
        measure !== null &&
        block.agg === "mean" &&
        first !== null &&
        last !== null &&
        first !== last &&
        finding.direction !== "flat" ? (
          <WhyPopover
            title={title}
            head={fill(d.whyTrend, {
              last: links.labels(last),
              first: links.labels(first),
              gap: signedText(
                roundText(
                  gapText(
                    cube,
                    { where: slice.where, time: [last, last] },
                    { where: slice.where, time: [first, first] },
                    measure,
                  ) ?? "0",
                  2,
                ),
                locale,
              ),
            })}
            lines={() => {
              const end: Slice = { where: slice.where, time: [last, last] };
              const start: Slice = { where: slice.where, time: [first, first] };
              const gap = gapText(cube, end, start, measure);
              return gap === null
                ? []
                : whyLines(
                    t,
                    locale,
                    cube,
                    labelOf,
                    gap,
                    drivers(cube, end, start, measure),
                  );
            }}
          />
        ) : null;
      return (
        <>
          {(measure !== null || why) && (
            <div className="dv-block__actions">
              {measure !== null && <AggToggle agg={block.agg} onAgg={onAgg} />}
              {why}
            </div>
          )}
          {table ? (
            <BlockTable
              caption={title}
              head={[
                time ?? "",
                measure === null ? c.rows : c[block.agg],
                c.rows,
              ]}
              rows={finding.points.map((p) => [
                links.labels(p.code),
                numberText(p.value, locale),
                formatCount(p.rows, locale),
              ])}
            />
          ) : (
            <TrendLine
              finding={finding}
              links={links}
              brush={
                time === null
                  ? undefined
                  : {
                      range: state.time,
                      column: time,
                      onCommit: (range) => dispatch({ type: "setTime", range }),
                    }
              }
            />
          )}
        </>
      );
    }
    case "share": {
      if (!parts.dimension) return null;
      const column = parts.dimension;
      const finding = shareFinding(cube, slice, column);
      const links = linksFor(column);
      return (
        <>
          {table ? (
            <BlockTable
              caption={title}
              head={[column, c.rows, c.share]}
              rows={finding.groups.map((g) => [
                links.labels(g.code),
                formatCount(g.rows, locale),
                formatPercent(g.share, locale),
              ])}
            />
          ) : (
            <ShareBars
              groups={finding.groups}
              top={finding.top?.code ?? null}
              column={column}
              links={links}
              menu={menuFor(column, { agg: "count", column: null })}
            />
          )}
          {remoteBox}
        </>
      );
    }
    case "distribution": {
      if (!parts.measure) return null;
      const finding = distributionFinding(pack, cube, slice, parts.measure);
      const links = linksFor(dimOf(parts.measure) ? parts.measure : null);
      if (!table)
        return (
          <Distribution
            finding={finding}
            column={parts.measure}
            links={links}
          />
        );
      return finding.source === "cube" ? (
        <BlockTable
          caption={title}
          head={[parts.measure, c.rows, c.share]}
          rows={finding.bars.map((b) => [
            links.labels(b.code),
            formatCount(b.rows, locale),
            formatPercent(b.share, locale),
          ])}
        />
      ) : (
        <BlockTable
          caption={title}
          head={[c.range, c.count]}
          rows={finding.histogram.map((b) => [
            `${formatNumber(b.start, 2, locale)} – ${formatNumber(b.end, 2, locale)}`,
            formatCount(b.count, locale),
          ])}
        />
      );
    }
    case "association": {
      const data = pack.associations.find(
        (a) => a.a === parts.measure && a.b === parts.second,
      );
      if (!data) return null;
      const finding = associationFinding(
        data,
        association.status === "ready" ? association.value : null,
      );
      return table ? (
        <BlockTable
          caption={title}
          head={[c.pair, "ρ", "n"]}
          rows={[
            [
              `${data.a} · ${data.b}`,
              formatNumber(finding.value, 2, locale),
              formatCount(finding.n, locale),
            ],
          ]}
        />
      ) : (
        <Association
          data={data}
          finding={finding}
          status={association.status}
        />
      );
    }
    case "overview": {
      const rows = total(cube, slice).rows;
      return <OverviewBlock pack={pack} rows={rows} explore={explore} />;
    }
  }
}
