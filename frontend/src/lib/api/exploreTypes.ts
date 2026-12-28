/**
 * Response shapes of the generic explorer endpoints (/datasets/profile and
 * /datasets/explore). Field names mirror backend/app/schemas/explore.py.
 * Floats are rounded by the backend; NaN/inf arrive as null. Percentages are 0-100.
 */

export type ColumnKind =
  | "number"
  | "integer"
  | "date"
  | "datetime"
  | "boolean"
  | "category"
  | "text"
  | "id"
  | "empty"
  | "constant";

export type Role = "measure" | "dimension" | "time" | "identifier" | "free_text" | "ignored";

/** Kinds a user may force. "empty" and "constant" are observations, not choices. */
export const OVERRIDE_KINDS: readonly ColumnKind[] = [
  "number",
  "integer",
  "date",
  "datetime",
  "boolean",
  "category",
  "text",
  "id",
];

export type KindOverrides = Record<string, ColumnKind>;

export interface ValueCount {
  value: string;
  count: number;
}

export interface HistogramBin {
  start: number;
  end: number;
  count: number;
}

export interface NumericSummary {
  min: number | null;
  max: number | null;
  mean: number | null;
  median: number | null;
  std: number | null;
  p25: number | null;
  p75: number | null;
  outliers: number;
  histogram: HistogramBin[];
}

export interface TemporalSummary {
  min: string;
  max: string;
  span_days: number;
}

/** This column restates `column` (M15b): its brackets, or its code. */
export interface DerivedLink {
  column: string;
  relation: "bracket" | "code";
}

export interface ColumnProfile {
  name: string;
  kind: ColumnKind;
  role: Role;
  present: number;
  missing: number;
  missing_pct: number;
  distinct: number;
  top_values: ValueCount[];
  numeric: NumericSummary | null;
  temporal: TemporalSummary | null;
  avg_length: number | null;
  decimal_separator: string | null;
  overridden: boolean;
  warnings: string[];
  /** Missing from a backend older than v0.10.0. */
  derived_from?: DerivedLink[];
  /** Codes of the rules that decided this column beyond plain reading (M22).
   * Empty for a type the visitor chose; missing from a backend older than v0.17.0. */
  reading?: string[];
}

export interface DatasetWarning {
  code: string;
  column: string | null;
  message: string;
}

export interface SalesTemplate {
  mapping: Record<string, string | null>;
}

/** Something the loader changed or could not read; `message` is English. */
export interface Notice {
  code: string;
  params: Record<string, number | string>;
  message: string;
}

export interface ProfileResponse {
  /** Set when the server keeps the parsed table in memory (M15a). */
  table_token?: string | null;
  table_expires_in?: number | null;
  filename: string;
  file_type: "csv" | "xlsx";
  sheets: string[];
  sheet: string | null;
  rows: number;
  columns_count: number;
  duplicate_rows: number;
  columns: ColumnProfile[];
  warnings: DatasetWarning[];
  /** Plain strings come from a backend older than v0.10.0. */
  notices: (Notice | string)[];
  sales_template: SalesTemplate | null;
  /** Of the file and sheet, as in the dashboard pack. Missing from a backend
   * older than v0.15.0, which does not know calculated columns either. */
  fingerprint?: string | null;
}

export interface Overview {
  rows: number;
  columns: number;
  completeness_pct: number;
  duplicate_rows: number;
  kinds: Record<string, number>;
}

export interface Period {
  period: string;
  count: number;
  sums: Record<string, number | null>;
}

export interface TimeSeries {
  column: string;
  grain: "day" | "month" | "year";
  periods: Period[];
}

export interface Pair {
  a: string;
  b: string;
  method: "spearman" | "cramers_v";
  value: number;
  n: number;
}

export interface Relationships {
  measures: string[];
  spearman: (number | null)[][];
  dimensions: string[];
  cramers_v: (number | null)[][];
  top_pairs: Pair[];
}

export interface GroupStat {
  value: string;
  n: number;
  mean: number | null;
  median: number | null;
  small: boolean;
}

export interface GroupComparison {
  dimension: string;
  measure: string;
  groups: GroupStat[];
}

export type FilterOp = "eq" | "ne" | "in" | "gt" | "gte" | "lt" | "lte" | "between";

export interface FilterClause {
  column: string;
  op: FilterOp;
  value: string | number | (string | number)[];
}

export interface GenericInsight {
  code: string;
  params: Record<string, string | number | null>;
}

export interface ExploreResponse {
  /** Set when the server keeps the parsed table in memory (M15a). */
  table_token?: string | null;
  table_expires_in?: number | null;
  profile: ProfileResponse;
  overview: Overview;
  time: TimeSeries | null;
  relationships: Relationships;
  groups: GroupComparison[];
  insights: GenericInsight[];
  limitations: GenericInsight[];
  filters: FilterClause[];
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** Shallow contract check: enough to reject an unrelated JSON body. */
export function isProfileResponse(value: unknown): value is ProfileResponse {
  return (
    isObject(value) &&
    typeof value.filename === "string" &&
    typeof value.rows === "number" &&
    Array.isArray(value.columns) &&
    Array.isArray(value.sheets)
  );
}

export function isExploreResponse(value: unknown): value is ExploreResponse {
  return (
    isObject(value) &&
    isProfileResponse(value.profile) &&
    isObject(value.overview) &&
    isObject(value.relationships) &&
    Array.isArray(value.insights) &&
    Array.isArray(value.limitations)
  );
}
