"use client";

import { formatPercent } from "@/lib/format";
import { useAppText } from "@/lib/i18n/app/useAppText";
import { toPlotNumber } from "@/lib/pack/decimal";
import type { GroupStat } from "@/lib/pack/findings";

import type { ChartLinks } from "./types";

/** Row share of each group, largest first (missing kept and named). */
export function ShareBars({ groups, top, column, links }: { groups: GroupStat[]; top: number | null; column: string; links: ChartLinks }) {
  const { locale } = useAppText();
  const max = Math.max(0.0001, ...groups.map((g) => toPlotNumber(g.share) ?? 0));
  return (
    <ul className={`dv-bars__list dv-share ${links.selected.length > 0 ? "is-focus" : ""}`}>
      {groups.map((g) => {
        const on = links.selected.includes(g.code) || (links.highlight?.column === column && links.highlight.code === g.code);
        const width = ((toPlotNumber(g.share) ?? 0) / max) * 100;
        return (
          <li key={g.code} className={`dv-brow ${g.code === top ? "is-top" : ""} ${g.code === -1 ? "is-missing" : ""} ${on ? "is-on" : ""}`}>
            <span className="dv-brow__name" title={links.labels(g.code)}>
              {links.labels(g.code)}
            </span>
            <span className="dv-brow__track">
              <span className="dv-brow__fill" style={{ left: 0, width: `${width}%` }} />
            </span>
            <span className="dv-brow__num">{formatPercent(g.share, locale)}</span>
          </li>
        );
      })}
    </ul>
  );
}
