/**
 * The Dashboard's key columns: which ones a pack compares, and which ones
 * the visitor chose (M18). Pure helpers; the server validates every choice
 * and rebuilds the pack (docs/METRICS.md, "Dashboard pack").
 */
import type { DashboardPack } from "@/lib/api/dashboardTypes";

/** Mirrors MAX_KEY_DIMENSIONS in backend/app/services/dashboard_candidates.py. */
const MAX_KEYS = 4;

/** Key columns of the cube, without the time column. */
export function packKeys(pack: DashboardPack): string[] {
  return pack.cube.dimensions.filter((dim) => dim.kind !== "time").map((dim) => dim.column);
}

/** The keys the visitor asked for, or null for the automatic pick. A key the
 * cube had no room for is still part of the choice: the cube drops from the
 * end, so the dropped ones go back in reverse order. */
export function chosenKeys(pack: DashboardPack): string[] | null {
  if (pack.keys_source !== "user") return null;
  return [...packKeys(pack), ...[...pack.cube.dropped_dimensions].reverse()];
}

/** The keys in force: the choice, or what the automatic pick compares. */
export function currentKeys(pack: DashboardPack): string[] {
  return chosenKeys(pack) ?? packKeys(pack);
}

/** Keys with this column in: in a free slot, else in the place of the last
 * (lowest-ranked) one. */
export function replaceLast(keys: string[], column: string, room: number): string[] {
  if (keys.includes(column)) return keys;
  return [...keys.slice(0, room - 1), column];
}

/** How many columns can be chosen: the time column takes one place. */
export function roomFor(pack: DashboardPack): number {
  return MAX_KEYS - (pack.facts.time_column ? 1 : 0);
}

/** Same keys in the same order. */
export function sameKeys(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((key, i) => key === b[i]);
}

/** Stored keys that cannot be used any more: no longer an option, or past
 * the free slots (a column became the time column). */
export function staleKeys(stored: string[] | null, pack: DashboardPack): string[] {
  if (!stored || !pack.key_options) return [];
  const options = new Set(pack.key_options.map((option) => option.column));
  const gone = stored.filter((key) => !options.has(key));
  return gone.length > 0 ? gone : stored.slice(roomFor(pack));
}

/** The stored keys when the automatic pack does not have them already and
 * every one can still be used; else null. */
export function keysToFetch(stored: string[] | null, pack: DashboardPack): string[] | null {
  if (!stored || stored.length === 0 || !pack.key_options) return null;
  if (sameKeys(stored, packKeys(pack)) || staleKeys(stored, pack).length > 0) return null;
  return stored;
}
