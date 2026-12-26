/** Text helpers of the calculated columns section. Pure, so they are unit-tested. */
import type { ErrorDetails } from "@/lib/api/client";
import type { NumericSummary } from "@/lib/api/exploreTypes";
import { fill, type AppMessages } from "@/lib/i18n/app";

import { NAME_MAX_CHARS, type Calculated } from "./types";

/** A column name as a formula writes it. */
export function quoteColumn(name: string): string {
  return `[${name.replaceAll("]", "]]")}]`;
}

/** `piece` in place of the selection, and where the caret goes. */
export function insertAt(text: string, start: number, end: number, piece: string): { text: string; caret: number } {
  return { text: text.slice(0, start) + piece + text.slice(end), caret: start + piece.length };
}

/** Is there a division sign outside the column names? Only chooses a hint. */
export function divides(formula: string): boolean {
  return /[/÷]/.test(formula.replace(/\[(?:[^\]]|\]\])*\]/g, ""));
}

/**
 * The limits as typed: separated by a semicolon, a space, or a comma and a
 * space. A comma between digits is a decimal comma. Null when one of them is
 * not a number; their order is the backend's to judge.
 */
export function parseEdges(text: string): string[] | null {
  const parts = text.split(/;|,\s|\s/).filter((part) => part !== "");
  const edges = parts.map((part) => part.replace("−", "-").replace(",", "."));
  return edges.length > 0 && edges.every((edge) => /^-?\d+(\.\d+)?$/.test(edge)) ? edges : null;
}

/** The quartiles of the column: four groups of about the same size. */
export function proposeEdges(numeric: NumericSummary): string[] {
  const quartiles = [numeric.p25, numeric.median, numeric.p75].filter((x) => x !== null);
  return [...new Set(quartiles.map((x) => String(Number(x.toFixed(2)))))];
}

/** `base` cut to the rules for names, with a number when the table has it. */
export function proposeName(base: string, taken: string[]): string {
  const clean = base.replace(/[[\]:]/g, "").trim();
  const used = new Set(taken.map((name) => name.toLowerCase()));
  for (let n = 1; ; n += 1) {
    const end = n === 1 ? "" : ` ${n}`;
    const name = clean.slice(0, NAME_MAX_CHARS - end.length).trim() + end;
    if (!used.has(name.toLowerCase())) return name;
  }
}

/** What a calculated column is made of, on one line. */
export function describeCalculated(t: AppMessages, item: Calculated): string {
  const c = t.calculated;
  if (item.type === "formula") return item.formula;
  if (item.type === "date_part") return fill(c.partOf, { part: c.parts[item.part], column: item.column });
  return fill(c.rangesOf, { column: item.column, edges: item.edges.join("; ") });
}

/** The sentence for an `invalid_calculated` answer; null when the reason is missing or new. */
export function calculatedError(t: AppMessages, details: ErrorDetails | null): string | null {
  const find = (field: string) => details?.find((d) => d.field === field)?.message ?? "";
  const reasons: Record<string, string> = t.calculated.reasons;
  const reason = find("reason");
  if (!Object.hasOwn(reasons, reason)) return null;
  return fill(reasons[reason], { column: find("column"), value: find("value") });
}
