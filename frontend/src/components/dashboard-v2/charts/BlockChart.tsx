"use client";

import type { DashboardPack } from "@/lib/api/dashboardTypes";
import type { ExploreResponse } from "@/lib/api/exploreTypes";
import type { Action, BlockState } from "@/lib/dashboard/state";
import { formatCount, formatNumber, formatPercent } from "@/lib/format";
import { useAppText } from "@/lib/i18n/app/useAppText";
import { total, type PackCube, type Slice } from "@/lib/pack/cube";
import {
  associationFinding,
  blockParts,
  distributionFinding,
  rankFinding,
  shareFinding,
  trendFinding,
} from "@/lib/pack/findings";

import { labelText, numberText, signedText, type FilteredAssociation } from "../blockText";
import type { AssociationStatus } from "../useAssociation";
import { Association } from "./Association";
import { BlockTable } from "./BlockTable";
import { Distribution } from "./Distribution";
import { OverviewBlock } from "./OverviewBlock";
import { AggToggle, RankBars } from "./RankBars";
import { ShareBars } from "./ShareBars";
import { TrendLine } from "./TrendLine";
import { NO_LINKS, type ChartLinks } from "./types";

type Props = {
  pack: DashboardPack;
  cube: PackCube;
  block: BlockState;
  slice: Slice;
  title: string;
  explore: ExploreResponse | null;
  association: { status: AssociationStatus; value: FilteredAssociation };
  dispatch(action: Action): void;
};

/** The chart (or its table view) for one block type. */
export function BlockChart({ pack, cube, block, slice, title, explore, association, dispatch }: Props) {
  const { t, locale } = useAppText();
  const c = t.dashboard.chart;
  const parts = blockParts(pack, block.id);
  const grain = pack.facts.grain;
  const linksFor = (column: string | null): ChartLinks => {
    const index = column === null ? undefined : cube.dimIndex.get(column);
    const dim = index === undefined ? null : cube.dims[index];
    return { ...NO_LINKS, labels: (code) => (dim ? labelText(t, locale, dim, code, grain) : String(code)) };
  };
  const table = block.view === "table";
  const onAgg = (agg: "mean" | "sum") => dispatch({ type: "setAgg", id: block.id, agg });

  switch (parts.type) {
    case "rank_bars": {
      if (!parts.measure || !parts.dimension) return null;
      const finding = rankFinding(cube, slice, parts.measure, parts.dimension, block.agg);
      const links = linksFor(parts.dimension);
      return (
        <>
          <AggToggle agg={block.agg} onAgg={onAgg} />
          {table ? (
            <BlockTable
              caption={title}
              head={[parts.dimension, c[block.agg], c.rows, c.share, c.gap]}
              rows={finding.groups.map((g) => [
                links.labels(g.code),
                numberText(g.value, locale),
                formatCount(g.n, locale),
                formatPercent(g.share, locale),
                signedText(g.gap, locale),
              ])}
            />
          ) : (
            <RankBars finding={finding} column={parts.dimension} links={links} />
          )}
        </>
      );
    }
    case "trend": {
      const finding = trendFinding(cube, slice, parts.measure, block.agg);
      const time = cube.dims[0]?.kind === "time" ? cube.dims[0].column : null;
      const links = linksFor(time);
      return (
        <>
          {parts.measure !== null && <AggToggle agg={block.agg} onAgg={onAgg} />}
          {table ? (
            <BlockTable
              caption={title}
              head={[time ?? "", parts.measure === null ? c.rows : c[block.agg], c.rows]}
              rows={finding.points.map((p) => [links.labels(p.code), numberText(p.value, locale), formatCount(p.rows, locale)])}
            />
          ) : (
            <TrendLine finding={finding} links={links} />
          )}
        </>
      );
    }
    case "share": {
      if (!parts.dimension) return null;
      const finding = shareFinding(cube, slice, parts.dimension);
      const links = linksFor(parts.dimension);
      return table ? (
        <BlockTable
          caption={title}
          head={[parts.dimension, c.rows, c.share]}
          rows={finding.groups.map((g) => [links.labels(g.code), formatCount(g.rows, locale), formatPercent(g.share, locale)])}
        />
      ) : (
        <ShareBars groups={finding.groups} top={finding.top?.code ?? null} column={parts.dimension} links={links} />
      );
    }
    case "distribution": {
      if (!parts.measure) return null;
      const finding = distributionFinding(pack, cube, slice, parts.measure);
      const links = linksFor(parts.measure);
      if (!table) return <Distribution finding={finding} column={parts.measure} links={links} />;
      return finding.source === "cube" ? (
        <BlockTable
          caption={title}
          head={[parts.measure, c.rows, c.share]}
          rows={finding.bars.map((b) => [links.labels(b.code), formatCount(b.rows, locale), formatPercent(b.share, locale)])}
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
      const data = pack.associations.find((a) => a.a === parts.measure && a.b === parts.second);
      if (!data) return null;
      const finding = associationFinding(data, association.status === "ready" ? association.value : null);
      return table ? (
        <BlockTable
          caption={title}
          head={[c.pair, "ρ", "n"]}
          rows={[[`${data.a} · ${data.b}`, formatNumber(finding.value, 2, locale), formatCount(finding.n, locale)]]}
        />
      ) : (
        <Association data={data} finding={finding} status={association.status} />
      );
    }
    case "overview": {
      const rows = total(cube, slice).rows;
      return <OverviewBlock pack={pack} rows={rows} explore={explore} />;
    }
  }
}
