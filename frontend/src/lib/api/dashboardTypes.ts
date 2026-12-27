/**
 * Response shape of POST /datasets/dashboard (the dashboard pack, M14a).
 * Field names mirror backend/app/schemas/dashboard.py. Sums are exact
 * integers scaled by 10**scale, sent as strings (docs/METRICS.md,
 * "Dashboard pack"); lib/pack combines them with BigInt.
 */
import type { NumericSummary } from "./exploreTypes";

/** Code i < values.length is values[i]; code values.length is Other (only
 * when has_other); code -1 is a missing value. */
export interface CubeDimension {
  column: string;
  kind: "category" | "boolean" | "scale" | "time";
  values: string[];
  has_other: boolean;
  other_distinct: number;
}

export interface CubeMeasure {
  column: string;
  scale: number;
  rounded: boolean;
}

export interface CubeCell {
  k: number[];
  rows: number;
  n: number[];
  s: string[];
}

export interface Cube {
  dimensions: CubeDimension[];
  measures: CubeMeasure[];
  cells: CubeCell[];
  dropped_dimensions: string[];
}

export type BlockType = "rank_bars" | "trend" | "distribution" | "share" | "association" | "overview";

export interface BlockCandidate {
  id: string;
  type: BlockType;
  measure: string | null;
  dimension: string | null;
  second: string | null;
  score: number;
}

export interface KpiSpec {
  type: "rows" | "mean" | "share";
  measure?: string | null;
  dimension?: string | null;
  value?: string | null;
}

export interface AssociationData {
  a: string;
  b: string;
  method: "spearman";
  value: number;
  n: number;
  points: [number, number][];
}

export interface DatasetFacts {
  filename: string;
  sheet: string | null;
  rows: number;
  columns: number;
  fingerprint: string;
  time_column: string | null;
  grain: "day" | "month" | "year" | null;
}

/** A column that may be a key dimension of the cube (M18), best first. */
export interface KeyOption {
  column: string;
  kind: "category" | "boolean" | "scale";
  in_use: boolean;
  /** Many missing or near-unique values: a poor grouping. */
  weak: boolean;
}

/** A number column the Dashboard may measure (M21), in automatic order. */
export interface MeasureOption {
  column: string;
  kind: "number" | "integer";
  in_use: boolean;
  /** Many missing values. */
  weak: boolean;
}

export interface DashboardPack {
  /** Set when the server keeps the parsed table in memory (M15a). */
  table_token?: string | null;
  table_expires_in?: number | null;
  facts: DatasetFacts;
  cube: Cube;
  candidates: BlockCandidate[];
  layout: string[];
  headline: string | null;
  kpis: KpiSpec[];
  associations: AssociationData[];
  extras: Record<string, NumericSummary>;
  /** Missing on a backend older than v0.14.0. */
  key_options?: KeyOption[];
  /** "user" when the request named the keys. */
  keys_source?: "auto" | "user";
  /** Missing on a backend older than v0.16.0. */
  measure_options?: MeasureOption[];
  /** "user" when the request named the measures. */
  measures_source?: "auto" | "user";
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function isDashboardPack(value: unknown): value is DashboardPack {
  return (
    isObject(value) &&
    isObject(value.facts) &&
    isObject(value.cube) &&
    Array.isArray(value.cube.dimensions) &&
    Array.isArray(value.cube.measures) &&
    Array.isArray(value.cube.cells) &&
    Array.isArray(value.candidates) &&
    Array.isArray(value.layout) &&
    Array.isArray(value.kpis) &&
    Array.isArray(value.associations) &&
    isObject(value.extras)
  );
}
