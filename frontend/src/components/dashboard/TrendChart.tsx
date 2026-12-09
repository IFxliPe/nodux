"use client";

import { useEffect, useRef, useState } from "react";

import type { GroupMetrics } from "@/lib/api/types";
import { formatMoney, formatMonth, formatPercent, toPlotNumber } from "@/lib/format";
import { fill } from "@/lib/i18n/app";
import type { Locale } from "@/lib/i18n/locale";
import { useAppText } from "@/lib/i18n/app/useAppText";

const HEIGHT = 240;
const PAD = { top: 16, right: 40, bottom: 28, left: 64 };

/** Every month from the first key to the last, so gaps stay visible. */
function monthRange(first: string, last: string): string[] {
  const keys: string[] = [];
  let [year, month] = first.split("-").map(Number);
  const [endYear, endMonth] = last.split("-").map(Number);
  while (year < endYear || (year === endYear && month <= endMonth)) {
    keys.push(`${year}-${String(month).padStart(2, "0")}`);
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  return keys;
}

/** A round step so the axis shows 3-5 readable ticks. */
function niceStep(max: number): number {
  const raw = max / 4;
  const power = 10 ** Math.floor(Math.log10(raw));
  const unit = raw / power;
  return (unit <= 1 ? 1 : unit <= 2 ? 2 : unit <= 5 ? 5 : 10) * power;
}

function compact(value: number, locale: Locale): string {
  const tag = locale === "en" ? "en-US" : locale;
  return new Intl.NumberFormat(tag, { notation: "compact", maximumFractionDigits: 1 }).format(value);
}

/**
 * Monthly revenue as a line. Months with no rows are not drawn as zero:
 * the line breaks there, and a note says how many months have no data.
 */
export function TrendChart({ months }: { months: GroupMetrics[] }) {
  const { t, locale } = useAppText();
  const s = t.sales;
  const month = (key: string) => formatMonth(key, locale);
  const boxRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [active, setActive] = useState<number | null>(null);

  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(box);
    return () => observer.disconnect();
  }, []);

  if (months.length < 2) {
    return (
      <p className="text-small text-fg-mute">
        {fill(s.trendNeedsTwo, {
          what: months.length === 1 ? fill(s.trendOnlyMonth, { month: month(months[0].key) }) : s.trendNoMonth,
        })}
      </p>
    );
  }

  const byKey = new Map(months.map((m) => [m.key, m]));
  const keys = monthRange(months[0].key, months[months.length - 1].key);
  const slots = keys.map((key) => byKey.get(key) ?? null);
  const missing = slots.filter((s) => s === null).length;

  const max = Math.max(...months.map((m) => toPlotNumber(m.revenue)));
  const step = niceStep(max || 1);
  const top = Math.ceil((max || 1) / step) * step;
  const ticks = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step);

  const plotW = Math.max(width - PAD.left - PAD.right, 1);
  const plotH = HEIGHT - PAD.top - PAD.bottom;
  const x = (i: number) => PAD.left + (keys.length === 1 ? plotW / 2 : (i / (keys.length - 1)) * plotW);
  const y = (v: number) => PAD.top + plotH - (v / top) * plotH;

  // One path segment per run of consecutive months with data.
  let path = "";
  slots.forEach((slot, i) => {
    if (!slot) return;
    const command = i > 0 && slots[i - 1] ? "L" : "M";
    path += `${command}${x(i).toFixed(1)},${y(toPlotNumber(slot.revenue)).toFixed(1)}`;
  });

  const labelEvery = Math.max(1, Math.ceil(keys.length / Math.max(1, Math.floor(plotW / 72))));
  const current = active === null ? null : slots[active];

  function pick(clientX: number, rect: DOMRect) {
    const ratio = (clientX - rect.left - PAD.left) / plotW;
    const index = Math.round(ratio * (keys.length - 1));
    setActive(Math.min(keys.length - 1, Math.max(0, index)));
  }

  return (
    <div>
      <div ref={boxRef} className="relative w-full">
        {width > 0 && (
          <svg
            width={width}
            height={HEIGHT}
            role="img"
            aria-label={fill(s.trendAria, { from: month(keys[0]), to: month(keys[keys.length - 1]) })}
            onPointerMove={(event) => pick(event.clientX, event.currentTarget.getBoundingClientRect())}
            onPointerLeave={() => setActive(null)}
            className="block touch-pan-y"
          >
            {ticks.map((tick) => (
              <g key={tick}>
                <line x1={PAD.left} x2={width - PAD.right} y1={y(tick)} y2={y(tick)} className="stroke-line" strokeWidth={1} />
                <text x={PAD.left - 8} y={y(tick)} dy="0.32em" textAnchor="end" className="fill-fg-mute text-[11px] tabular-nums">
                  {compact(tick, locale)}
                </text>
              </g>
            ))}
            {keys.map((key, i) =>
              i % labelEvery === 0 ? (
                <text key={key} x={x(i)} y={HEIGHT - 8} textAnchor="middle" className="fill-fg-mute text-[11px]">
                  {month(key)}
                </text>
              ) : null,
            )}
            {active !== null && (
              <line x1={x(active)} x2={x(active)} y1={PAD.top} y2={PAD.top + plotH} className="stroke-fg-mute" strokeWidth={1} strokeDasharray="3 3" />
            )}
            <path d={path} fill="none" className="stroke-accent" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
            {slots.map((slot, i) =>
              slot ? (
                <circle
                  key={keys[i]}
                  cx={x(i)}
                  cy={y(toPlotNumber(slot.revenue))}
                  r={active === i ? 5 : keys.length <= 24 || (!slots[i - 1] && !slots[i + 1]) ? 3.5 : 0}
                  className="fill-accent stroke-surface"
                  strokeWidth={2}
                />
              ) : null,
            )}
          </svg>
        )}
        {active !== null && (
          <div
            className="pointer-events-none absolute z-10 w-56 border border-line bg-page px-3 py-2 text-small tabular-nums shadow-lg"
            style={{
              // Beside the point, on the side away from it, so the line stays visible.
              left:
                x(active) + 240 < width ? x(active) + 16 : Math.max(x(active) - 240, 0),
              top: PAD.top,
            }}
          >
            <p className="font-medium text-fg">{month(keys[active])}</p>
            {current ? (
              <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 text-fg-soft">
                <dt>{s.revenue}</dt>
                <dd className="text-right text-fg">{formatMoney(current.revenue, locale)}</dd>
                <dt>{s.grossProfit}</dt>
                <dd className="text-right">{formatMoney(current.gross_profit, locale)}</dd>
                <dt>{s.margin}</dt>
                <dd className="text-right">{formatPercent(current.gross_margin, locale)}</dd>
              </dl>
            ) : (
              <p className="mt-1 text-fg-mute">{s.noRowsMonth}</p>
            )}
          </div>
        )}
      </div>
      {missing > 0 && (
        <p className="mt-2 text-small text-fg-mute">
          {fill(missing === 1 ? s.missingOne : s.missingMany, { n: missing })}
        </p>
      )}
    </div>
  );
}
