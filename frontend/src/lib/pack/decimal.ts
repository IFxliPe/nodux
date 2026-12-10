/**
 * Exact decimal text from BigInt parts (number rule: Python computes the
 * base sums and counts, the browser only adds and divides). Rounding is
 * half-up away from zero, like Python's ROUND_HALF_UP, and negative zero is
 * printed without the sign. Never parse these strings back into floats for
 * business figures; use toPlotNumber (geometry only).
 */

const TEN = 10n;

function withPoint(digits: bigint, places: number, negative: boolean): string {
  const sign = negative && digits !== 0n ? "-" : "";
  const text = digits.toString();
  if (places === 0) return sign + text;
  const padded = text.padStart(places + 1, "0");
  return `${sign}${padded.slice(0, -places)}.${padded.slice(-places)}`;
}

/** Exact num/den with `places` decimals, half-up away from zero; den > 0. */
export function divideHalfUp(num: bigint, den: bigint, places: number): string {
  if (den <= 0n) throw new RangeError("divideHalfUp needs a positive denominator");
  const negative = num < 0n;
  const scaled = (negative ? -num : num) * TEN ** BigInt(places);
  let quotient = scaled / den;
  if (2n * (scaled % den) >= den) quotient += 1n;
  return withPoint(quotient, places, negative);
}

/** A scaled integer sum as exact decimal text (trailing zeros kept). */
export function scaledText(sum: bigint, scale: number): string {
  const negative = sum < 0n;
  return withPoint(negative ? -sum : sum, scale, negative);
}

/** sum / 10**scale / n; null when n is 0. */
export function meanText(sum: bigint, scale: number, n: number, places = 6): string | null {
  if (n === 0) return null;
  return divideHalfUp(sum, BigInt(n) * TEN ** BigInt(scale), places);
}

/** part / whole; null when whole is 0. */
export function ratioText(part: number | bigint, whole: number | bigint, places = 4): string | null {
  const den = BigInt(whole);
  if (den === 0n) return null;
  return divideHalfUp(BigInt(part), den, places);
}

/** Exact a0/a1 vs b0/b1 (positive denominators). */
export function compareRatio(a: [bigint, bigint], b: [bigint, bigint]): -1 | 0 | 1 {
  const left = a[0] * b[1];
  const right = b[0] * a[1];
  return left < right ? -1 : left > right ? 1 : 0;
}

/** Approximate number for plot geometry only (bar widths, axes). */
export function toPlotNumber(text: string | null): number | null {
  if (text === null) return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}

/** Exact decimal text rounded to `places`, half-up away from zero. */
export function roundText(value: string, places: number): string {
  const negative = value.startsWith("-");
  const [whole, fraction = ""] = value.replace(/^[-+]/, "").split(".");
  const digits = BigInt(whole + fraction || "0");
  return divideHalfUp(negative ? -digits : digits, TEN ** BigInt(fraction.length), places);
}
