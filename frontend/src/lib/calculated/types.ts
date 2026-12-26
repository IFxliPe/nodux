/**
 * Columns the visitor adds (M20). The browser only keeps and sends the
 * definitions; the backend reads the formula and computes every value.
 * Field names mirror backend/app/schemas/calculated.py.
 */
import type { Locale } from "@/lib/i18n/locale";

export const DATE_PARTS = ["year", "quarter", "month", "weekday", "hour"] as const;
export type DatePart = (typeof DATE_PARTS)[number];

export type Calculated =
  | { type: "formula"; name: string; formula: string }
  /** `locale`: the language of the month, weekday and quarter names. */
  | { type: "date_part"; name: string; column: string; part: DatePart; locale: Locale }
  /** `edges`: decimal numbers as text, with a point, in increasing order. */
  | { type: "ranges"; name: string; column: string; edges: string[] };

/** As the backend: a longer list is refused. */
export const CALCULATED_MAX = 10;
export const NAME_MAX_CHARS = 60;
export const FORMULA_MAX_CHARS = 300;

const LOCALES: readonly unknown[] = ["en", "es", "fr"];
const isText = (value: unknown): value is string => typeof value === "string";

function isCalculated(raw: unknown): raw is Calculated {
  if (typeof raw !== "object" || raw === null) return false;
  const item = raw as Record<string, unknown>;
  const fields = Object.keys(item).length;
  if (!isText(item.name)) return false;
  switch (item.type) {
    case "formula":
      return fields === 3 && isText(item.formula);
    case "date_part":
      return (
        fields === 5 &&
        isText(item.column) &&
        (DATE_PARTS as readonly unknown[]).includes(item.part) &&
        LOCALES.includes(item.locale)
      );
    case "ranges":
      return fields === 4 && isText(item.column) && Array.isArray(item.edges) && item.edges.every(isText);
    default:
      return false;
  }
}

/** Shape and count only; whether a definition makes sense is the backend's answer. */
export function isCalculatedList(raw: unknown): raw is Calculated[] {
  return Array.isArray(raw) && raw.length <= CALCULATED_MAX && raw.every(isCalculated);
}
