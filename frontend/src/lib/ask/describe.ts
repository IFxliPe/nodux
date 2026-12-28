/**
 * Ask wording that depends on the app language: what a query computes (the
 * frontend twin of the backend's English `describe_query`) and the builder's
 * missing items. Column names and values are shown exactly as written.
 */

import type { AskQuery, QueryResponse, ReadAs } from "@/lib/api/askTypes";
import type { FilterClause } from "@/lib/api/exploreTypes";
import { formatMonth } from "@/lib/format";
import { fill, type AppMessages } from "@/lib/i18n/app";
import type { Locale } from "@/lib/i18n/locale";

/** Same as the backend: grouped queries without a limit keep 10 groups. */
const DEFAULT_GROUP_LIMIT = 10;
const COMPARE: Record<string, string> = { gt: ">", gte: ">=", lt: "<", lte: "<=" };

function valueText(value: unknown): string {
  return String(value);
}

function filterText(clause: FilterClause, q: AppMessages["ask"]["query"]): string {
  const { column, op, value } = clause;
  if (op === "eq") return fill(q.eq, { column, value: valueText(value) });
  if (op === "ne") return fill(q.ne, { column, value: valueText(value) });
  if (op === "in") {
    const items = Array.isArray(value) ? value : [value];
    return fill(q.in, { column, values: items.map(valueText).join(", ") });
  }
  if (op === "between") {
    const [low, high] = Array.isArray(value) ? value : [value, value];
    return fill(q.between, { column, low: valueText(low), high: valueText(high) });
  }
  return fill(q.compare, { column, op: COMPARE[op] ?? op, value: valueText(value) });
}

export function describeQuery(query: AskQuery, t: AppMessages): string {
  const q = t.ask.query;
  const { agg, column } = query.measure;
  let text = agg === "count" ? q.count : fill(q.aggOf[agg], { column: column ?? "" });
  if (query.time_grain !== null && query.group_by.length > 0) {
    const [column] = query.group_by;
    const grain = q.grains[query.time_grain];
    // not "per year of year"
    text = [query.time_grain, grain].includes(column.toLowerCase())
      ? `${text} ${t.ask.perGrain[query.time_grain]}`
      : fill(q.perGrainOf, { text, grain, column });
  } else if (query.group_by.length > 0) {
    text = fill(q.by, { text, groups: query.group_by.join(q.and) });
  }
  if (query.filters.length > 0) {
    text = fill(q.where, { text, filters: query.filters.map((f) => filterText(f, q)).join(q.and) });
  }
  const grouped = query.group_by.length > 0 && query.time_grain === null;
  if (grouped) {
    text = fill(query.sort === "asc" ? q.bottom : q.top, { text, n: query.limit ?? DEFAULT_GROUP_LIMIT });
  }
  return text;
}

/**
 * The answer's title: in English the backend's own sentence (authoritative),
 * in Spanish and French the same sentence built here from the query.
 */
export function interpretationText(response: QueryResponse, t: AppMessages, locale: Locale): string {
  if (locale === "en" || response.query === null) return response.interpretation ?? "";
  return describeQuery(response.query, t);
}

function readAsLine({ code, words, value }: ReadAs, t: AppMessages, locale: Locale): string | null {
  const a = t.ask;
  if (code === "agg") return value === "sum" ? a.readAggSum : value === "mean" ? a.readAggMean : null;
  if (code === "month") return fill(a.readAs, { words, value: formatMonth(value, locale) });
  return ["column", "label", "age"].includes(code) ? fill(a.readAs, { words, value }) : null;
}

/** What Ask assumed about the question; the line on average or total goes last. */
export function readAsLines(response: QueryResponse, t: AppMessages, locale: Locale): string[] {
  const notes = response.read_as ?? [];
  const isAgg = (note: ReadAs) => note.code === "agg";
  const lines = [...notes.filter((n) => !isAgg(n)), ...notes.filter(isAgg)]
    .map((note) => readAsLine(note, t, locale))
    .filter((line) => line !== null);
  return [...new Set(lines)];
}

/** The same query with the total for the average, or the reverse, when the question named neither. */
export function otherAgg(response: QueryResponse): AskQuery | null {
  const { query } = response;
  if (query === null || !response.read_as?.some((note) => note.code === "agg")) return null;
  const { agg, column } = query.measure;
  if (agg !== "mean" && agg !== "sum") return null;
  return { ...query, measure: { agg: agg === "mean" ? "sum" : "mean", column } };
}

/** A missing builder item in the app language; an unknown item is shown as is. */
export function missingLabel(t: AppMessages, item: string): string {
  const items = t.ask.missingItems;
  return Object.hasOwn(items, item) ? items[item as keyof typeof items] : item;
}
