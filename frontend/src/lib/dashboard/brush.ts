/**
 * Time brush on the trend block: pointer positions and arrow keys to an
 * inclusive range of time codes. Pure; the chart dispatches `setTime` on
 * pointerup / keyup only, so dragging never fills the undo history.
 */
import type { TimeRange } from "@/lib/pack/cube";

function nearest(x: number, xs: number[]): number {
  let best = 0;
  for (let i = 1; i < xs.length; i++)
    if (Math.abs(xs[i] - x) < Math.abs(xs[best] - x)) best = i;
  return best;
}

/** Codes under a drag from startX to endX (either direction), ordered. */
export function brushRange(
  startX: number,
  endX: number,
  xs: number[],
): TimeRange {
  if (xs.length === 0) return null;
  const a = nearest(startX, xs);
  const b = nearest(endX, xs);
  return [Math.min(a, b), Math.max(a, b)];
}

/** Arrows move the whole range one period; Shift+arrows move its end.
 * No brush yet = the full range. Never leaves 0..count-1. */
export function brushKey(
  range: TimeRange,
  key: "ArrowLeft" | "ArrowRight",
  shift: boolean,
  count: number,
): TimeRange {
  if (count <= 0) return null;
  const [from, to] = range ?? [0, count - 1];
  const step = key === "ArrowRight" ? 1 : -1;
  if (shift) return [from, Math.max(from, Math.min(count - 1, to + step))];
  if (from + step < 0 || to + step > count - 1) return [from, to];
  return [from + step, to + step];
}

/** The full range is no filter at all. */
export function fullToNull(range: TimeRange, count: number): TimeRange {
  return range !== null && range[0] <= 0 && range[1] >= count - 1
    ? null
    : range;
}
