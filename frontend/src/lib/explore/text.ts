/**
 * Sentences for the generic explorer. The backend sends codes and numbers;
 * the wording lives here so it can be translated later.
 */
import type { ColumnKind, GenericInsight } from "@/lib/api/exploreTypes";
import { formatNumber, formatPct } from "@/lib/format";
import type { AppMessages } from "@/lib/i18n/app";

export function kindLabel(t: AppMessages, kind: ColumnKind): string {
  return Object.hasOwn(t.kinds, kind) ? t.kinds[kind] : kind;
}

/** Short label for a column warning code; an unknown code is shown as is. */
export function columnWarningLabel(t: AppMessages, code: string): string {
  return Object.hasOwn(t.warnings, code) ? t.warnings[code as keyof AppMessages["warnings"]] : code;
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
