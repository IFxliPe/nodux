/**
 * Per-file dashboard state in localStorage (key nodux-dashboard:<fingerprint>).
 * Only the layout and filters are stored, never rows. Every read/write is
 * guarded: private mode, quota errors and stale or foreign entries all fall
 * back to the automatic layout (null).
 */
import { AGGS, TIME_GRAINS, type AskQuery, type Share } from "@/lib/api/askTypes";
import type { CubeDimension, DashboardPack } from "@/lib/api/dashboardTypes";
import type { FilterClause } from "@/lib/api/exploreTypes";
import type { TimeRange, Where } from "@/lib/pack/cube";
import { parseCandidate } from "@/lib/pack/findings";

import { validCustom } from "./customBlocks";
import { chosenKeys, chosenMeasures, MAX_MEASURES, withRoom, type Choice } from "./keys";
import {
  autoState,
  isPinId,
  NOTE_MAX_CHARS,
  NOTES_MAX,
  rekey,
  type BlockState,
  type DashboardState,
  type DrillStep,
  type Note,
  type Pin,
} from "./state";

export const STORAGE_PREFIX = "nodux-dashboard:";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validCode(dim: CubeDimension, code: unknown): code is number {
  if (typeof code !== "number" || !Number.isInteger(code)) return false;
  if (code === -1 || (code >= 0 && code < dim.values.length)) return true;
  return dim.has_other && code === dim.values.length;
}

function readBlock(raw: unknown, known: (id: string) => boolean): BlockState | null {
  if (!isRecord(raw) || typeof raw.id !== "string" || !known(raw.id)) return null;
  return {
    id: raw.id,
    width: raw.width === "full" ? "full" : "half",
    view: raw.view === "table" ? "table" : "chart",
    hidden: raw.hidden === true,
    agg: raw.agg === "sum" ? "sum" : "mean",
  };
}

function readWhere(raw: unknown, dims: Map<string, CubeDimension>): Where {
  const where: Where = {};
  if (!isRecord(raw)) return where;
  for (const [column, codes] of Object.entries(raw)) {
    const dim = dims.get(column);
    if (!dim || !Array.isArray(codes)) continue;
    const valid = [...new Set(codes.filter((c) => validCode(dim, c)))].sort((a, b) => a - b);
    if (valid.length > 0) where[column] = valid;
  }
  return where;
}

function readTime(raw: unknown, pack: DashboardPack): TimeRange {
  const first = pack.cube.dimensions[0];
  if (!first || first.kind !== "time" || !Array.isArray(raw) || raw.length !== 2) return null;
  const [a, b] = raw;
  const inside = (x: unknown) => typeof x === "number" && Number.isInteger(x) && x >= 0 && x < first.values.length;
  return inside(a) && inside(b) && a <= b ? [a, b] : null;
}

function readDrill(raw: unknown, blocks: BlockState[], dims: Map<string, CubeDimension>): DashboardState["drill"] {
  if (!isRecord(raw) || typeof raw.blockId !== "string" || !Array.isArray(raw.steps)) return null;
  if (!blocks.some((b) => b.id === raw.blockId) || raw.steps.length === 0) return null;
  const steps: DrillStep[] = [];
  for (const step of raw.steps) {
    if (!isRecord(step) || typeof step.dimension !== "string" || typeof step.by !== "string") return null;
    if (!dims.has(step.by) || step.by === step.dimension) return null;
    const dim = dims.get(step.dimension);
    if (!dim || !validCode(dim, step.code)) return null;
    steps.push({ dimension: step.dimension, code: step.code, by: step.by });
  }
  return { blockId: raw.blockId, steps };
}

const PINS_MAX = 50;

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((x) => typeof x === "string");
}

/** Filter clauses as the API sends them (shape only; the backend validates). */
function isClause(value: unknown): value is FilterClause {
  if (!isRecord(value) || typeof value.column !== "string" || typeof value.op !== "string") return false;
  const scalar = (x: unknown) => typeof x === "string" || typeof x === "number";
  return scalar(value.value) || (Array.isArray(value.value) && value.value.every(scalar));
}

/** The share of a query: undefined when there is none, null when it cannot be read. */
function readShare(raw: unknown): Share | undefined | null {
  if (raw === undefined || raw === null) return undefined;
  if (!isRecord(raw) || !Array.isArray(raw.part) || !raw.part.every(isClause)) return null;
  return { part: raw.part };
}

function readQuery(raw: unknown): AskQuery | null {
  if (!isRecord(raw) || !isRecord(raw.measure)) return null;
  const { agg, column } = raw.measure;
  if (typeof agg !== "string" || !(AGGS as readonly string[]).includes(agg)) return null;
  if (column !== null && typeof column !== "string") return null;
  if (!isStringArray(raw.group_by) || !Array.isArray(raw.filters) || !raw.filters.every(isClause)) return null;
  const grain = raw.time_grain;
  if (grain !== null && !(TIME_GRAINS as readonly unknown[]).includes(grain)) return null;
  if (raw.sort !== null && raw.sort !== "asc" && raw.sort !== "desc") return null;
  if (raw.limit !== null && !(typeof raw.limit === "number" && Number.isInteger(raw.limit) && raw.limit > 0)) return null;
  // without its share the pin would show a count under a question about a percentage
  const share = readShare(raw.share);
  if (share === null) return null;
  return {
    measure: { agg: agg as AskQuery["measure"]["agg"], column },
    group_by: raw.group_by,
    time_grain: grain as AskQuery["time_grain"],
    filters: raw.filters as FilterClause[],
    sort: raw.sort,
    limit: raw.limit as number | null,
    ...(share ? { share } : {}),
  };
}

function readPins(raw: unknown): Pin[] {
  if (!Array.isArray(raw)) return [];
  const pins: Pin[] = [];
  for (const item of raw.slice(0, PINS_MAX)) {
    if (!isRecord(item) || typeof item.id !== "string" || !isPinId(item.id)) continue;
    if (typeof item.question !== "string" || !Array.isArray(item.clauses) || !item.clauses.every(isClause)) continue;
    const query = readQuery(item.query);
    if (query && !pins.some((p) => p.id === item.id))
      pins.push({ id: item.id, question: item.question.slice(0, 300), query, clauses: item.clauses as FilterClause[] });
  }
  return pins;
}

/** Notes keep their anchor even when it no longer exists: the page lists
 * those as loose notes instead of dropping them. */
function readNotes(raw: unknown): Note[] {
  if (!Array.isArray(raw)) return [];
  const notes: Note[] = [];
  for (const item of raw) {
    if (notes.length >= NOTES_MAX) break;
    if (!isRecord(item) || typeof item.id !== "string" || typeof item.blockId !== "string") continue;
    if (typeof item.text !== "string" || item.text.trim() === "") continue;
    const column = typeof item.column === "string" ? item.column : null;
    const code = typeof item.code === "number" && Number.isInteger(item.code) && column !== null ? item.code : null;
    if (notes.some((n) => n.id === item.id)) continue;
    notes.push({ id: item.id, blockId: item.blockId, column, code, text: item.text.slice(0, NOTE_MAX_CHARS) });
  }
  return notes;
}

/** What is written, to localStorage and into a shared link. */
export type StoredState = Pick<
  DashboardState,
  "version" | "blocks" | "where" | "time" | "drill" | "notes" | "custom" | "pins" | "keys" | "measures"
>;

export function toStored(state: DashboardState): StoredState {
  const { version, blocks, where, time, drill, notes, custom, pins, keys, measures } = state;
  return { version, blocks, where, time, drill, notes, custom, pins, keys, measures };
}

/** An entry of a known version. v1 (M14b) has no notes, custom blocks or
 * pins, v2 (M14c) no keys and v3 before M21 no measures: those read as empty. */
function isEntry(raw: unknown): raw is Record<string, unknown> {
  return isRecord(raw) && [1, 2, 3].includes(raw.version as number);
}

function readEntry(fingerprint: string): Record<string, unknown> | null {
  try {
    const text = localStorage.getItem(STORAGE_PREFIX + fingerprint);
    const raw: unknown = text === null ? null : JSON.parse(text);
    return isEntry(raw) ? raw : null;
  } catch {
    return null;
  }
}

/** Does this browser have a saved dashboard for the file? */
export function hasStored(fingerprint: string): boolean {
  return readEntry(fingerprint) !== null;
}

/** Keys or measures as written in a state; anything else reads as automatic. */
export function storedNames(raw: unknown): string[] | null {
  return isStringArray(raw) && raw.length > 0 ? raw : null;
}

/** The columns chosen for this file, readable before their pack is here. */
export function loadChoice(fingerprint: string): Choice {
  const raw = readEntry(fingerprint);
  return { keys: storedNames(raw?.keys), measures: storedNames(raw?.measures) };
}

/** The stored dashboard on this pack. When a new layout was asked for, it is
 * the automatic one with the edits that still fit. */
export function loadState(fingerprint: string, pack: DashboardPack): DashboardState | null {
  const raw = readEntry(fingerprint);
  if (raw?.relayout !== true) return readState(raw, pack);
  // none of the old blocks may be left: the filters and notes still count
  const state = readState(raw, pack) ?? readState({ ...raw, blocks: autoState(pack).blocks }, pack);
  return state && rekey({ past: [], present: state, future: [] }, pack, pack).present;
}

/** A written state checked against a pack: unknown blocks, columns, codes
 * and broken parts are dropped. Null when it is not a dashboard state or no
 * block is left. The input can come from a link, so nothing is trusted. */
export function readState(raw: unknown, pack: DashboardPack): DashboardState | null {
  if (!isEntry(raw) || !Array.isArray(raw.blocks)) return null;
  const candidates = new Set(pack.candidates.map((c) => c.id));
  const pins = readPins(raw.pins);
  const pinIds = new Set(pins.map((p) => p.id));
  const layout = new Set(pack.layout);
  const custom = isStringArray(raw.custom)
    ? raw.custom.filter((id) => !layout.has(id) && (candidates.has(id) || validCustom(pack, id)))
    : [];
  const customIds = new Set(custom);
  const known = (id: string) => candidates.has(id) || customIds.has(id) || pinIds.has(id);
  const seen = new Set<string>();
  const blocks: BlockState[] = [];
  for (const item of raw.blocks) {
    const block = readBlock(item, known);
    if (block && !seen.has(block.id)) {
      seen.add(block.id);
      blocks.push(block);
    }
  }
  if (blocks.length === 0) return null;
  const dims = new Map(pack.cube.dimensions.map((d) => [d.column, d]));
  return {
    version: 3,
    blocks,
    where: readWhere(raw.where, dims),
    time: readTime(raw.time, pack),
    drill: readDrill(raw.drill, blocks, dims),
    notes: readNotes(raw.notes),
    custom: custom.filter((id) => seen.has(id)),
    pins: pins.filter((p) => seen.has(p.id)),
    keys: chosenKeys(pack),
    measures: chosenMeasures(pack),
  };
}

/** Forget chosen columns that cannot be used any more: the entry becomes one
 * of `pack`, the one shown instead, with its layout and the edits that still fit. */
export function resetChoice(fingerprint: string, pack: DashboardPack): void {
  const state = loadState(fingerprint, pack);
  if (state) {
    saveState(fingerprint, rekey({ past: [], present: state, future: [] }, pack, pack).present);
    return;
  }
  // no block fits this pack: its own layout is used, the rest stays
  const raw = readEntry(fingerprint);
  if (!raw) return;
  writeEntry(fingerprint, { ...raw, keys: chosenKeys(pack), measures: chosenMeasures(pack) });
}

export function saveState(fingerprint: string, state: DashboardState): void {
  try {
    localStorage.setItem(STORAGE_PREFIX + fingerprint, JSON.stringify(toStored(state)));
  } catch {
    // private mode or quota: the dashboard still works, it just forgets
  }
}

function writeEntry(fingerprint: string, raw: Record<string, unknown>): void {
  try {
    localStorage.setItem(STORAGE_PREFIX + fingerprint, JSON.stringify(raw));
  } catch {
    // private mode or quota
  }
}

/**
 * The columns of the table changed (M20): the next load uses the automatic
 * layout, or the stored one would hide the new blocks. The mark goes away
 * with the next save.
 */
export function askNewLayout(fingerprint: string): void {
  const raw = readEntry(fingerprint);
  if (raw) writeEntry(fingerprint, { ...raw, relayout: true });
}

/** Measures with a new column first. When full, the last of the `automatic`
 * ones leaves, so a measure the visitor picked stays. */
export function withMeasure(measures: string[], column: string, automatic: string[]): string[] {
  const others = measures.filter((name) => name !== column);
  return [column, ...withRoom(others, automatic)].slice(0, MAX_MEASURES);
}

/** A calculated number column was added (M21): it takes part in the stored
 * choice of measures. An automatic pick puts it first by itself. */
export function admitStoredMeasure(fingerprint: string, column: string, automatic: string[]): void {
  const raw = readEntry(fingerprint);
  const measures = storedNames(raw?.measures);
  if (raw && measures) writeEntry(fingerprint, { ...raw, measures: withMeasure(measures, column, automatic) });
}

/**
 * A calculated column was removed: take out what points at it. A later
 * column with the same name has other values, and a code would name the
 * wrong one.
 */
export function forgetColumn(fingerprint: string, column: string): void {
  const raw = readEntry(fingerprint);
  if (!raw) return;
  const names = (item: unknown): boolean => isRecord(item) && item.column === column;
  const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
  const inPin = (pin: unknown): boolean => {
    if (!isRecord(pin)) return false;
    const query = isRecord(pin.query) ? pin.query : {};
    return (
      names(query.measure) ||
      list(query.group_by).includes(column) ||
      list(query.filters).some(names) ||
      (isRecord(query.share) && list(query.share.part).some(names)) ||
      list(pin.clauses).some(names)
    );
  };
  const inDrill = (drill: unknown): boolean => {
    if (!isRecord(drill)) return false;
    const { measure, dimension, second } = parseCandidate(String(drill.blockId));
    return (
      [measure, dimension, second].includes(column) ||
      list(drill.steps).some((step) => isRecord(step) && (step.dimension === column || step.by === column))
    );
  };
  const where = isRecord(raw.where) ? Object.entries(raw.where).filter(([name]) => name !== column) : [];
  const without = (value: unknown): string[] | null => storedNames(storedNames(value)?.filter((name) => name !== column));
  writeEntry(fingerprint, {
    ...raw,
    where: Object.fromEntries(where),
    notes: list(raw.notes).filter((note) => !names(note)),
    pins: list(raw.pins).filter((pin) => !inPin(pin)),
    drill: inDrill(raw.drill) ? null : raw.drill,
    keys: without(raw.keys),
    measures: without(raw.measures),
  });
}
