"use client";

import { useAppText } from "@/lib/i18n/app/useAppText";
import { toPlotNumber } from "@/lib/pack/decimal";
import type { TrendResult } from "@/lib/pack/findings";

import { numberText } from "../blockText";
import { linePath } from "./geometry";
import type { ChartLinks } from "./types";

const W = 600;
const H = 160;

/** The measure (or rows) per period; gaps where a period has no values. */
export function TrendLine({ finding, links }: { finding: TrendResult; links: ChartLinks }) {
  const { t, locale } = useAppText();
  const points = finding.points;
  const d = linePath(points, W, H);
  const numbers = points.map((p) => toPlotNumber(p.value)).filter((v): v is number => v !== null);
  const low = Math.min(0, ...numbers);
  const high = Math.max(...numbers);
  const span = high - low || 1;
  const x = (i: number) => (points.length === 1 ? W / 2 : (i / (points.length - 1)) * W);
  const y = (v: number) => H - ((v - low) / span) * H;
  const first = points[0];
  const last = points[points.length - 1];
  // the peak label is the exact string of the highest point, never a float
  const peak = points.find((p) => toPlotNumber(p.value) === high) ?? null;
  return (
    <figure className="dv-trend">
      <svg viewBox={`-6 -10 ${W + 12} ${H + 20}`} role="img" aria-label={t.dashboard.chart.trendAria}>
        <line x1="0" x2={W} y1={H} y2={H} className="dv-axis" vectorEffect="non-scaling-stroke" />
        {d && <path d={d} pathLength={1} className="dv-trend__line" vectorEffect="non-scaling-stroke" />}
        {points.map((p, i) => {
          const v = toPlotNumber(p.value);
          if (v === null) return null;
          const on = links.selected.includes(p.code);
          return (
            <circle
              key={p.code}
              cx={x(i)}
              cy={y(v)}
              r={on || p.code === finding.best || p.code === finding.worst ? 4 : 2.5}
              className={`dv-trend__dot ${p.code === finding.worst ? "is-worst" : ""} ${on ? "is-on" : ""}`}
              vectorEffect="non-scaling-stroke"
            />
          );
        })}
      </svg>
      <figcaption className="dv-trend__axis">
        <span>{first ? links.labels(first.code) : ""}</span>
        <span className="tabular-nums">{peak ? `${t.dashboard.chart.max} ${numberText(peak.value, locale)}` : ""}</span>
        <span>{last ? links.labels(last.code) : ""}</span>
      </figcaption>
    </figure>
  );
}

