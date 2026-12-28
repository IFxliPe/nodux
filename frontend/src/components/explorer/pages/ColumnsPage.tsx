"use client";

import { useId, useState } from "react";

import type { ColumnProfile } from "@/lib/api/exploreTypes";
import { finestGrain } from "@/lib/explore/dates";
import { isActive } from "@/lib/explore/filters";
import { columnWarningLabel, derivedText, kindLabel, readingNotes } from "@/lib/explore/text";
import { fill } from "@/lib/i18n/app";
import { useAppText } from "@/lib/i18n/app/useAppText";
import { formatCount, formatNumber, formatPct } from "@/lib/format";

import { CategoryBars } from "../charts/CategoryBars";
import { Histogram } from "../charts/Histogram";
import type { PageProps } from "./types";

function Stats({ items }: { items: [string, string][] }) {
  return (
    <dl className="grid grid-cols-3 gap-x-4 gap-y-2 text-small sm:grid-cols-5">
      {items.map(([label, value]) => (
        <div key={label}>
          <dt className="text-fg-mute">{label}</dt>
          <dd className="tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function ColumnCard({ column, filters, onPick }: { column: ColumnProfile } & Omit<PageProps, "data">) {
  const titleId = useId();
  const { t, locale } = useAppText();
  const e = t.explorer;
  const num = (value: number | null) => formatNumber(value, 2, locale);
  return (
    <section aria-labelledby={titleId} className="min-w-0 border border-line px-4 py-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <h3 id={titleId} className="font-semibold break-all">
          {column.name}
        </h3>
        <span className="text-small text-fg-mute">
          {kindLabel(t, column.kind)}
          {column.overridden ? ` ${t.profile.changed}` : ""}
        </span>
      </div>
      <p className="mt-1 text-small text-fg-mute tabular-nums">
        {fill(e.missingDistinct, {
          missing: formatPct(column.missing_pct, locale),
          distinct: formatCount(column.distinct, locale),
        })}
      </p>
      {column.warnings.length > 0 && (
        <p className="mt-1 text-small text-warn">{column.warnings.map((code) => columnWarningLabel(t, code)).join(" · ")}</p>
      )}
      {readingNotes(t, column).map((note) => (
        <p key={note} className="mt-1 text-small text-fg-soft">
          {note}
        </p>
      ))}
      {(column.derived_from ?? []).map((link) => (
        <p key={`${link.relation}:${link.column}`} className="mt-1 text-small text-fg-soft">
          {derivedText(t, link)}
        </p>
      ))}
      <div className="mt-4 space-y-4">
        {column.numeric && (
          <>
            <Histogram bins={column.numeric.histogram} label={column.name} />
            <Stats
              items={[
                [e.min, num(column.numeric.min)],
                [e.median, num(column.numeric.median)],
                [e.mean, num(column.numeric.mean)],
                [e.max, num(column.numeric.max)],
                [e.std, num(column.numeric.std)],
              ]}
            />
          </>
        )}
        {column.temporal && (
          <Stats
            items={[
              [e.first, column.temporal.min],
              [e.last, column.temporal.max],
              // days between two years or two months say nothing
              ...(finestGrain(column) === "day"
                ? [[e.span, fill(e.days, { n: formatCount(column.temporal.span_days, locale) })] as [string, string]]
                : []),
            ]}
          />
        )}
        {/* Identifiers and dates repeat each value once or twice: their bars say nothing. */}
        {!column.numeric && !column.temporal && column.role !== "identifier" && column.top_values.length > 0 && (
          <CategoryBars
            column={column.name}
            values={column.top_values}
            total={column.present}
            filterable={column.role === "dimension"}
            isActive={(value) => isActive(filters, column.name, value)}
            onPick={(value) => onPick(column.name, value)}
          />
        )}
      </div>
    </section>
  );
}

/** One card per column, with its distribution or most frequent values. */
export function ColumnsPage({ data, filters, onPick }: PageProps) {
  const { t, locale } = useAppText();
  const [query, setQuery] = useState("");
  const inputId = useId();
  const needle = query.trim().toLowerCase();
  const columns = data.profile.columns.filter((c) => c.name.toLowerCase().includes(needle));

  return (
    <div>
      <label htmlFor={inputId} className="block text-small text-fg-soft">
        {t.explorer.filterColumns}
      </label>
      <input
        id={inputId}
        type="search"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        className="mt-1 min-h-11 w-full max-w-sm border border-line bg-surface px-3 text-fg"
      />
      <p className="mt-2 text-small text-fg-mute">
        {fill(t.explorer.columnsShown, {
          shown: formatCount(columns.length, locale),
          total: formatCount(data.profile.columns.length, locale),
        })}
      </p>
      <div className="mt-4 grid gap-4 xl:grid-cols-2">
        {columns.map((column) => (
          <ColumnCard key={column.name} column={column} filters={filters} onPick={onPick} />
        ))}
      </div>
    </div>
  );
}
