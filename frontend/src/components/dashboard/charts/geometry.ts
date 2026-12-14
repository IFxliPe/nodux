/**
 * Plot geometry for dashboard charts. Floats only place marks; every label
 * next to a mark is the exact string from lib/pack.
 */
import { lineSegments } from "@/lib/explore/geometry";
import { toPlotNumber } from "@/lib/pack/decimal";
import type { GroupStat } from "@/lib/pack/findings";

export interface DivergingBar {
  code: number;
  x: number;
  w: number;
  side: "below" | "above" | "equal";
}

/** Bars that start at the average line: below-average bars end there,
 * above-average bars start there. The axis is centred on the average and
 * spans the largest gap on either side, so small gaps stay visible. */
export function divergingBars(groups: GroupStat[], average: string | null, width: number): DivergingBar[] {
  const avg = toPlotNumber(average);
  if (avg === null) return [];
  const valued = groups
    .map((g) => ({ code: g.code, v: toPlotNumber(g.value) }))
    .filter((g): g is { code: number; v: number } => g.v !== null);
  const reach = Math.max(0, ...valued.map((g) => Math.abs(g.v - avg)));
  const mid = width / 2;
  const scale = reach === 0 ? 0 : mid / reach;
  return valued.map(({ code, v }) => {
    const w = Math.abs(v - avg) * scale;
    if (v === avg || w === 0) return { code, x: mid, w: 0, side: "equal" as const };
    return v < avg ? { code, x: mid - w, w, side: "below" as const } : { code, x: mid, w, side: "above" as const };
  });
}

/** One SVG path string; a null value breaks the line (a new "M"). */
export function linePath(points: { value: string | null }[], width: number, height: number): string {
  return lineSegments(
    points.map((p) => toPlotNumber(p.value)),
    width,
    height,
  ).join(" ");
}
