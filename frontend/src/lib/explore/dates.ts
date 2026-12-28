/** What a date column can show. A year or month column has nothing finer (M22). */
import { TIME_GRAINS, type TimeGrain } from "@/lib/api/askTypes";
import type { ColumnProfile } from "@/lib/api/exploreTypes";

/**
 * Read from a value as the backend writes it ("1952", "2024-03"), so it also
 * holds for a column the visitor set to date, which has no reading note.
 */
export function finestGrain(column: ColumnProfile): TimeGrain {
  if (column.kind !== "date") return "day";
  const length = column.top_values[0]?.value.length;
  return length === 4 ? "year" : length === 7 ? "month" : "day";
}

export function grainsFor(column: ColumnProfile): TimeGrain[] {
  return TIME_GRAINS.slice(TIME_GRAINS.indexOf(finestGrain(column)));
}

/** The grain to keep when this column becomes the group; null = the visitor chooses. */
export function settledGrain(column: ColumnProfile, grain: TimeGrain | null): TimeGrain | null {
  const grains = grainsFor(column);
  if (grains.length === 1) return grains[0];
  return grain !== null && grains.includes(grain) ? grain : null;
}

/** How a filter value of this column is typed. */
export function dateFormatOf(column: ColumnProfile): string {
  return { year: "YYYY", month: "YYYY-MM", day: "YYYY-MM-DD" }[finestGrain(column)];
}
