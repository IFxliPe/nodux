"use client";

import { useAppText } from "@/lib/i18n/app/useAppText";
import type { Agg, RankResult } from "@/lib/pack/findings";

import { numberText } from "../blockText";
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

/** Groups as bars diverging from the average line (below / average / above). */
export function RankBars({
  finding,
  column,
  links,
}: {
  finding: RankResult;
  column: string;
  links: ChartLinks;
}) {
  const { t, locale } = useAppText();
  const c = t.dashboard.chart;
  const bars = new Map(divergingBars(finding.groups, finding.average, 100).map((b) => [b.code, b]));
  const topCode = finding.top?.code;
  const bottomCode = finding.bottom?.code;
  return (
    <div className={`dv-bars ${links.selected.length > 0 || links.highlight?.column === column ? "is-focus" : ""}`}>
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
      <ul className="dv-bars__list">
        {finding.groups.map((g) => {
          const bar = bars.get(g.code);
          const on = links.selected.includes(g.code) || (links.highlight?.column === column && links.highlight.code === g.code);
          const cls = [
            "dv-brow",
            bar?.side === "below" ? "is-below" : "",
            g.code === topCode ? "is-top" : "",
            g.code === bottomCode ? "is-bottom" : "",
            g.small ? "is-small" : "",
            on ? "is-on" : "",
          ].join(" ");
          return (
            <li key={g.code} className={cls}>
              <span className="dv-brow__name" title={links.labels(g.code)}>
                {links.labels(g.code)}
              </span>
              <span className="dv-brow__track">
                {bar && bar.w > 0 && <span className="dv-brow__fill" style={{ left: `${bar.x}%`, width: `${bar.w}%` }} />}
              </span>
              <span className="dv-brow__num">
                {numberText(g.value, locale)}
                <small>{g.small ? c.few : `n ${g.n}`}</small>
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
