"use client";

import { useId, useState } from "react";

import { fill } from "@/lib/i18n/app";
import { useAppText } from "@/lib/i18n/app/useAppText";

import { LineChart } from "../charts/LineChart";
import type { PageProps } from "./types";


/** Row count or a measure's sum per period. Periods with no rows break the line. */
export function TrendsPage({ data }: PageProps) {
  const { t } = useAppText();
  const e = t.explorer;
  const [metric, setMetric] = useState("__count");
  const selectId = useId();
  const time = data.time;
  if (!time || time.periods.length === 0) {
    return <p className="text-small text-fg-mute">{e.noDated}</p>;
  }
  const sums = Object.keys(time.periods[0].sums);
  const chosen = metric === "__count" || sums.includes(metric) ? metric : "__count";
  const periods = time.periods.map((p) => p.period);
  const series = time.periods.map((p) =>
    p.count === 0 ? null : chosen === "__count" ? p.count : (p.sums[chosen] ?? null),
  );
  const label = chosen === "__count" ? e.rows : fill(e.sumOf, { column: chosen });
  const title = fill(e.seriesTitle, { label, grain: e.grain[time.grain] });

  return (
    <div>
      <label htmlFor={selectId} className="block text-small text-fg-soft">
        {e.show}
      </label>
      <select
        id={selectId}
        value={chosen}
        onChange={(event) => setMetric(event.target.value)}
        className="mt-1 min-h-11 w-full max-w-sm border border-line bg-surface px-3 text-fg"
      >
        <option value="__count">{e.rowCount}</option>
        {sums.map((key) => (
          <option key={key} value={key}>
            {fill(e.sumOf, { column: key })}
          </option>
        ))}
      </select>
      <h3 className="mt-6 font-semibold">
        {title}
      </h3>
      <p className="text-small text-fg-mute">{fill(e.byColumn, { column: time.column })}</p>
      <div className="mt-4">
        <LineChart periods={periods} series={series} label={title} />
      </div>
    </div>
  );
}
