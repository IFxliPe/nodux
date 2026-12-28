"use client";

import { useState, type KeyboardEvent } from "react";

import { lineSegments } from "@/lib/explore/geometry";
import { formatNumber } from "@/lib/format";
import { fill } from "@/lib/i18n/app";
import { useAppText } from "@/lib/i18n/app/useAppText";

import { TableView } from "./TableView";

const W = 600;
const H = 180;

type Props = {
  periods: string[];
  /** One value per period; null means the period has no rows and breaks the line. */
  series: (number | null)[];
  label: string;
  /** How a value reads; two decimals without it. */
  format?(value: number | null): string;
  /** More about each period, said after its value ("35 of the 73 rows"). */
  notes?: string[];
  /** The table under the chart; period and value without it. */
  table?: { headers: string[]; rows: string[][] };
};

/**
 * A series over time. Hover, or focus the chart and use the arrow keys, to
 * read each period; the table view lists every value.
 */
export function LineChart({ periods, series, label, format, notes, table }: Props) {
  const { t, locale } = useAppText();
  const e = t.explorer;
  const valueText = (value: number | null) => (value === null ? e.noRows : format ? format(value) : formatNumber(value, 2, locale));
  const reading = (i: number) => (notes && series[i] !== null ? `${valueText(series[i])} (${notes[i]})` : valueText(series[i]));
  const [active, setActive] = useState<number | null>(null);
  if (periods.length === 0) return <p className="text-small text-fg-mute">{e.noPeriods}</p>;
  const segments = lineSegments(series, W, H);
  const x = (i: number) => (periods.length === 1 ? W / 2 : (i / (periods.length - 1)) * W);

  function onKey(event: KeyboardEvent<SVGSVGElement>) {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    event.preventDefault();
    const step = event.key === "ArrowRight" ? 1 : -1;
    setActive((current) =>
      Math.min(periods.length - 1, Math.max(0, (current ?? (step > 0 ? -1 : periods.length)) + step)),
    );
  }

  return (
    <div>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="none"
        role="img"
        tabIndex={0}
        aria-label={fill(e.lineAria, { label, from: periods[0], to: periods[periods.length - 1] })}
        onKeyDown={onKey}
        onBlur={() => setActive(null)}
        onPointerMove={(event) => {
          const rect = event.currentTarget.getBoundingClientRect();
          const ratio = (event.clientX - rect.left) / Math.max(rect.width, 1);
          setActive(Math.min(periods.length - 1, Math.max(0, Math.round(ratio * (periods.length - 1)))));
        }}
        onPointerLeave={() => setActive(null)}
        className="block h-44 w-full touch-pan-y overflow-visible outline-none focus-visible:ring-1 focus-visible:ring-accent"
      >
        <line x1={0} x2={W} y1={H} y2={H} className="stroke-line" strokeWidth={1} vectorEffect="non-scaling-stroke" />
        {active !== null && (
          <line
            x1={x(active)}
            x2={x(active)}
            y1={0}
            y2={H}
            className="stroke-fg-mute"
            strokeWidth={1}
            strokeDasharray="3 3"
            vectorEffect="non-scaling-stroke"
          />
        )}
        {segments.map((d) => (
          <path
            key={d}
            d={d}
            fill="none"
            className="stroke-accent"
            strokeWidth={2.5}
            strokeLinejoin="round"
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
          />
        ))}
      </svg>
      <div className="mt-1 flex justify-between text-small text-fg-mute" aria-hidden="true">
        <span>{periods[0]}</span>
        <span>{periods[periods.length - 1]}</span>
      </div>
      <p className="mt-1 min-h-5 text-small text-fg-mute tabular-nums" aria-live="polite">
        {active === null
          ? e.lineHint
          : fill(e.periodValue, { period: periods[active], value: reading(active) })}
      </p>
      <TableView
        caption={label}
        headers={table?.headers ?? [e.period, e.value]}
        rows={periods.map((p, i) => ({ key: p, cells: table?.rows[i] ?? [p, valueText(series[i])] }))}
      />
    </div>
  );
}
