/**
 * The Dashboard's columns: which ones a pack compares (keys) and measures,
 * and which ones the visitor chose (M18, M21). Pure helpers; the server
 * validates every choice and rebuilds the pack (docs/METRICS.md, "Dashboard pack").
 */
import type { DashboardPack } from "@/lib/api/dashboardTypes";
import type { ColumnProfile } from "@/lib/api/exploreTypes";

/** Mirrors MAX_KEY_DIMENSIONS in backend/app/services/dashboard_candidates.py. */
const MAX_KEYS = 4;
/** Mirrors MAX_MEASURES in the same file. */
export const MAX_MEASURES = 6;

/** What the visitor chose, in order; null = the automatic pick. */
export interface Choice {
  keys: string[] | null;
  measures: string[] | null;
}

export const AUTOMATIC: Choice = { keys: null, measures: null };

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

/** The columns the pack measures. */
export function packMeasures(pack: DashboardPack): string[] {
  return pack.cube.measures.map((measure) => measure.column);
}

/** The measures the visitor asked for, or null for the automatic pick. */
export function chosenMeasures(pack: DashboardPack): string[] | null {
  return pack.measures_source === "user" ? packMeasures(pack) : null;
}

/** Keys with this column in: in a free slot, else in the place of the last
 * (lowest-ranked) one. */
export function replaceLast(keys: string[], column: string, room: number): string[] {
  if (keys.includes(column)) return keys;
  return [...keys.slice(0, room - 1), column];
}

/** The measures with this column added at the end. When all places are taken
 * the last automatic one leaves, so a measure the visitor picked stays. */
export function measuresWith(pack: DashboardPack, column: string): string[] {
  return [...withRoom(packMeasures(pack), automaticMeasures(pack)), column];
}

/** What the automatic pick measures, whatever the visitor chose. */
export function automaticMeasures(pack: DashboardPack): string[] {
  return (pack.measure_options ?? []).slice(0, MAX_MEASURES).map((option) => option.column);
}

/** The same from the profile, before any pack is here: calculated columns
 * first, then the fewest missing (`ordered_measures` in the backend). It only
 * decides which measure makes room for a new column. */
export function automaticOf(columns: ColumnProfile[], calculated: string[]): string[] {
  const own = (column: ColumnProfile) => (calculated.includes(column.name) ? 0 : 1);
  return columns
    .filter((column) => column.role === "measure")
    .sort((a, b) => own(a) - own(b) || a.missing - b.missing)
    .slice(0, MAX_MEASURES)
    .map((column) => column.name);
}

/** The measures with one place free: when full, the last automatic one leaves. */
export function withRoom(measures: string[], automatic: string[]): string[] {
  if (measures.length < MAX_MEASURES) return measures;
  const last = measures.findLastIndex((name) => automatic.includes(name));
  const leaves = last === -1 ? measures.length - 1 : last;
  return measures.filter((_, i) => i !== leaves);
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

/** Stored measures that cannot be used any more. */
export function staleMeasures(stored: string[] | null, pack: DashboardPack): string[] {
  if (!stored || !pack.measure_options) return [];
  const options = new Set(pack.measure_options.map((option) => option.column));
  const gone = stored.filter((column) => !options.has(column));
  return gone.length > 0 ? gone : stored.slice(MAX_MEASURES);
}

/** As `keysToFetch`, for the measures. */
function measuresToFetch(stored: string[] | null, pack: DashboardPack): string[] | null {
  if (!stored || stored.length === 0 || !pack.measure_options) return null;
  if (sameKeys(stored, packMeasures(pack)) || staleMeasures(stored, pack).length > 0) return null;
  return stored;
}

/** The parts of a stored choice that change the automatic pack and can still
 * be used; the other parts are automatic. */
export function choiceToFetch(stored: Choice, pack: DashboardPack): Choice {
  return { keys: keysToFetch(stored.keys, pack), measures: measuresToFetch(stored.measures, pack) };
}

export function isAutomatic(choice: Choice): boolean {
  return choice.keys === null && choice.measures === null;
}

/** One number column, or an older backend: nothing to choose from. */
export function canChooseMeasures(pack: DashboardPack): boolean {
  return (pack.measure_options ?? []).length > 1;
}

/** How many number columns the automatic pick measures, when it leaves some
 * out; null when there is nothing to say. */
export function measuresLeftOut(pack: DashboardPack): { used: number; total: number } | null {
  const used = pack.cube.measures.length;
  const total = pack.measure_options?.length ?? 0;
  return pack.measures_source !== "user" && total > used ? { used, total } : null;
}
