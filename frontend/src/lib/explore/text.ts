/**
 * Sentences for the generic explorer. The backend sends codes and numbers;
 * the wording lives here so it can be translated later.
 */
import type { ColumnKind, GenericInsight } from "@/lib/api/exploreTypes";
import { formatNumber, formatPct } from "@/lib/format";

export const KIND_LABEL: Record<ColumnKind, string> = {
  number: "Number",
  integer: "Integer",
  date: "Date",
  datetime: "Date and time",
  boolean: "Yes / no",
  category: "Category",
  text: "Text",
  id: "Identifier",
  empty: "Empty",
  constant: "Constant",
};

const WARNING_LABEL: Record<string, string> = {
  high_missing: "Many missing values",
  constant: "Same value everywhere",
  empty: "No values",
  mixed_types: "Mixed value types",
  ambiguous_dates: "Ambiguous dates",
};

export function columnWarningLabel(code: string): string {
  return WARNING_LABEL[code] ?? code;
}

const METHOD_LABEL: Record<string, string> = {
  spearman: "Spearman",
  cramers_v: "Cramér's V",
};

type Params = GenericInsight["params"];

function text(params: Params, key: string): string {
  const value = params[key];
  return value === null || value === undefined ? "—" : String(value);
}

function num(params: Params, key: string, digits = 2): string {
  const value = params[key];
  return typeof value === "number" ? formatNumber(value, digits) : "—";
}

function pct(params: Params, key: string): string {
  const value = params[key];
  return typeof value === "number" ? formatPct(value) : "—";
}

export function describeExploreInsight({ code, params }: GenericInsight): string {
  switch (code) {
    case "strong_association": {
      const method = METHOD_LABEL[text(params, "method")] ?? text(params, "method");
      return `${text(params, "a")} and ${text(params, "b")} are strongly associated (${method} ${num(params, "value")}).`;
    }
    case "dominant_category":
      return `In ${text(params, "column")}, "${text(params, "value")}" makes up ${pct(params, "share_pct")} of the rows.`;
    case "outliers":
      return `${text(params, "column")} has ${num(params, "outliers", 0)} unusual values (${pct(params, "share_pct")} of the rows).`;
    case "high_missing":
      return `${text(params, "column")} is missing in ${pct(params, "missing_pct")} of the rows.`;
    case "period_change": {
      const change = params.change_pct;
      const direction = typeof change === "number" && change < 0 ? "fell" : "rose";
      const size = typeof change === "number" ? formatPct(Math.abs(change)) : "—";
      return `Rows per period by ${text(params, "column")} ${direction} ${size} from ${text(params, "from")} to ${text(params, "to")}.`;
    }
    default:
      return "A pattern was found in the data.";
  }
}

export function describeLimitation({ code, params }: GenericInsight): string {
  switch (code) {
    case "no_rows_after_filters":
      return "No rows match the current filters. Clear or change a filter to see results.";
    case "small_sample":
      return `Only ${num(params, "rows", 0)} rows: patterns may be due to chance.`;
    case "ambiguous_dates":
      return `Dates in ${text(params, "column")} could be read as day/month or month/day.`;
    default:
      return "Some results may be incomplete.";
  }
}
