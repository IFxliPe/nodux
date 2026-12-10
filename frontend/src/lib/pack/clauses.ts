/**
 * Dashboard slice -> /explore filter clauses, for the one block that needs
 * the network (association under filters). Other and missing codes have no
 * clause, so a slice holding one returns null ("can't follow this filter").
 */
import type { DatasetFacts } from "@/lib/api/dashboardTypes";
import type { FilterClause } from "@/lib/api/exploreTypes";

import { codeKind, hasTime, type PackCube, type Slice } from "./cube";

type Grain = DatasetFacts["grain"];

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

/** First and last day of a period label ("2026", "2026-06", "2026-06-14"). */
function periodDays(label: string, grain: Grain): [string, string] | null {
  if (grain === "year" && /^\d{4}$/.test(label)) return [`${label}-01-01`, `${label}-12-31`];
  if (grain === "month" && /^\d{4}-\d{2}$/.test(label)) {
    const [y, m] = label.split("-").map(Number);
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return [`${label}-01`, `${label}-${pad(last)}`];
  }
  if (grain === "day" && /^\d{4}-\d{2}-\d{2}$/.test(label)) return [label, label];
  return null;
}

export function toClauses(cube: PackCube, slice: Slice, grain: Grain): FilterClause[] | null {
  const clauses: FilterClause[] = [];
  const timeColumn = hasTime(cube) ? cube.dims[0].column : null;
  for (const [column, codes] of Object.entries(slice.where)) {
    const index = cube.dimIndex.get(column);
    if (index === undefined || column === timeColumn) return null;
    const dim = cube.dims[index];
    if (codes.some((c) => codeKind(dim, c) !== "value")) return null;
    clauses.push({ column, op: "in", value: codes.map((c) => dim.values[c]) });
  }
  if (slice.time !== null) {
    if (timeColumn === null) return null;
    const values = cube.dims[0].values;
    const start = periodDays(values[slice.time[0]] ?? "", grain);
    const end = periodDays(values[slice.time[1]] ?? "", grain);
    if (!start || !end) return null;
    clauses.push({ column: timeColumn, op: "between", value: [start[0], end[1]] });
  }
  return clauses;
}
