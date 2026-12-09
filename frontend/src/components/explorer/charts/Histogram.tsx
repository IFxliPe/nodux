"use client";

import { useState } from "react";

import type { HistogramBin } from "@/lib/api/exploreTypes";
import { barWidths } from "@/lib/explore/geometry";
import { formatCount, formatNumber } from "@/lib/format";

import { TableView } from "./TableView";

function range(bin: HistogramBin): string {
  return `${formatNumber(bin.start)}–${formatNumber(bin.end)}`;
}

/** Distribution of one numeric column as vertical bars, one per backend bin. */
export function Histogram({ bins, label }: { bins: HistogramBin[]; label: string }) {
  const [active, setActive] = useState<number | null>(null);
  if (bins.length === 0) return <p className="text-small text-fg-mute">No values to plot.</p>;
  const heights = barWidths(bins.map((b) => b.count));
  const detail = active === null ? null : bins[active];

  return (
    <div>
      <ul
        aria-label={`Distribution of ${label}`}
        className="ex-focus flex h-24 items-end gap-px"
        onMouseLeave={() => setActive(null)}
      >
        {bins.map((bin, i) => (
          <li
            key={`${bin.start}-${i}`}
            tabIndex={0}
            aria-label={`${range(bin)}: ${formatCount(bin.count)} rows`}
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
        <span>{formatNumber(bins[0].start)}</span>
        <span>{formatNumber(bins[bins.length - 1].end)}</span>
      </div>
      <p className="mt-1 min-h-5 text-small text-fg-mute tabular-nums">
        {detail ? `${range(detail)}: ${formatCount(detail.count)} rows` : "Hover or focus a bar for details."}
      </p>
      <TableView
        caption={`Distribution of ${label}`}
        headers={["Range", "Rows"]}
        rows={bins.map((bin, i) => ({ key: String(i), cells: [range(bin), formatCount(bin.count)] }))}
      />
    </div>
  );
}
