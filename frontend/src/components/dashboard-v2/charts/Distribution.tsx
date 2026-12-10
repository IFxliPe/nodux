"use client";

import { formatCount, formatNumber } from "@/lib/format";
import { useAppText } from "@/lib/i18n/app/useAppText";
import type { DistributionResult } from "@/lib/pack/findings";

import type { ChartLinks } from "./types";

/** Columns per scale answer (from the cube) or an all-rows histogram. */
export function Distribution({ finding, column, links }: { finding: DistributionResult; column: string; links: ChartLinks }) {
  const { t, locale } = useAppText();
  const bins =
    finding.source === "cube"
      ? finding.bars.map((b) => ({
          key: String(b.code),
          code: b.code as number | null,
          count: b.rows,
          label: links.labels(b.code),
          top: finding.mode?.code === b.code,
        }))
      : finding.histogram.map((b, i) => ({
          key: `h${i}`,
          code: null,
          count: b.count,
          label: formatNumber(b.start, 2, locale),
          top: false,
        }));
  const max = Math.max(1, ...bins.map((b) => b.count));
  return (
    <div className="dv-cols" role="img" aria-label={t.dashboard.chart.distributionAria}>
      {bins.map((b) => {
        const on = b.code !== null && (links.selected.includes(b.code) || (links.highlight?.column === column && links.highlight.code === b.code));
        return (
          <div key={b.key} className={`dv-col ${b.top ? "is-top" : ""} ${on ? "is-on" : ""}`}>
            <span className="dv-col__bar" style={{ height: `${(b.count / max) * 100}%` }}>
              {finding.source === "cube" && <b>{formatCount(b.count, locale)}</b>}
            </span>
            <small title={b.label}>{b.label}</small>
          </div>
        );
      })}
    </div>
  );
}
