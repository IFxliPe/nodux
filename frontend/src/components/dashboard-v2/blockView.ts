/**
 * What one block looks at: its parts (dimension replaced by a drill), its
 * own slice and the column its bars filter. A block grouped by a filtered
 * column keeps all its values (the pick is highlighted); the trend keeps
 * all periods (the brush shows the range). Everything else: full slice.
 */
import type { DashboardPack } from "@/lib/api/dashboardTypes";
import {
  sliceOf,
  type BlockState,
  type DashboardState,
} from "@/lib/dashboard/state";
import {
  hasTime,
  sliceWithout,
  type PackCube,
  type Slice,
} from "@/lib/pack/cube";
import { blockParts, type CandidateParts } from "@/lib/pack/findings";

export interface BlockView {
  parts: CandidateParts;
  slice: Slice;
  /** The column the block's marks stand for (bars filter it), or null. */
  column: string | null;
  /** The dimension a drill regrouped this block by, or null. */
  drillBy: string | null;
}

export function blockView(
  pack: DashboardPack,
  cube: PackCube,
  block: BlockState,
  state: DashboardState,
): BlockView {
  const slice = sliceOf(state);
  let parts = blockParts(pack, block.id);
  const steps = state.drill?.blockId === block.id ? state.drill.steps : [];
  const bars = parts.type === "rank_bars" || parts.type === "share";
  const drillBy = bars && steps.length > 0 ? steps[steps.length - 1].by : null;
  if (drillBy !== null) parts = { ...parts, dimension: drillBy };
  if (parts.type === "trend") {
    return {
      parts,
      slice: { where: slice.where, time: null },
      column: hasTime(cube) ? cube.dims[0].column : null,
      drillBy,
    };
  }
  if (bars && parts.dimension)
    return {
      parts,
      slice: sliceWithout(slice, parts.dimension),
      column: parts.dimension,
      drillBy,
    };
  return { parts, slice, column: null, drillBy };
}
