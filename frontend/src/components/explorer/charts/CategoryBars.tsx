"use client";

import { useState } from "react";

import type { ValueCount } from "@/lib/api/exploreTypes";
import { barWidths } from "@/lib/explore/geometry";
import { formatCount } from "@/lib/format";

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
              </span>
              <span className="relative h-3" aria-hidden="true">
                <span
                  className={`absolute inset-y-0 left-0 rounded-r ${pressed ? "bg-fg" : "bg-accent"}`}
                  style={{ width: item.count > 0 ? `max(${widths[i]}%, 2px)` : 0 }}
                />
              </span>
              <span className="text-right text-small tabular-nums text-fg">{formatCount(item.count)}</span>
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
                aria-label={`Filter ${column} = ${item.value}`}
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
          ? `${detail.value}: ${formatCount(detail.count)} of ${formatCount(total)} rows with a value`
          : filterable
            ? "Select a bar to filter every page by that value."
            : `Most frequent values, out of ${formatCount(total)} rows with a value.`}
      </p>
      <TableView
        caption={`Most frequent values of ${column}`}
        headers={["Value", "Rows"]}
        rows={values.map((v) => ({ key: v.value, cells: [v.value, formatCount(v.count)] }))}
      />
    </div>
  );
}
