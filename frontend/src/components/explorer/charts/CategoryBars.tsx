"use client";

import { useState } from "react";

import type { ValueCount } from "@/lib/api/exploreTypes";
import { barWidths } from "@/lib/explore/geometry";
import { formatCount } from "@/lib/format";
import { fill } from "@/lib/i18n/app";
import { useAppText } from "@/lib/i18n/app/useAppText";

import { TableView } from "./TableView";

type Props = {
  column: string;
  values: ValueCount[];
  /** Rows with a value in this column, for the label only. */
  total: number;
  filterable: boolean;
  isActive(value: string): boolean;
  onPick(value: string): void;
};

/**
 * Most frequent values of a column as horizontal bars. When the column is a
 * dimension, each bar is a button that filters the whole explorer.
 */
export function CategoryBars({ column, values, total, filterable, isActive, onPick }: Props) {
  const { t, locale } = useAppText();
  const e = t.explorer;
  const [active, setActive] = useState<string | null>(null);
  const widths = barWidths(values.map((v) => v.count));
  const detail = values.find((v) => v.value === active) ?? null;

  const rowClass =
    "grid w-full grid-cols-[minmax(0,7rem)_1fr_auto] items-center gap-3 py-1 text-left outline-none sm:grid-cols-[minmax(0,9rem)_1fr_auto] focus-visible:ring-1 focus-visible:ring-accent";

  return (
    <div>
      <ul className="ex-focus space-y-1" onMouseLeave={() => setActive(null)}>
        {values.map((item, i) => {
          const pressed = filterable && isActive(item.value);
          const content = (
            <>
              <span className="truncate text-small text-fg-soft" title={item.value}>
                {item.value}
              </span>{" "}
              {/* the space keeps value and count apart in the accessible text ("25-34 812", not "25-34812") */}
              <span className="relative h-3" aria-hidden="true">
                <span
                  className={`absolute inset-y-0 left-0 rounded-r ${pressed ? "bg-fg" : "bg-accent"}`}
                  style={{ width: item.count > 0 ? `max(${widths[i]}%, 2px)` : 0 }}
                />
              </span>{" "}
              <span className="text-right text-small tabular-nums text-fg">{formatCount(item.count, locale)}</span>
            </>
          );
          const hover = {
            onMouseEnter: () => setActive(item.value),
            onFocus: () => setActive(item.value),
            onBlur: () => setActive(null),
          };
          return filterable ? (
            <li key={item.value}>
              <button
                type="button"
                aria-pressed={pressed}
                // The visible text (value, then count) must sit inside the name (WCAG 2.5.3).
                aria-label={`${fill(e.filterBy, { column, value: item.value })} ${formatCount(item.count, locale)}`}
                onClick={() => onPick(item.value)}
                className={`${rowClass} min-h-11 cursor-pointer ${pressed ? "bg-surface" : ""}`}
                {...hover}
              >
                {content}
              </button>
            </li>
          ) : (
            <li key={item.value} tabIndex={0} className={rowClass} {...hover}>
              {content}
            </li>
          );
        })}
      </ul>
      <p className="mt-2 min-h-5 text-small text-fg-mute tabular-nums">
        {detail
          ? fill(e.valueOfTotal, {
              value: detail.value,
              n: formatCount(detail.count, locale),
              total: formatCount(total, locale),
            })
          : filterable
            ? e.selectBar
            : fill(e.mostFrequentOutOf, { total: formatCount(total, locale) })}
      </p>
      <TableView
        caption={fill(e.mostFrequentOf, { column })}
        headers={[e.value, e.rows]}
        rows={values.map((v) => ({ key: v.value, cells: [v.value, formatCount(v.count, locale)] }))}
      />
    </div>
  );
}
