/**
 * "Why?": how far a slice's mean sits from a reference mean, and how much
 * each group of every free dimension adds to that gap. Exact BigInt
 * fractions; the formula is the one of the parity fixture
 * (docs/METRICS.md, "Parity fixtures"), so contributions add up to the gap.
 */
import { groupBy, hasTime, type PackCube, type Slice, total } from "./cube";
import { divideHalfUp, meanText } from "./decimal";

export interface Driver {
  dimension: string;
  code: number;
  contribution: string;
  rows: number;
  mean: string | null;
}

interface Parts {
  j: number;
  scale: number;
  sumS: bigint;
  nS: bigint;
  sumR: bigint;
  nR: bigint;
  unit: bigint;
}

function parts(cube: PackCube, slice: Slice, reference: Slice, measure: string): Parts | null {
  const j = cube.measureIndex.get(measure);
  if (j === undefined) return null;
  const s = total(cube, slice);
  const r = total(cube, reference);
  if (s.n[j] === 0 || r.n[j] === 0) return null;
  const scale = cube.measures[j].scale;
  const nS = BigInt(s.n[j]);
  const nR = BigInt(r.n[j]);
  return { j, scale, sumS: s.s[j], nS, sumR: r.s[j], nR, unit: nS * nR * 10n ** BigInt(scale) };
}

/** Slice mean minus reference mean, exact; null when either has no values. */
export function gapText(cube: PackCube, slice: Slice, reference: Slice, measure: string, places = 6): string | null {
  const p = parts(cube, slice, reference, measure);
  if (p === null) return null;
  return divideHalfUp(p.sumS * p.nR - p.sumR * p.nS, p.unit, places);
}

/** Every group of every dimension the slice does not fix, sorted by
 * |contribution| desc, then dimension index, then code. */
export function drivers(cube: PackCube, slice: Slice, reference: Slice, measure: string, places = 6): Driver[] {
  const p = parts(cube, slice, reference, measure);
  if (p === null) return [];
  const exact: { driver: Driver; num: bigint; dim: number }[] = [];
  cube.dims.forEach((dim, index) => {
    if (dim.column in slice.where) return;
    if (index === 0 && hasTime(cube) && slice.time !== null) return;
    for (const [code, g] of groupBy(cube, slice, dim.column)) {
      const num = g.s[p.j] * p.nR - BigInt(g.n[p.j]) * p.sumR;
      exact.push({
        num,
        dim: index,
        driver: {
          dimension: dim.column,
          code,
          contribution: divideHalfUp(num, p.unit, places),
          rows: g.rows,
          mean: meanText(g.s[p.j], p.scale, g.n[p.j], places),
        },
      });
    }
  });
  const abs = (x: bigint) => (x < 0n ? -x : x);
  exact.sort((a, b) => {
    const left = abs(a.num);
    const right = abs(b.num);
    if (left !== right) return left > right ? -1 : 1;
    return a.dim - b.dim || a.driver.code - b.driver.code;
  });
  return exact.map((e) => e.driver);
}

function signOf(text: string): -1 | 0 | 1 {
  if (/^-?0(\.0*)?$/.test(text)) return 0;
  return text.startsWith("-") ? -1 : 1;
}

/** The biggest drivers pushing the same way as the gap; [] for a zero gap. */
export function topDrivers(list: Driver[], gapSign: -1 | 0 | 1, count = 2): Driver[] {
  if (gapSign === 0) return [];
  return list.filter((d) => signOf(d.contribution) === gapSign).slice(0, count);
}
