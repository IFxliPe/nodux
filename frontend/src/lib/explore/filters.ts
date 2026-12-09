/** Cross-filter state for the explorer: a list of clauses sent to /explore. */
import type { FilterClause } from "@/lib/api/exploreTypes";

/** Same limit as the backend. */
export const MAX_FILTERS = 20;

/**
 * One eq clause per column: picking the active value removes it, picking
 * another value replaces it. Returns the same list when the limit is reached.
 */
export function toggleEq(filters: FilterClause[], column: string, value: string): FilterClause[] {
  const index = filters.findIndex((c) => c.column === column && c.op === "eq");
  if (index >= 0) {
    if (filters[index].value === value) return filters.filter((_, i) => i !== index);
    return filters.map((c, i) => (i === index ? { column, op: "eq", value } : c));
  }
  if (filters.length >= MAX_FILTERS) return filters;
  return [...filters, { column, op: "eq", value }];
}

export function removeFilter(filters: FilterClause[], index: number): FilterClause[] {
  return filters.filter((_, i) => i !== index);
}

const OP_TEXT: Record<FilterClause["op"], string> = {
  eq: "=",
  ne: "≠",
  in: "in",
  gt: ">",
  gte: "≥",
  lt: "<",
  lte: "≤",
  between: "between",
};

export function describeFilter({ column, op, value }: FilterClause): string {
  if (op === "between" && Array.isArray(value) && value.length === 2) {
    return `${column} between ${value[0]} and ${value[1]}`;
  }
  const shown = Array.isArray(value) ? value.join(", ") : String(value);
  return `${column} ${OP_TEXT[op]} ${shown}`;
}

export function isActive(filters: FilterClause[], column: string, value: string): boolean {
  return filters.some((c) => c.column === column && c.op === "eq" && c.value === value);
}
