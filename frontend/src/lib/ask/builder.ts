/**
 * State of the guided Ask builder. The builder state has the same shape as
 * the backend's draft, so a partly understood question pre-fills it.
 * Validation here only says what is missing; the backend checks the rest.
 */

import { AGGS, type Agg, type AskQuery, type QueryDraft } from "@/lib/api/askTypes";
import type { ColumnProfile, FilterClause } from "@/lib/api/exploreTypes";

export type BuilderState = QueryDraft;

const MEASURE_KINDS = new Set(["number", "integer"]);
const DATE_KINDS = new Set(["date", "datetime"]);

export function emptyBuilder(): BuilderState {
  return {
    agg: null,
    column: null,
    group_by: [],
    time_grain: null,
    filters: [],
    sort: null,
    limit: null,
  };
}

/** Aggregations that make sense for a column (all of them before one is chosen). */
export function aggsFor(column: ColumnProfile | undefined): Agg[] {
  if (!column || MEASURE_KINDS.has(column.kind)) return [...AGGS];
  return ["count", "distinct"];
}

export function groupableColumns(cols: ColumnProfile[]): ColumnProfile[] {
  return cols.filter((c) => c.role === "dimension" || c.role === "time");
}

/** "is one of" is typed as "a, b": the backend needs a list. */
function normalised(clause: FilterClause): FilterClause {
  if (clause.op !== "in" || Array.isArray(clause.value)) return clause;
  const values = String(clause.value)
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean);
  return { ...clause, value: values };
}

function filled(clause: FilterClause): boolean {
  if (!clause.column) return false;
  const values = Array.isArray(clause.value) ? clause.value : [clause.value];
  return values.length > 0 && values.every((v) => String(v).trim() !== "");
}

export function toQuery(
  state: BuilderState,
  cols: ColumnProfile[],
): { query: AskQuery } | { missing: string[] } {
  if (!state.agg) return { missing: ["aggregation"] };
  const missing: string[] = [];
  if (state.agg !== "count" && !state.column) missing.push("column");

  const kinds = new Map(cols.map((c) => [c.name, c.kind]));
  const hasDateGroup = state.group_by.some((name) => DATE_KINDS.has(kinds.get(name) ?? ""));
  if (hasDateGroup && !state.time_grain) missing.push("time grain");
  if (hasDateGroup && state.group_by.length > 1) missing.push("only one group with a date");
  if (missing.length > 0) return { missing };

  return {
    query: {
      measure: { agg: state.agg, column: state.agg === "count" ? null : state.column },
      group_by: [...state.group_by],
      time_grain: hasDateGroup ? state.time_grain : null,
      filters: state.filters.map(normalised).filter(filled),
      sort: state.sort,
      limit: state.limit,
    },
  };
}

export function fromDraft(draft: QueryDraft): BuilderState {
  return {
    ...emptyBuilder(),
    ...draft,
    group_by: [...draft.group_by],
    filters: draft.filters.map((f) => ({ ...f })),
  };
}
