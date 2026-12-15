import type { Locale } from "@/lib/i18n/locale";
import facts from "./landing-facts.json";

/**
 * Real engine output on the synthetic samples, written by
 * backend/scripts/make_landing_facts.py (a backend test fails when it drifts).
 * Values are decimal strings computed in Python; the landing only formats them.
 */
export type AskFacts = {
  question: string;
  chips: string[];
  group: string;
  value: string;
  groups: number;
  rows: number;
  bars: string[];
};

export type PreviewFacts = {
  months: string[];
  revenue: string[];
  total: string;
  total_thousands: string;
  previous_total: string;
  change_pct: string;
};

export type LandingFacts = { ask: Record<Locale, AskFacts>; preview: PreviewFacts };

export const landingFacts: LandingFacts = facts;

export function askFacts(locale: Locale): AskFacts {
  return landingFacts.ask[locale] ?? landingFacts.ask.en;
}

/** Puts values into a landing template: "{group}: {value}" (the app's `fill` lives in the app bundle). */
export function fillSlots(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (slot, key: string) =>
    Object.hasOwn(values, key) ? String(values[key]) : slot,
  );
}

/** Bar heights in percent of the largest value (display only). */
export function barHeights(values: string[]): number[] {
  const numbers = values.map(Number);
  const max = Math.max(...numbers);
  return numbers.map((n) => (max > 0 ? Math.round((n / max) * 100) : 0));
}
