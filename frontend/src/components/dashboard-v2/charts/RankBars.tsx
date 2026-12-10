"use client";

import { useAppText } from "@/lib/i18n/app/useAppText";
import type { Agg, RankResult } from "@/lib/pack/findings";

import { numberText } from "../blockText";
import type { DrillItem } from "../DrillMenu";
import { BarList } from "./BarList";
import { divergingBars } from "./geometry";
import type { ChartLinks } from "./types";

/** Mean/sum switch for rank and trend blocks. */
export function AggToggle({ agg, onAgg }: { agg: Agg; onAgg(agg: Agg): void }) {
  const { t } = useAppText();
  const c = t.dashboard.chart;
  return (
    <div role="group" aria-label={c.agg} className="dv-seg">
      {(["mean", "sum"] as const).map((a) => (
        <button key={a} type="button" aria-pressed={agg === a} onClick={() => onAgg(a)}>
          {c[a]}
        </button>
      ))}
    </div>
  );
}

const GHOST_CODE = -1000;

/** Groups as bars diverging from the average line (below / average / above). */
export function RankBars({
  finding,
  column,
  links,
  menu,
  ghost,
}: {
  finding: RankResult;
  column: string;
  links: ChartLinks;
  menu?: (code: number) => DrillItem[];
  /** Simulator: a group's simulated value, drawn as a dashed ghost bar. */
  ghost?: { code: number; value: string } | null;
}) {
  const { t, locale } = useAppText();
  const c = t.dashboard.chart;
  const ghostOf = ghost ? finding.groups.find((g) => g.code === ghost.code) : undefined;
  // the ghost shares the real bars' scale, so both can be compared
  const geometry = divergingBars(
    ghostOf && ghost ? [...finding.groups, { ...ghostOf, code: GHOST_CODE, value: ghost.value }] : finding.groups,
    finding.average,
    100,
  );
  const bars = new Map(geometry.map((b) => [b.code, b]));
  const ghostBar = bars.get(GHOST_CODE);
  const topCode = finding.top?.code;
  const bottomCode = finding.bottom?.code;
  const focus = links.selected.length > 0 || links.highlight?.column === column;
  return (
    <div className={`dv-bars ${focus ? "is-focus" : ""}`}>
      <div className="dv-bars__axis" aria-hidden="true">
        <span />
        <span className="dv-bars__axisline">
          <span>{c.below}</span>
          <b>
            {c.average} {numberText(finding.average, locale)}
          </b>
          <span>{c.above}</span>
        </span>
        <span />
      </div>
      <BarList
        className="dv-bars__list"
        column={column}
        links={links}
        menu={menu}
        items={finding.groups.map((g) => {
          const bar = bars.get(g.code);
          return {
            stat: g,
            className: [
              bar?.side === "below" ? "is-below" : "",
              g.code === topCode ? "is-top" : "",
              g.code === bottomCode ? "is-bottom" : "",
              g.small ? "is-small" : "",
            ].join(" "),
            track: (
              <span className="dv-brow__track">
                {bar && bar.w > 0 && <span className="dv-brow__fill" style={{ left: `${bar.x}%`, width: `${bar.w}%` }} />}
                {ghostBar && ghost?.code === g.code && (
                  <span
                    className="dv-brow__ghost"
                    style={{ left: `${ghostBar.x}%`, width: `${Math.max(0.6, ghostBar.w)}%` }}
                  />
                )}
              </span>
            ),
            num: (
              <span className="dv-brow__num">
                {numberText(g.value, locale)}
                <small>{g.small ? c.few : `n ${g.n}`}</small>
              </span>
            ),
          };
        })}
      />
    </div>
  );
}
