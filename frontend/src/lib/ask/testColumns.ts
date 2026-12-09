import type { ColumnKind, ColumnProfile, Role } from "@/lib/api/exploreTypes";

/** Minimal column profiles for unit tests (survey sample column names). */
export function column(name: string, kind: ColumnKind, role: Role): ColumnProfile {
  return {
    name,
    kind,
    role,
    present: 600,
    missing: 0,
    missing_pct: 0,
    distinct: 3,
    top_values: [],
    numeric: null,
    temporal: null,
    avg_length: null,
    decimal_separator: null,
    overridden: false,
    warnings: [],
  };
}

export const SURVEY_COLUMNS: ColumnProfile[] = [
  column("respondent_id", "id", "identifier"),
  column("submitted_at", "date", "time"),
  column("age", "integer", "measure"),
  column("gender", "category", "dimension"),
  column("country", "category", "dimension"),
  column("channel", "category", "dimension"),
  column("satisfaction", "integer", "measure"),
  column("nps", "integer", "measure"),
  column("monthly_spend", "number", "measure"),
  column("subscribed", "boolean", "dimension"),
  column("comment", "text", "free_text"),
];
