/**
 * Combine the dashboard pack's cube in the browser: filter cells and add
 * their exact counts and BigInt sums (docs/METRICS.md, "Dashboard pack").
 * Every answer here is proven equal to Python by parity.test.ts.
 */
import type { Cube, CubeDimension, CubeMeasure } from "@/lib/api/dashboardTypes";

/** Codes per column: OR inside a column, AND across columns. */
export type Where = Record<string, number[]>;
/** Inclusive codes of the time dimension (dimensions[0] when kind is "time"). */
export type TimeRange = [number, number] | null;

export interface Slice {
  where: Where;
  time: TimeRange;
}

export const ALL: Slice = Object.freeze({ where: Object.freeze({}), time: null }) as Slice;

export interface Totals {
  rows: number;
  n: number[];
  s: bigint[];
}

export interface PackCell {
  k: number[];
  rows: number;
  n: number[];
  s: bigint[];
}

export interface PackCube {
  dims: CubeDimension[];
  measures: CubeMeasure[];
  cells: PackCell[];
  dimIndex: Map<string, number>;
  measureIndex: Map<string, number>;
}

export function prepareCube(cube: Cube): PackCube {
  return {
    dims: cube.dimensions,
    measures: cube.measures,
    cells: cube.cells.map((c) => ({ k: c.k, rows: c.rows, n: c.n, s: c.s.map((x) => BigInt(x)) })),
    dimIndex: new Map(cube.dimensions.map((d, i) => [d.column, i])),
    measureIndex: new Map(cube.measures.map((m, i) => [m.column, i])),
  };
}

function emptyTotals(cube: PackCube): Totals {
  return { rows: 0, n: cube.measures.map(() => 0), s: cube.measures.map(() => 0n) };
}

function addCell(into: Totals, cell: PackCell): void {
  into.rows += cell.rows;
  for (let j = 0; j < cell.n.length; j++) {
    into.n[j] += cell.n[j];
    into.s[j] += cell.s[j];
  }
}

export function hasTime(cube: PackCube): boolean {
  return cube.dims.length > 0 && cube.dims[0].kind === "time";
}

/** Cell test for a slice, or null when the slice can match nothing (a filter
 * on a column the cube does not hold, or a time range without time). */
function matcher(cube: PackCube, slice: Slice): ((k: number[]) => boolean) | null {
  const tests: [number, Set<number>][] = [];
  for (const [column, codes] of Object.entries(slice.where)) {
    const index = cube.dimIndex.get(column);
    if (index === undefined) return null;
    tests.push([index, new Set(codes)]);
  }
  const time = slice.time;
  if (time !== null && !hasTime(cube)) return null;
  return (k) => {
    if (time !== null && (k[0] < time[0] || k[0] > time[1])) return false;
    for (const [index, codes] of tests) if (!codes.has(k[index])) return false;
    return true;
  };
}

export function total(cube: PackCube, slice: Slice): Totals {
  const result = emptyTotals(cube);
  const match = matcher(cube, slice);
  if (match === null) return result;
  for (const cell of cube.cells) if (match(cell.k)) addCell(result, cell);
  return result;
}

/** Totals per code of `dimension` inside the slice; only codes with rows
 * (missing -1 and Other included). Empty for an unknown dimension. */
export function groupBy(cube: PackCube, slice: Slice, dimension: string): Map<number, Totals> {
  const groups = new Map<number, Totals>();
  const index = cube.dimIndex.get(dimension);
  const match = matcher(cube, slice);
  if (index === undefined || match === null) return groups;
  for (const cell of cube.cells) {
    if (!match(cell.k)) continue;
    const code = cell.k[index];
    let group = groups.get(code);
    if (group === undefined) {
      group = emptyTotals(cube);
      groups.set(code, group);
    }
    addCell(group, cell);
  }
  return groups;
}

/** One Totals per time code 0..values.length-1 (empty periods as zeros);
 * [] without a time dimension. Missing dates (-1) are not a period. */
export function series(cube: PackCube, slice: Slice): Totals[] {
  if (!hasTime(cube)) return [];
  const points = cube.dims[0].values.map(() => emptyTotals(cube));
  const match = matcher(cube, slice);
  if (match === null) return points;
  for (const cell of cube.cells) {
    const code = cell.k[0];
    if (code >= 0 && code < points.length && match(cell.k)) addCell(points[code], cell);
  }
  return points;
}

export function codeKind(dim: CubeDimension, code: number): "value" | "other" | "missing" {
  if (code === -1) return "missing";
  if (dim.has_other && code === dim.values.length) return "other";
  return "value";
}

/** Stable text for memo keys: column and code order do not matter. */
export function sliceKey(slice: Slice): string {
  const where = Object.keys(slice.where)
    .sort()
    .map((column) => [column, [...slice.where[column]].sort((a, b) => a - b)]);
  return JSON.stringify([where, slice.time]);
}

/** The slice without one column's filter: the block grouped by that column
 * keeps all its values (the picked one is highlighted instead). */
export function sliceWithout(slice: Slice, column: string): Slice {
  if (!(column in slice.where)) return slice;
  const where = { ...slice.where };
  delete where[column];
  return { where, time: slice.time };
}
