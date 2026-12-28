/**
 * Sentences for the generic explorer. The backend sends codes and numbers;
 * the wording comes from the app dictionary (`t.explorer`). Column names and
 * values from the user's file are never translated.
 */
import type { ColumnKind, ColumnProfile, DerivedLink, GenericInsight, Overview } from "@/lib/api/exploreTypes";
import { formatNumber, formatPct } from "@/lib/format";
import { fill, type AppMessages } from "@/lib/i18n/app";
import type { Locale } from "@/lib/i18n/locale";

export function kindLabel(t: AppMessages, kind: ColumnKind): string {
  return Object.hasOwn(t.kinds, kind) ? t.kinds[kind] : kind;
}

/** One line under a column card: this column restates another one (M15b). */
export function derivedText(t: AppMessages, link: DerivedLink): string {
  const template = link.relation === "bracket" ? t.explorer.derivedBracket : t.explorer.derivedCode;
  return fill(template, { column: link.column });
}

/** Short label for a column warning code; an unknown code is shown as is. */
export function columnWarningLabel(t: AppMessages, code: string): string {
  return Object.hasOwn(t.warnings, code) ? t.warnings[code as keyof AppMessages["warnings"]] : code;
}

/** How a column was read, when a rule beyond plain reading decided it; null for an unknown code. */
export function readingLabel(t: AppMessages, code: string): string | null {
  return Object.hasOwn(t.reading, code) ? t.reading[code as keyof AppMessages["reading"]] : null;
}

/** The notes of one column, ready to show. */
export function readingNotes(t: AppMessages, column: ColumnProfile): string[] {
  return (column.reading ?? []).map((code) => readingLabel(t, code)).filter((note) => note !== null);
}

/** Name of an association method; an unknown method is shown as is. */
export function methodLabel(t: AppMessages, method: string): string {
  const methods = t.explorer.methods;
  return Object.hasOwn(methods, method) ? methods[method as keyof typeof methods] : method;
}

/** Completeness KPI; a dash when no row is left (0 % would be misleading). */
export function completenessText(overview: Overview, locale: Locale): string {
  return overview.rows === 0 ? "—" : formatPct(overview.completeness_pct, locale);
}

type Params = GenericInsight["params"];

function reader(params: Params, locale: Locale) {
  return {
    text(key: string): string {
      const value = params[key];
      return value === null || value === undefined ? "—" : String(value);
    },
    num(key: string, digits = 2): string {
      const value = params[key];
      return typeof value === "number" ? formatNumber(value, digits, locale) : "—";
    },
    pct(key: string): string {
      const value = params[key];
      return typeof value === "number" ? formatPct(value, locale) : "—";
    },
  };
}

export function describeExploreInsight({ code, params }: GenericInsight, t: AppMessages, locale: Locale): string {
  const e = t.explorer;
  const p = reader(params, locale);
  switch (code) {
    case "strong_association":
      return fill(e.association, {
        a: p.text("a"),
        b: p.text("b"),
        method: methodLabel(t, p.text("method")),
        value: p.num("value"),
      });
    case "dominant_category":
      return fill(e.dominant, { column: p.text("column"), value: p.text("value"), share: p.pct("share_pct") });
    case "outliers":
      return fill(e.outliers, { column: p.text("column"), n: p.num("outliers", 0), share: p.pct("share_pct") });
    case "high_missing":
      return fill(e.highMissing, { column: p.text("column"), share: p.pct("missing_pct") });
    case "period_change": {
      const change = params.change_pct;
      return fill(e.periodChange, {
        column: p.text("column"),
        direction: typeof change === "number" && change < 0 ? e.fell : e.rose,
        size: typeof change === "number" ? formatPct(Math.abs(change), locale) : "—",
        from: p.text("from"),
        to: p.text("to"),
      });
    }
    default:
      return e.patternFound;
  }
}

export function describeLimitation({ code, params }: GenericInsight, t: AppMessages, locale: Locale): string {
  const e = t.explorer;
  const p = reader(params, locale);
  switch (code) {
    case "no_rows_after_filters":
      return e.noRowsAfterFilters;
    case "small_sample":
      return fill(e.smallSample, { rows: p.num("rows", 0) });
    case "ambiguous_dates":
      return fill(e.ambiguousDates, { column: p.text("column") });
    default:
      return e.incomplete;
  }
}
