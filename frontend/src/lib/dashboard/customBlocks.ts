/**
 * Blocks the person adds (Ctrl+K "Add block" or a pinned Ask answer). They
 * use the candidate id format and are answered from the cube like any
 * automatic block, so a custom id is valid when its columns are in the cube.
 */
import type { AskQuery } from "@/lib/api/askTypes";
import type { DashboardPack } from "@/lib/api/dashboardTypes";
import { parseCandidate, type Agg } from "@/lib/pack/findings";

export type CustomType = "rank_bars" | "share" | "trend";

export function customId(type: CustomType, measure: string | null, dimension: string | null): string {
  return `${type}:${measure ?? "-"}:${dimension ?? "-"}:-`;
}

function timeColumn(pack: DashboardPack): string | null {
  const first = pack.cube.dimensions[0];
  return first && first.kind === "time" ? first.column : null;
}

/** Column names with ":" or equal to "-" cannot round-trip in an id. */
function safe(column: string): boolean {
  return column !== "-" && !column.includes(":");
}

export function validCustom(pack: DashboardPack, id: string): boolean {
  const parts = parseCandidate(id);
  const measures = new Set(pack.cube.measures.map((m) => m.column));
  const time = timeColumn(pack);
  const dims = new Set(pack.cube.dimensions.filter((d) => d.column !== time).map((d) => d.column));
  if (parts.second !== null) return false;
  if (parts.measure !== null && (!safe(parts.measure) || !measures.has(parts.measure))) return false;
  if (parts.dimension !== null && (!safe(parts.dimension) || !dims.has(parts.dimension))) return false;
  let ok = false;
  if (parts.type === "rank_bars") ok = parts.measure !== null && parts.dimension !== null;
  else if (parts.type === "share") ok = parts.measure === null && parts.dimension !== null;
  else if (parts.type === "trend") ok = time !== null && parts.dimension === null;
  return ok && customId(parts.type as CustomType, parts.measure, parts.dimension) === id;
}

/** Every block that can be added: mean by dimension, share of a dimension,
 * measure (or rows) over time. */
export function addableBlocks(pack: DashboardPack): string[] {
  const time = timeColumn(pack);
  const measures = pack.cube.measures.map((m) => m.column).filter(safe);
  const dims = pack.cube.dimensions.map((d) => d.column).filter((c) => c !== time && safe(c));
  const ids: string[] = [];
  for (const m of measures) for (const d of dims) if (m !== d) ids.push(customId("rank_bars", m, d));
  for (const d of dims) ids.push(customId("share", null, d));
  if (time !== null) {
    ids.push(customId("trend", null, null));
    for (const m of measures) ids.push(customId("trend", m, null));
  }
  return ids;
}

/** The cube block that answers an Ask query the same way, or null. Percentages
 * and queries with their own filters, limits or other aggregations stay fixed pins. */
export function queryToBlock(pack: DashboardPack, query: AskQuery): { id: string; agg: Agg } | null {
  if (query.share || query.filters.length > 0 || query.group_by.length !== 1) return null;
  const by = query.group_by[0];
  const { agg, column } = query.measure;
  const time = timeColumn(pack);
  if (by === time) {
    if (query.time_grain !== pack.facts.grain) return null;
    if (agg === "count") return { id: customId("trend", null, null), agg: "mean" };
    if ((agg === "mean" || agg === "sum") && column !== null) {
      const id = customId("trend", column, null);
      return validCustom(pack, id) ? { id, agg } : null;
    }
    return null;
  }
  // the cube folds rare values into Other and the query keeps a top N:
  // only when both show every group is the block the same answer
  const dim = pack.cube.dimensions.find((d) => d.column === by);
  if (!dim || dim.has_other || (query.limit !== null && query.limit < dim.values.length)) return null;
  const id =
    agg === "count"
      ? customId("share", null, by)
      : (agg === "mean" || agg === "sum") && column !== null
        ? customId("rank_bars", column, by)
        : null;
  if (id === null || !validCustom(pack, id)) return null;
  return { id, agg: agg === "sum" ? "sum" : "mean" };
}
