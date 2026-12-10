/**
 * What-if simulator (M14c): the overall mean of a measure if one group's
 * average or size were different. Exact BigInt arithmetic on the cube's
 * sums and counts, proven equal to Python by simulate.test.ts. Every
 * answer here is hypothetical and must be labelled "Simulation".
 */
import { total, type PackCube, type Slice } from "./cube";
import { divideHalfUp } from "./decimal";

/** Decimal places a simulated group average may have ("3.25"). */
export const SIM_VALUE_PLACES = 2;
export const SIM_SIZE_MIN = -50;
export const SIM_SIZE_MAX = 100;

interface Parts {
  n: bigint;
  s: bigint;
  ng: bigint;
  sg: bigint;
  unit: bigint;
}

function parts(cube: PackCube, slice: Slice, measure: string, dimension: string, code: number): Parts | null {
  const j = cube.measureIndex.get(measure);
  if (j === undefined || !cube.dimIndex.has(dimension)) return null;
  const all = total(cube, slice);
  const group = total(cube, { where: { ...slice.where, [dimension]: [code] }, time: slice.time });
  if (all.n[j] === 0) return null;
  return {
    n: BigInt(all.n[j]),
    s: all.s[j],
    ng: BigInt(group.n[j]),
    sg: group.s[j],
    unit: 10n ** BigInt(cube.measures[j].scale),
  };
}

/** "3.25" -> 325n with SIM_VALUE_PLACES; null when not such a decimal. */
export function simValueScaled(value: string): bigint | null {
  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!match) return null;
  const [, sign, whole, frac = ""] = match;
  const digits = BigInt(whole + frac.padEnd(SIM_VALUE_PLACES, "0"));
  return sign ? -digits : digits;
}

/** Overall mean if the group's mean were `value` (same group size):
 * (S − S_g + v·n_g) / N over the slice. */
export function simulateAverage(
  cube: PackCube,
  slice: Slice,
  measure: string,
  dimension: string,
  code: number,
  value: string,
  places = 6,
): string | null {
  const p = parts(cube, slice, measure, dimension, code);
  const v = simValueScaled(value);
  if (p === null || v === null) return null;
  const hundred = 10n ** BigInt(SIM_VALUE_PLACES);
  const num = (p.s - p.sg) * hundred + v * p.unit * p.ng;
  return divideHalfUp(num, p.n * hundred * p.unit, places);
}

/** Overall mean if the group had `pct` % more (or fewer) values, each
 * with the group's current mean: (100·S + k·S_g) / (100·N + k·n_g). */
export function simulateSize(
  cube: PackCube,
  slice: Slice,
  measure: string,
  dimension: string,
  code: number,
  pct: number,
  places = 6,
): string | null {
  if (!Number.isInteger(pct) || pct < SIM_SIZE_MIN || pct > SIM_SIZE_MAX) return null;
  const p = parts(cube, slice, measure, dimension, code);
  if (p === null) return null;
  const k = BigInt(pct);
  return divideHalfUp(100n * p.s + k * p.sg, p.unit * (100n * p.n + k * p.ng), places);
}
