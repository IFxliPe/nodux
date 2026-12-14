"use client";

import { formatPercent } from "@/lib/format";
import { useAppText } from "@/lib/i18n/app/useAppText";
import { toPlotNumber } from "@/lib/pack/decimal";
import type { GroupStat } from "@/lib/pack/findings";

import type { DrillItem } from "../DrillMenu";
import { BarList } from "./BarList";
import type { ChartLinks } from "./types";

/** Row share of each group, largest first (missing kept and named). */
export function ShareBars({
  groups,
  top,
  column,
  links,
  menu,
}: {
  groups: GroupStat[];
  top: number | null;
  column: string;
  links: ChartLinks;
  menu?: (code: number) => DrillItem[];
}) {
  const { locale } = useAppText();
  const max = Math.max(
    0.0001,
    ...groups.map((g) => toPlotNumber(g.share) ?? 0),
  );
  const focus = links.selected.length > 0 || links.highlight?.column === column;
  return (
    <BarList
      className={`dv-bars__list dv-share ${focus ? "is-focus" : ""}`}
      column={column}
      links={links}
      menu={menu}
      valueInTip={false}
      items={groups.map((g) => ({
        stat: g,
        className: `${g.code === top ? "is-top" : ""} ${g.code === -1 ? "is-missing" : ""}`,
        track: (
          <span className="dv-brow__track">
            <span
              className="dv-brow__fill"
              style={{
                left: 0,
                width: `${((toPlotNumber(g.share) ?? 0) / max) * 100}%`,
              }}
            />
          </span>
        ),
        num: (
          <span className="dv-brow__num">{formatPercent(g.share, locale)}</span>
        ),
      }))}
    />
  );
}
