/**
 * Display formatting for backend figures.
 *
 * Money and ratios arrive as decimal strings. They are formatted with string
 * operations only, so no float rounding can change a business figure.
 */

function splitSign(value: string): { sign: string; digits: string } {
  return value.startsWith("-") ? { sign: "-", digits: value.slice(1) } : { sign: "", digits: value };
}

function groupThousands(integer: string): string {
  return integer.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/** "-1234567.50" -> "-1,234,567.50" */
export function formatMoney(value: string): string {
  const { sign, digits } = splitSign(value);
  const [integer, fraction] = digits.split(".");
  return `${sign}${groupThousands(integer)}${fraction ? `.${fraction}` : ""}`;
}

/** Ratio with up to 4 decimals -> percent with 2 decimals: "0.3125" -> "31.25%". */
export function formatPercent(ratio: string | null): string {
  if (ratio === null) return "—";
  const { sign, digits } = splitSign(ratio);
  const [integer, fraction = ""] = digits.split(".");
  const padded = fraction.padEnd(4, "0");
  const whole = `${integer}${padded.slice(0, 2)}`.replace(/^0+(?=\d)/, "");
  return `${sign}${groupThousands(whole)}.${padded.slice(2, 4)}%`;
}

export function formatCount(value: number): string {
  return value.toLocaleString("en-US");
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-03" -> "Mar 2026" */
export function formatMonth(key: string): string {
  const [year, month] = key.split("-");
  return `${MONTHS[Number(month) - 1] ?? month} ${year}`;
}

/** "2026-03-14" -> "14 Mar 2026" */
export function formatDate(value: string): string {
  const [year, month, day] = value.split("-");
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
export function formatNumber(value: number | null, maxFractionDigits = 2): string {
  if (value === null || !Number.isFinite(value)) return "—";
  // signDisplay "negative": -0.001 rounds to "0", not "-0".
  return new Intl.NumberFormat("en-US", {
    maximumFractionDigits: maxFractionDigits,
    signDisplay: "negative",
  }).format(value);
}

/** Percentage already on a 0-100 scale -> "12.3%". */
export function formatPct(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "—";
  return `${new Intl.NumberFormat("en-US", {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }).format(value)}%`;
}
