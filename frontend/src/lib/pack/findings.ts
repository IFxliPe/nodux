/**
 * Findings: what each dashboard block says, as display-ready decimal
 * strings built straight from exact cube parts (never by re-rounding a
 * rounded text). Components turn these parameters into en/es/fr sentences.
 * Values: means 2 dp, sums 2 dp (integers when the measure has scale 0),
 * ratios 4 dp. null means "no rows": never read it as 0.
 */
import type { AssociationData, BlockType, DashboardPack, KpiSpec } from "@/lib/api/dashboardTypes";
import type { HistogramBin } from "@/lib/api/exploreTypes";

import { ALL, codeKind, groupBy, hasTime, type PackCube, series, type Slice, total, type Totals } from "./cube";
import { compareRatio, divideHalfUp, ratioText } from "./decimal";

export type Agg = "mean" | "sum";
export const MIN_GROUP_ROWS = 5;
export const FLAT_CHANGE = "0.01";

const VALUE_PLACES = 2;
const RATIO_PLACES = 4;
const FLAT: [bigint, bigint] = [1n, 100n]; // FLAT_CHANGE as an exact ratio

export interface GroupStat {
  code: number;
  rows: number;
  n: number;
  value: string | null;
  share: string | null;
  rank: number;
  gap: string | null;
  small: boolean;
}

type Ratio = [bigint, bigint];

function pow10(scale: number): bigint {
  return 10n ** BigInt(scale);
}

/** Exact value of one measure in a Totals, or null without values. */
function exactValue(t: Totals, j: number, scale: number, agg: Agg): Ratio | null {
  if (t.n[j] === 0) return null;
  return agg === "mean" ? [t.s[j], BigInt(t.n[j]) * pow10(scale)] : [t.s[j], pow10(scale)];
}

function valueText(value: Ratio | null, places: number): string | null {
  return value === null ? null : divideHalfUp(value[0], value[1], places);
}

function placesFor(agg: Agg, scale: number): number {
  return agg === "sum" && scale === 0 ? 0 : VALUE_PLACES;
}

function difference(a: Ratio, b: Ratio): Ratio {
  return [a[0] * b[1] - b[0] * a[1], a[1] * b[1]];
}

function byValueDesc(a: { value: Ratio | null; code: number }, b: { value: Ratio | null; code: number }): number {
  if (a.value === null || b.value === null) {
    if (a.value !== b.value) return a.value === null ? 1 : -1;
    return a.code - b.code;
  }
  return -compareRatio(a.value, b.value) || a.code - b.code;
}

export interface RankResult {
  groups: GroupStat[];
  top: GroupStat | null;
  bottom: GroupStat | null;
  average: string | null;
}

/** Groups of `dimension` ranked by the measure (missing excluded). The
 * average is the slice mean for "mean" and the mean group total for "sum". */
export function rankFinding(cube: PackCube, slice: Slice, measure: string, dimension: string, agg: Agg): RankResult {
  const j = cube.measureIndex.get(measure);
  const empty: RankResult = { groups: [], top: null, bottom: null, average: null };
  if (j === undefined) return empty;
  const scale = cube.measures[j].scale;
  const places = placesFor(agg, scale);
  const all = total(cube, slice);
  const entries = [...groupBy(cube, slice, dimension)]
    .filter(([code]) => code !== -1)
    .map(([code, t]) => ({ code, t, value: exactValue(t, j, scale, agg) }));
  if (entries.length === 0) return empty;
  let average: Ratio | null;
  if (agg === "mean") {
    average = exactValue(all, j, scale, "mean");
  } else {
    const valued = entries.filter((e) => e.value !== null);
    const sum = valued.reduce((acc, e) => acc + e.t.s[j], 0n);
    average = valued.length === 0 ? null : [sum, BigInt(valued.length) * pow10(scale)];
  }
  entries.sort(byValueDesc);
  const groups = entries.map(
    (e, i): GroupStat => ({
      code: e.code,
      rows: e.t.rows,
      n: e.t.n[j],
      value: valueText(e.value, places),
      share: ratioText(e.t.rows, all.rows, RATIO_PLACES),
      rank: i + 1,
      gap: e.value !== null && average !== null ? valueText(difference(e.value, average), places) : null,
      small: e.t.n[j] < MIN_GROUP_ROWS,
    }),
  );
  const ranked = groups.filter((g) => !g.small && g.value !== null);
  return {
    groups,
    top: ranked[0] ?? null,
    bottom: ranked.length > 0 ? ranked[ranked.length - 1] : null,
    average: valueText(average, places),
  };
}

export interface TrendResult {
  points: { code: number; value: string | null; rows: number }[];
  first: number | null;
  last: number | null;
  change: string | null;
  changeRatio: string | null;
  direction: "up" | "down" | "flat" | null;
  best: number | null;
  worst: number | null;
}

/** The measure (or row counts when measure is null) per period. */
export function trendFinding(cube: PackCube, slice: Slice, measure: string | null, agg: Agg): TrendResult {
  const j = measure === null ? undefined : cube.measureIndex.get(measure);
  const empty: TrendResult = {
    points: [],
    first: null,
    last: null,
    change: null,
    changeRatio: null,
    direction: null,
    best: null,
    worst: null,
  };
  if (measure !== null && j === undefined) return empty;
  const scale = j === undefined ? 0 : cube.measures[j].scale;
  const places = j === undefined ? 0 : placesFor(agg, scale);
  const exact = series(cube, slice).map((t, code) => ({
    code,
    rows: t.rows,
    value: j === undefined ? (t.rows > 0 ? ([BigInt(t.rows), 1n] as Ratio) : null) : exactValue(t, j, scale, agg),
  }));
  const points = exact.map((p) => ({
    code: p.code,
    rows: p.rows,
    value: j === undefined ? String(p.rows) : valueText(p.value, places),
  }));
  const present = exact.filter((p) => p.value !== null);
  if (present.length === 0) return { ...empty, points };
  const first = present[0];
  const last = present[present.length - 1];
  const sorted = [...present].sort(byValueDesc);
  const result: TrendResult = {
    points,
    first: first.code,
    last: last.code,
    change: null,
    changeRatio: null,
    direction: null,
    best: sorted[0].code,
    worst: sorted[sorted.length - 1].code,
  };
  if (present.length < 2) return result;
  const change = difference(last.value!, first.value!);
  result.change = valueText(change, places);
  if (first.value![0] !== 0n) {
    // change / |first|: a rise from a negative start still reads as "up"
    const base: Ratio = [first.value![0] < 0n ? -first.value![0] : first.value![0], first.value![1]];
    const ratio: Ratio = [change[0] * base[1], change[1] * base[0]];
    result.changeRatio = valueText(ratio, RATIO_PLACES);
    const size: Ratio = [ratio[0] < 0n ? -ratio[0] : ratio[0], ratio[1]];
    if (compareRatio(size, FLAT) < 0) result.direction = "flat";
  }
  result.direction ??= change[0] > 0n ? "up" : change[0] < 0n ? "down" : "flat";
  return result;
}

/** Row share of each group of `dimension` (missing kept as its own group,
 * never the top). */
export function shareFinding(cube: PackCube, slice: Slice, dimension: string): { groups: GroupStat[]; top: GroupStat | null } {
  const all = total(cube, slice);
  // the missing group is listed by size but has no rank, as in a ranking
  let ranked = 0;
  const groups = [...groupBy(cube, slice, dimension)]
    .sort(([codeA, a], [codeB, b]) => b.rows - a.rows || codeA - codeB)
    .map(
      ([code, t]): GroupStat => ({
        code,
        rows: t.rows,
        n: t.rows,
        value: String(t.rows),
        share: ratioText(t.rows, all.rows, RATIO_PLACES),
        rank: code === -1 ? 0 : ++ranked,
        gap: null,
        small: t.rows < MIN_GROUP_ROWS,
      }),
    );
  return { groups, top: groups.find((g) => g.code !== -1) ?? null };
}

export type DistributionResult = (
  | { source: "cube"; bars: GroupStat[]; mode: GroupStat | null }
  | { source: "all_rows"; histogram: HistogramBin[]; median: number | null }
) & { sliceMean: string | null; allMean: string | null };

/** From the cube when the measure is also a scale dimension (filters
 * apply); else the unfiltered extras summary, labelled "all rows". */
export function distributionFinding(
  pack: DashboardPack,
  cube: PackCube,
  slice: Slice,
  measure: string,
): DistributionResult {
  const j = cube.measureIndex.get(measure);
  const mean = (s: Slice) => {
    if (j === undefined) return null;
    return valueText(exactValue(total(cube, s), j, cube.measures[j].scale, "mean"), VALUE_PLACES);
  };
  const means = { sliceMean: mean(slice), allMean: mean(ALL) };
  const index = cube.dimIndex.get(measure);
  if (index !== undefined && cube.dims[index].kind === "scale") {
    const dim = cube.dims[index];
    const all = total(cube, slice);
    const bars = [...groupBy(cube, slice, measure)]
      .filter(([code]) => codeKind(dim, code) !== "missing")
      .sort(([a], [b]) => a - b)
      .map(
        ([code, t], i): GroupStat => ({
          code,
          rows: t.rows,
          n: t.rows,
          value: String(t.rows),
          share: ratioText(t.rows, all.rows, RATIO_PLACES),
          rank: i + 1,
          gap: null,
          small: t.rows < MIN_GROUP_ROWS,
        }),
      );
    const mode = bars.reduce<GroupStat | null>((best, b) => (best === null || b.rows > best.rows ? b : best), null);
    return { source: "cube", bars, mode, ...means };
  }
  const extra = pack.extras[measure];
  return { source: "all_rows", histogram: extra?.histogram ?? [], median: extra?.median ?? null, ...means };
}

export interface AssociationResult {
  strength: "strong" | "moderate" | "weak";
  direction: "positive" | "negative";
  value: number;
  n: number;
  filtered: boolean;
}

/** Spearman rho (a float from Python, not a business sum) in words. */
export function associationFinding(
  data: AssociationData,
  filtered: { value: number | null; n: number } | null,
): AssociationResult {
  const useFiltered = filtered !== null && filtered.value !== null;
  const value = useFiltered ? (filtered.value as number) : data.value;
  const size = Math.abs(value);
  return {
    strength: size >= 0.7 ? "strong" : size >= 0.4 ? "moderate" : "weak",
    direction: value < 0 ? "negative" : "positive",
    value,
    n: useFiltered ? filtered.n : data.n,
    filtered: useFiltered,
  };
}

export interface KpiValue {
  spec: KpiSpec;
  value: string | null;
  all: string | null;
  gap: string | null;
}

function kpiExact(cube: PackCube, slice: Slice, spec: KpiSpec): { exact: Ratio | null; places: number } {
  const t = total(cube, slice);
  if (t.rows === 0) return { exact: null, places: 0 };
  if (spec.type === "rows") return { exact: [BigInt(t.rows), 1n], places: 0 };
  if (spec.type === "mean") {
    const j = spec.measure ? cube.measureIndex.get(spec.measure) : undefined;
    if (j === undefined) return { exact: null, places: VALUE_PLACES };
    return { exact: exactValue(t, j, cube.measures[j].scale, "mean"), places: VALUE_PLACES };
  }
  const index = spec.dimension ? cube.dimIndex.get(spec.dimension) : undefined;
  const code = index === undefined ? -1 : cube.dims[index].values.indexOf(spec.value ?? "");
  if (index === undefined || code === -1) return { exact: null, places: RATIO_PLACES };
  const part = groupBy(cube, slice, spec.dimension as string).get(code)?.rows ?? 0;
  return { exact: [BigInt(part), BigInt(t.rows)], places: RATIO_PLACES };
}

/** KPI figures for the slice and for all rows; null when the slice is empty. */
export function kpiValues(pack: DashboardPack, cube: PackCube, slice: Slice): KpiValue[] {
  return pack.kpis.map((spec) => {
    const here = kpiExact(cube, slice, spec);
    const everywhere = kpiExact(cube, ALL, spec);
    const gap =
      spec.type !== "rows" && here.exact !== null && everywhere.exact !== null
        ? valueText(difference(here.exact, everywhere.exact), here.places)
        : null;
    return {
      spec,
      value: valueText(here.exact, here.places),
      all: valueText(everywhere.exact, everywhere.places),
      gap,
    };
  });
}

export interface CandidateParts {
  type: BlockType;
  measure: string | null;
  dimension: string | null;
  second: string | null;
}

/** Split an id "type:measure:dimension:second" ("-" = none). Column names
 * may hold ":", so prefer blockParts, which looks the id up first. */
export function parseCandidate(id: string): CandidateParts {
  const [type, measure, dimension, second] = id.split(":");
  const part = (x: string | undefined) => (x === undefined || x === "-" ? null : x);
  return { type: type as BlockType, measure: part(measure), dimension: part(dimension), second: part(second) };
}

export function blockParts(pack: DashboardPack, id: string): CandidateParts {
  const found = pack.candidates.find((c) => c.id === id);
  return found ? { type: found.type, measure: found.measure, dimension: found.dimension, second: found.second } : parseCandidate(id);
}

function hasFinding(pack: DashboardPack, cube: PackCube, slice: Slice, block: CandidateParts): boolean {
  switch (block.type) {
    case "overview":
      return true;
    case "rank_bars":
      return block.measure !== null && block.dimension !== null &&
        rankFinding(cube, slice, block.measure, block.dimension, "mean").top !== null;
    case "trend":
      return hasTime(cube) && trendFinding(cube, slice, block.measure, "mean").direction !== null;
    case "share":
      return block.dimension !== null && shareFinding(cube, slice, block.dimension).top !== null;
    case "distribution": {
      if (block.measure === null) return false;
      const found = distributionFinding(pack, cube, slice, block.measure);
      if (found.source === "cube") return found.mode !== null;
      // all-rows histogram: speaks for the slice only when the slice has values
      return found.sliceMean !== null || (!cube.measureIndex.has(block.measure) && found.histogram.length > 0);
    }
    case "association":
      return pack.associations.some((a) => a.a === block.measure && a.b === block.second);
  }
}

/** The first visible block with something to say (overview on weak files). */
export function headlineFinding(
  pack: DashboardPack,
  cube: PackCube,
  slice: Slice,
  blockIds: string[],
): { blockId: string; type: BlockType } | null {
  // filters that leave no rows: no finding, not even the all-rows association
  const filtered = Object.keys(slice.where).length > 0 || slice.time !== null;
  if (filtered && total(cube, slice).rows === 0) return null;
  for (const blockId of blockIds) {
    const block = blockParts(pack, blockId);
    if (hasFinding(pack, cube, slice, block)) return { blockId, type: block.type };
  }
  return null;
}
