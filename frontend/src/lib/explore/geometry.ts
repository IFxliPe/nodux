/**
 * Pure chart math for the explorer. Positions only: every label shown next
 * to a mark is formatted from the backend value, not from these numbers.
 */

/** Most labels a heatmap shows per axis; the rest are left out with a note. */
export const HEATMAP_MAX = 12;

/** Each count as a percent (0-100) of the largest one. */
export function barWidths(counts: number[]): number[] {
  const max = Math.max(0, ...counts);
  if (max === 0) return counts.map(() => 0);
  return counts.map((c) => (Math.max(0, c) / max) * 100);
}

function round(n: number): string {
  return n.toFixed(1);
}

/**
 * One SVG path per run of non-null values. A null (or a period with no rows,
 * passed as null) breaks the line. The y axis spans [min(0, min), max].
 * A run of one point is drawn as a dot: "M x y h0" with round caps.
 */
export function lineSegments(values: (number | null)[], width: number, height: number): string[] {
  const numbers = values.filter((v): v is number => v !== null && Number.isFinite(v));
  if (numbers.length === 0) return [];
  const low = Math.min(0, ...numbers);
  const high = Math.max(...numbers);
  const span = high - low || 1;
  const x = (i: number) => (values.length === 1 ? width / 2 : (i / (values.length - 1)) * width);
  const y = (v: number) => height - ((v - low) / span) * height;

  const segments: string[] = [];
  let run: string[] = [];
  const flush = () => {
    if (run.length === 1) segments.push(`${run[0]} h0`);
    else if (run.length > 1) segments.push(run.join(" "));
    run = [];
  };
  values.forEach((v, i) => {
    if (v === null || !Number.isFinite(v)) {
      flush();
      return;
    }
    run.push(`${run.length === 0 ? "M" : "L"}${round(x(i))} ${round(y(v))}`);
  });
  flush();
  return segments;
}

export type HeatTone = "accent" | "warn" | "none";

/**
 * Cell colour. Diverging (Spearman, -1..1): positive accent, negative warn.
 * Sequential (Cramér's V, 0..1): accent. Opacity grows with the strength.
 */
export function heatStyle(value: number | null, diverging: boolean): { tone: HeatTone; opacity: number } {
  if (value === null || !Number.isFinite(value)) return { tone: "none", opacity: 0 };
  const strength = Math.min(1, Math.abs(value));
  const opacity = Math.round((0.15 + 0.85 * strength) * 1000) / 1000;
  const tone: HeatTone = diverging && value < 0 ? "warn" : "accent";
  return { tone, opacity };
}
