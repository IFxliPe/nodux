/**
 * Display formatting for backend figures.
 *
 * Money and ratios arrive as decimal strings. They are formatted with string
 * operations only, so no float rounding can change a business figure.
 *
 * Every function takes an optional locale. English output stays exactly as
 * it was before locales existed ("1,234.50", "31.25%", "14 Mar 2026"). For
 * es/fr the English text is built first, then "," and "." are swapped for the
 * locale's separators in one pass, so grouping is the same in every language.
 */

import type { Locale } from "./i18n/locale";

type Separators = { group: string; decimal: string };

const separatorCache = new Map<Locale, Separators>();

function separators(locale: Locale): Separators {
  let found = separatorCache.get(locale);
  if (!found) {
    const parts = new Intl.NumberFormat(locale).formatToParts(12345.6);
    found = {
      group: parts.find((p) => p.type === "group")?.value ?? ",",
      decimal: parts.find((p) => p.type === "decimal")?.value ?? ".",
    };
    separatorCache.set(locale, found);
  }
  return found;
}

/** English-formatted number text -> the same digits with the locale separators. */
function localize(text: string, locale: Locale | undefined): string {
  if (!locale || locale === "en") return text;
  const { group, decimal } = separators(locale);
  return text.replace(/[,.]/g, (ch) => (ch === "," ? group : decimal));
}

/** Space before "%": none in English, no-break in Spanish, narrow no-break in French. */
function percentSign(locale: Locale | undefined): string {
  if (locale === "es") return " %";
  if (locale === "fr") return " %";
  return "%";
}

function splitSign(value: string): { sign: string; digits: string } {
  return value.startsWith("-") ? { sign: "-", digits: value.slice(1) } : { sign: "", digits: value };
}

function groupThousands(integer: string): string {
  return integer.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/** "-1234567.50" -> "-1,234,567.50" (es "-1.234.567,50") */
export function formatMoney(value: string, locale?: Locale): string {
  const { sign, digits } = splitSign(value);
  const [integer, fraction] = digits.split(".");
  return localize(`${sign}${groupThousands(integer)}${fraction ? `.${fraction}` : ""}`, locale);
}

/** Ratio with up to 4 decimals -> percent with 2 decimals: "0.3125" -> "31.25%". */
export function formatPercent(ratio: string | null, locale?: Locale): string {
  if (ratio === null) return "—";
  const { sign, digits } = splitSign(ratio);
  const [integer, fraction = ""] = digits.split(".");
  const padded = fraction.padEnd(4, "0");
  const whole = `${integer}${padded.slice(0, 2)}`.replace(/^0+(?=\d)/, "");
  return `${localize(`${sign}${groupThousands(whole)}.${padded.slice(2, 4)}`, locale)}${percentSign(locale)}`;
}

export function formatCount(value: number, locale?: Locale): string {
  return localize(value.toLocaleString("en-US"), locale);
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * es/fr dates through Intl, always in UTC, so a "YYYY-MM-DD" never moves a
 * day whatever the browser's time zone.
 */
function intlDate(year: number, month: number, day: number, locale: Locale, withDay: boolean): string {
  const text = new Intl.DateTimeFormat(locale, {
    ...(withDay ? { day: "numeric" as const } : {}),
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(Date.UTC(year, month - 1, day));
  // Some ICU versions write Spanish short months as "mar."; keep French "déc.".
  return locale === "es" ? text.replace(/\.(?=\s)/, "") : text;
}

function validParts(year: string, month: string, day = "1"): boolean {
  const m = Number(month);
  return /^\d{4}$/.test(year) && m >= 1 && m <= 12 && Number(day) >= 1 && Number(day) <= 31;
}

/** "2026-03" -> "Mar 2026" (fr "mars 2026") */
export function formatMonth(key: string, locale?: Locale): string {
  const [year, month] = key.split("-");
  if (locale && locale !== "en" && validParts(year, month)) {
    return intlDate(Number(year), Number(month), 1, locale, false);
  }
  return `${MONTHS[Number(month) - 1] ?? month} ${year}`;
}

/**
 * "2026-03-14" -> "14 Mar 2026" (es "14 mar 2026"). A year or month column
 * has less to show: "1952" stays, "2024-03" -> "Mar 2024".
 */
export function formatDate(value: string, locale?: Locale): string {
  if (/^\d{4}$/.test(value)) return value;
  if (/^\d{4}-\d{2}$/.test(value)) return formatMonth(value, locale);
  const [year, month, day] = value.split("-");
  if (locale && locale !== "en" && validParts(year, month, day)) {
    return intlDate(Number(year), Number(month), Number(day), locale, true);
  }
  return `${Number(day)} ${MONTHS[Number(month) - 1] ?? month} ${year}`;
}

/**
 * Plot position only. Charts need numbers to place marks; the labels shown
 * next to the marks always use the original strings.
 */
export function toPlotNumber(value: string | null): number {
  if (value === null) return 0;
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

/**
 * Float from the explorer (statistics, not money) -> "1,234.5".
 * null, NaN and infinity become a dash, never "NaN" or "0".
 */
export function formatNumber(value: number | null, maxFractionDigits = 2, locale?: Locale): string {
  if (value === null || !Number.isFinite(value)) return "—";
  // signDisplay "negative": -0.001 rounds to "0", not "-0".
  const text = new Intl.NumberFormat("en-US", {
    maximumFractionDigits: maxFractionDigits,
    signDisplay: "negative",
  }).format(value);
  return localize(text, locale);
}

/** Percentage already on a 0-100 scale -> "12.3%". */
export function formatPct(value: number | null, locale?: Locale): string {
  if (value === null || !Number.isFinite(value)) return "—";
  const text = new Intl.NumberFormat("en-US", {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }).format(value);
  return `${localize(text, locale)}${percentSign(locale)}`;
}
