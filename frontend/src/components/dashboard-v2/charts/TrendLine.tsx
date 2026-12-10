"use client";

import { useState } from "react";

import { useAppText } from "@/lib/i18n/app/useAppText";
import type { TimeRange } from "@/lib/pack/cube";
import { toPlotNumber } from "@/lib/pack/decimal";
import type { TrendResult } from "@/lib/pack/findings";

import { numberText } from "../blockText";
import { Brush } from "./Brush";
import { linePath } from "./geometry";
import type { ChartLinks } from "./types";

const W = 600;
const H = 160;
const PAD_X = 6;

export interface TrendBrush {
  range: TimeRange;
  column: string;
  onCommit(range: TimeRange): void;
}

/** The measure (or rows) per period; gaps where a period has no values.
 * With `brush`, a focusable track selects a time range. */
export function TrendLine({
  finding,
  links,
  brush,
}: {
  finding: TrendResult;
  links: ChartLinks;
  brush?: TrendBrush;
}) {
  const { t, locale } = useAppText();
  const points = finding.points;
  const [preview, setPreview] = useState<TimeRange | undefined>(undefined);
  const shown = brush ? (preview === undefined ? brush.range : preview) : null;
  const d = linePath(points, W, H);
  const numbers = points
    .map((p) => toPlotNumber(p.value))
    .filter((v): v is number => v !== null);
  const low = Math.min(0, ...numbers);
  const high = Math.max(...numbers);
  const span = high - low || 1;
  const x = (i: number) =>
    points.length === 1 ? W / 2 : (i / (points.length - 1)) * W;
  const y = (v: number) => H - ((v - low) / span) * H;
  const step = points.length > 1 ? W / (points.length - 1) : W;
  const first = points[0];
  const last = points[points.length - 1];
  // the peak label is the exact string of the highest point, never a float
  const peak = points.find((p) => toPlotNumber(p.value) === high) ?? null;
  const inBand = (code: number) =>
    shown !== null && code >= shown[0] && code <= shown[1];
  return (
    <figure className="dv-trend">
      <div className="dv-trend__plot">
        <svg
          viewBox={`${-PAD_X} -10 ${W + 2 * PAD_X} ${H + 20}`}
          role="img"
          aria-label={t.dashboard.chart.trendAria}
        >
          {shown !== null && (
            <rect
              className="dv-brush__band"
              x={Math.max(-PAD_X, x(shown[0]) - step / 2)}
              width={Math.min(W + 2 * PAD_X, x(shown[1]) - x(shown[0]) + step)}
              y={-10}
              height={H + 20}
            />
          )}
          <line
            x1="0"
            x2={W}
            y1={H}
            y2={H}
            className="dv-axis"
            vectorEffect="non-scaling-stroke"
          />
          {d && (
            <path
              d={d}
              pathLength={1}
              className="dv-trend__line"
              vectorEffect="non-scaling-stroke"
            />
          )}
          {points.map((p, i) => {
            const v = toPlotNumber(p.value);
            if (v === null) return null;
            const on = links.selected.includes(p.code) || inBand(p.code);
            return (
              <circle
                key={p.code}
                cx={x(i)}
                cy={y(v)}
                r={
                  on || p.code === finding.best || p.code === finding.worst
                    ? 4
                    : 2.5
                }
                className={`dv-trend__dot ${p.code === finding.worst ? "is-worst" : ""} ${on ? "is-on" : ""}`}
                vectorEffect="non-scaling-stroke"
              />
            );
          })}
          {points.map((p, i) => {
            const v = toPlotNumber(p.value);
            if (v === null || !links.noted?.has(p.code)) return null;
            return (
              <circle
                key={`note-${p.code}`}
                cx={x(i)}
                cy={y(v)}
                r={8}
                className="dv-note-ring"
                vectorEffect="non-scaling-stroke"
              />
            );
          })}
        </svg>
        {brush && (
          <Brush
            range={brush.range}
            xs={points.map((_, i) => x(i))}
            column={brush.column}
            label={links.labels}
            toX={(clientX, el) => {
              const rect = el.getBoundingClientRect();
              return (
                ((clientX - rect.left) / Math.max(1, rect.width)) *
                  (W + 2 * PAD_X) -
                PAD_X
              );
            }}
            onPreview={setPreview}
            onCommit={brush.onCommit}
          />
        )}
      </div>
      <figcaption className="dv-trend__axis">
        <span>{first ? links.labels(first.code) : ""}</span>
        <span className="tabular-nums">
          {peak
            ? `${t.dashboard.chart.max} ${numberText(peak.value, locale)}`
            : ""}
        </span>
        <span>{last ? links.labels(last.code) : ""}</span>
      </figcaption>
    </figure>
  );
}
