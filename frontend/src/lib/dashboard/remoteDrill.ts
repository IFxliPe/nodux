/**
 * Drill-downs the cube can't answer (into Other, or by a dimension dropped
 * by the cube cap) go to /query. This builds that query from the block's
 * slice and the picked bar; Python computes every number in the answer.
 */
import type { AskQuery, Measure } from "@/lib/api/askTypes";
import type { DatasetFacts } from "@/lib/api/dashboardTypes";
import type { FilterClause } from "@/lib/api/exploreTypes";
import { toClauses } from "@/lib/pack/clauses";
import {
  codeKind,
  hasTime,
  sliceWithout,
  type PackCube,
  type Slice,
} from "@/lib/pack/cube";

/** Ask's own cap on returned groups (backend MAX_LIMIT). */
export const REMOTE_DRILL_LIMIT = 50;

/** The query, or null when a filter can't be sent (Other or missing in the
 * slice, a missing pick, a pick on the time column). "Inside Other" is one
 * `ne` clause per kept value: `ne` drops blanks too, like the cube's Other. */
export function remoteDrillQuery(
  cube: PackCube,
  slice: Slice,
  grain: DatasetFacts["grain"],
  pick: { column: string; code: number },
  by: string,
  measure: Measure,
): AskQuery | null {
  const index = cube.dimIndex.get(pick.column);
  if (index === undefined || (hasTime(cube) && index === 0)) return null;
  const clauses = toClauses(cube, sliceWithout(slice, pick.column), grain);
  if (clauses === null) return null;
  const dim = cube.dims[index];
  const kind = codeKind(dim, pick.code);
  if (kind === "missing") return null;
  const own: FilterClause[] =
    kind === "other"
      ? dim.values.map((value) => ({
          column: pick.column,
          op: "ne" as const,
          value,
        }))
      : [{ column: pick.column, op: "eq", value: dim.values[pick.code] }];
  return {
    measure,
    group_by: [by],
    time_grain: null,
    filters: [...clauses, ...own],
    sort: "desc",
    limit: REMOTE_DRILL_LIMIT,
  };
}
