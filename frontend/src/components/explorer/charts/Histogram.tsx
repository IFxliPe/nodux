"use client";

import { useState } from "react";

import type { HistogramBin } from "@/lib/api/exploreTypes";
import { barWidths } from "@/lib/explore/geometry";
import { formatCount, formatNumber } from "@/lib/format";
import { fill } from "@/lib/i18n/app";
import type { Locale } from "@/lib/i18n/locale";
import { useAppText } from "@/lib/i18n/app/useAppText";

import { TableView } from "./TableView";

function range(bin: HistogramBin, locale: Locale): string {
  return `${formatNumber(bin.start, 2, locale)}–${formatNumber(bin.end, 2, locale)}`;
}

/** Distribution of one numeric column as vertical bars, one per backend bin. */
export function Histogram({ bins, label }: { bins: HistogramBin[]; label: string }) {
  const { t, locale } = useAppText();
  const e = t.explorer;
  const rowsText = (bin: HistogramBin) => fill(e.binRows, { range: range(bin, locale), n: formatCount(bin.count, locale) });
  const [active, setActive] = useState<number | null>(null);
  if (bins.length === 0) return <p className="text-small text-fg-mute">{e.noValues}</p>;
  const heights = barWidths(bins.map((b) => b.count));
  const detail = active === null ? null : bins[active];

  return (
    <div>
      <ul
        aria-label={fill(e.distributionOf, { column: label })}
        className="ex-focus flex h-24 items-end gap-px"
        onMouseLeave={() => setActive(null)}
      >
        {bins.map((bin, i) => (
          <li
            key={`${bin.start}-${i}`}
            tabIndex={0}
            aria-label={rowsText(bin)}
            onMouseEnter={() => setActive(i)}
            onFocus={() => setActive(i)}
            onBlur={() => setActive(null)}
            className="flex h-full min-w-0 flex-1 items-end outline-none focus-visible:ring-1 focus-visible:ring-accent"
          >
            <span
              aria-hidden="true"
              className={`block w-full rounded-t-sm ${active === i ? "bg-fg" : "bg-accent"}`}
              style={{ height: bin.count > 0 ? `max(${heights[i]}%, 2px)` : 0 }}
            />
          </li>
        ))}
      </ul>
      <div className="mt-1 flex justify-between text-small text-fg-mute tabular-nums" aria-hidden="true">
        <span>{formatNumber(bins[0].start, 2, locale)}</span>
        <span>{formatNumber(bins[bins.length - 1].end, 2, locale)}</span>
      </div>
      <p className="mt-1 min-h-5 text-small text-fg-mute tabular-nums">
        {detail ? rowsText(detail) : e.barHint}
      </p>
      <TableView
        caption={fill(e.distributionOf, { column: label })}
        headers={[e.range, e.rows]}
        rows={bins.map((bin, i) => ({ key: String(i), cells: [range(bin, locale), formatCount(bin.count, locale)] }))}
      />
    </div>
  );
}
