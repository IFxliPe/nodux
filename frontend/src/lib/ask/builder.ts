/**
 * State of the guided Ask builder. The builder state has the same shape as
 * the backend's draft, so a partly understood question pre-fills it.
 * Validation here only says what is missing; the backend checks the rest.
 */

import { AGGS, SHARE_AGGS, type Agg, type AskQuery, type QueryDraft } from "@/lib/api/askTypes";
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
    share: null,
  };
}

/** Aggregations that make sense for a column (all of them before one is chosen). */
export function aggsFor(column: ColumnProfile | undefined, share = false): Agg[] {
  const aggs = !column || MEASURE_KINDS.has(column.kind) ? AGGS : (["count", "distinct"] as const);
  return aggs.filter((agg) => !share || SHARE_AGGS.includes(agg));
}

/** The builder as a percentage, or as a value again. An average has no percentage: it is asked again. */
export function asShare(state: BuilderState, on: boolean): BuilderState {
  if (!on) return { ...state, share: null };
  const agg = state.agg ?? "count";
  return { ...state, agg: SHARE_AGGS.includes(agg) ? agg : null, share: state.share ?? { part: [] } };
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

/** The rules of the backend's `_check_share`, as something to choose. */
function missingInShare(state: BuilderState, part: FilterClause[]): string[] {
  // a part with no value yet is not "no part": that is a percentage of something else
  if (state.share?.part.some((c) => c.column && !filled(normalised(c)))) return ["a value for the part"];
  if (part.length > 0) return part.some((c) => state.group_by.includes(c.column)) ? ["a part on another column"] : [];
  if (state.agg === "distinct") return ["a part"];
  if (state.group_by.length === 0) return ["a group or a part"];
  return state.group_by.length > 1 ? ["one group only, or a part"] : [];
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
  const part = state.share?.part.map(normalised).filter(filled);
  if (part) missing.push(...missingInShare(state, part));
  if (missing.length > 0) return { missing };

  return {
    query: {
      measure: { agg: state.agg, column: state.agg === "count" ? null : state.column },
      group_by: [...state.group_by],
      time_grain: hasDateGroup ? state.time_grain : null,
      filters: state.filters.map(normalised).filter(filled),
      sort: state.sort,
      limit: state.limit,
      ...(part ? { share: { part } } : {}),
    },
  };
}

export function fromDraft(draft: QueryDraft): BuilderState {
  const share = draft.share ? { part: draft.share.part.map((f) => ({ ...f })) } : null;
  return {
    ...emptyBuilder(),
    ...draft,
    agg: share && draft.agg && !SHARE_AGGS.includes(draft.agg) ? null : draft.agg,
    share,
    group_by: [...draft.group_by],
    filters: draft.filters.map((f) => ({ ...f })),
  };
}
