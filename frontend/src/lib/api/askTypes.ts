/**
 * Shapes of POST /datasets/query (Ask). Field names mirror
 * backend/app/schemas/ask.py; see docs/ASK.md. Numbers arrive only when
 * status is "answered".
 */

import type { FilterClause } from "./exploreTypes";

export type Agg = "count" | "sum" | "mean" | "median" | "min" | "max" | "distinct";
export type TimeGrain = "day" | "month" | "year";
export type SortOrder = "asc" | "desc";
export type ChartHint = "number" | "bar" | "line" | "table";

export const AGGS: readonly Agg[] = ["count", "sum", "mean", "median", "min", "max", "distinct"];
export const TIME_GRAINS: readonly TimeGrain[] = ["day", "month", "year"];

export interface Measure {
  agg: Agg;
  column: string | null;
}

export interface AskQuery {
  measure: Measure;
  group_by: string[];
  time_grain: TimeGrain | null;
  filters: FilterClause[];
  sort: SortOrder | null;
  limit: number | null;
}

/** What was understood so far; every field may be empty. */
export interface QueryDraft {
  agg: Agg | null;
  column: string | null;
  group_by: string[];
  time_grain: TimeGrain | null;
  filters: FilterClause[];
  sort: SortOrder | null;
  limit: number | null;
}

export interface QueryResult {
  columns: string[];
  rows: (string | number | null)[][];
  rows_used: number;
}

/** One thing Ask assumed about a question: `words` as typed (no accents), read as `value`. */
export interface ReadAs {
  /** column, label, agg, month or age today; an unknown code is not shown. */
  code: string;
  words: string;
  value: string;
}

export interface QueryResponse {
  /** Set when the server keeps the parsed table in memory (M15a). */
  table_token?: string | null;
  table_expires_in?: number | null;
  status: "answered" | "needs_builder";
  query: AskQuery | null;
  draft: QueryDraft;
  interpretation: string | null;
  confidence: number;
  language: "en" | "es" | "fr" | null;
  recognised: string[];
  unknown: string[];
  /** Empty for a query; missing from a backend older than v0.18.0. */
  read_as?: ReadAs[];
  result: QueryResult | null;
  chart_hint: ChartHint | null;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** Shallow contract check: enough to reject an unrelated JSON body. */
export function isQueryResponse(value: unknown): value is QueryResponse {
  if (!isObject(value)) return false;
  if (value.status !== "answered" && value.status !== "needs_builder") return false;
  if (!isObject(value.draft) || typeof value.confidence !== "number") return false;
  if (!Array.isArray(value.recognised) || !Array.isArray(value.unknown)) return false;
  if (value.read_as !== undefined && !Array.isArray(value.read_as)) return false;
  if (value.status === "answered") {
    const result = value.result;
    return (
      isObject(result) &&
      Array.isArray(result.columns) &&
      Array.isArray(result.rows) &&
      typeof value.interpretation === "string"
    );
  }
  return value.result === null;
}
