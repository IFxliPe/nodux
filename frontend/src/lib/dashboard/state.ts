/**
 * Dashboard state: block order, widths, views, hidden blocks, filters and
 * drill-down, with an undo history. Pure functions; React wiring lives in
 * useDashboardState.ts and persistence in storage.ts. Rows are never here.
 */
import type { AskQuery } from "@/lib/api/askTypes";
import type { DashboardPack } from "@/lib/api/dashboardTypes";
import type { FilterClause } from "@/lib/api/exploreTypes";
import type { Slice, TimeRange, Where } from "@/lib/pack/cube";
import { blockParts, type Agg } from "@/lib/pack/findings";

import { validCustom } from "./customBlocks";
import { chosenKeys, chosenMeasures } from "./keys";

export type Width = "half" | "full";
export type View = "chart" | "table";

export interface BlockState {
  id: string;
  width: Width;
  view: View;
  hidden: boolean;
  agg: Agg;
}

/** A drill step: keep `dimension = code`, then group the block by `by`. */
export interface DrillStep {
  dimension: string;
  code: number;
  by: string;
}

/** A note on a block (code null) or on one bar/period of it. */
export interface Note {
  id: string;
  blockId: string;
  column: string | null;
  code: number | null;
  text: string;
}

/** A pinned Ask answer that the cube cannot follow: the question and the
 * query are kept, never the result; it is asked again when shown. */
export interface Pin {
  id: string;
  question: string;
  query: AskQuery;
  /** The dashboard filters it was asked under ([] = all rows). */
  clauses: FilterClause[];
}

export const NOTE_MAX_CHARS = 280;
export const NOTES_MAX = 200;
export const PIN_PREFIX = "pin:";

export function isPinId(id: string): boolean {
  return id.startsWith(PIN_PREFIX);
}

export interface DashboardState {
  version: 3;
  blocks: BlockState[];
  where: Where;
  time: TimeRange;
  drill: { blockId: string; steps: DrillStep[] } | null;
  notes: Note[];
  /** Ids of blocks the person added (not in the automatic layout). */
  custom: string[];
  pins: Pin[];
  /** Key columns the person chose, in order; null = the automatic pick. */
  keys: string[] | null;
  /** Measures the person chose, in order; null = the automatic pick (M21). */
  measures: string[] | null;
}

export type Action =
  | { type: "move"; id: string; to: number }
  | { type: "setWidth"; id: string; width: Width }
  | { type: "setView"; id: string; view: View }
  | { type: "setAgg"; id: string; agg: Agg }
  | { type: "hide"; id: string }
  | { type: "show"; id: string }
  | { type: "toggleFilter"; column: string; code: number }
  | { type: "removeFilter"; column: string }
  | { type: "setTime"; range: TimeRange }
  | { type: "clearFilters" }
  | { type: "drill"; blockId: string; step: DrillStep }
  | { type: "drillTo"; depth: number }
  | { type: "addBlock"; id: string; agg?: Agg }
  | { type: "removeBlock"; id: string }
  | { type: "addPin"; pin: Pin }
  | { type: "addNote"; note: Note }
  | { type: "editNote"; id: string; text: string }
  | { type: "deleteNote"; id: string }
  | { type: "restore" };

export type HistoryAction = Action | { type: "undo" } | { type: "redo" };

export interface History {
  past: DashboardState[];
  present: DashboardState;
  future: DashboardState[];
}

export const HISTORY_LIMIT = 50;

export function newBlock(pack: DashboardPack, id: string, agg: Agg = "mean"): BlockState {
  const type = isPinId(id) ? "pin" : blockParts(pack, id).type;
  return { id, width: type === "trend" || type === "overview" ? "full" : "half", view: "chart", hidden: false, agg };
}

export function autoState(pack: DashboardPack): DashboardState {
  return {
    version: 3,
    blocks: pack.layout.map((id) => newBlock(pack, id)),
    where: {},
    time: null,
    drill: null,
    notes: [],
    custom: [],
    pins: [],
    keys: chosenKeys(pack),
    measures: chosenMeasures(pack),
  };
}

/** True when the layout and filters are the automatic ones (notes aside:
 * they are not layout, and "Restore automatic layout" keeps them). */
export function isAutoLayout(state: DashboardState, auto: DashboardState): boolean {
  return JSON.stringify({ ...state, notes: [] }) === JSON.stringify(auto);
}

function cleanText(text: string): string {
  return text.trim().slice(0, NOTE_MAX_CHARS);
}

function updateBlock(state: DashboardState, id: string, patch: Partial<BlockState>): DashboardState {
  const index = state.blocks.findIndex((b) => b.id === id);
  if (index === -1) return state;
  const block = state.blocks[index];
  const changed = (Object.keys(patch) as (keyof BlockState)[]).some((k) => block[k] !== patch[k]);
  if (!changed) return state;
  const blocks = [...state.blocks];
  blocks[index] = { ...block, ...patch };
  return { ...state, blocks };
}

function sameRange(a: TimeRange, b: TimeRange): boolean {
  return a === b || (a !== null && b !== null && a[0] === b[0] && a[1] === b[1]);
}

/** The next state, or the same object when the action changes nothing. */
function apply(state: DashboardState, action: Action, auto: DashboardState, pack: DashboardPack): DashboardState {
  switch (action.type) {
    case "move": {
      const from = state.blocks.findIndex((b) => b.id === action.id);
      const to = Math.max(0, Math.min(state.blocks.length - 1, action.to));
      if (from === -1 || from === to) return state;
      const blocks = [...state.blocks];
      const [block] = blocks.splice(from, 1);
      blocks.splice(to, 0, block);
      return { ...state, blocks };
    }
    case "setWidth":
      return updateBlock(state, action.id, { width: action.width });
    case "setView":
      return updateBlock(state, action.id, { view: action.view });
    case "setAgg":
      return updateBlock(state, action.id, { agg: action.agg });
    case "hide":
      return updateBlock(state, action.id, { hidden: true });
    case "show":
      return updateBlock(state, action.id, { hidden: false });
    case "toggleFilter": {
      const current = state.where[action.column] ?? [];
      const codes = current.includes(action.code)
        ? current.filter((c) => c !== action.code)
        : [...current, action.code].sort((a, b) => a - b);
      const where = { ...state.where };
      if (codes.length === 0) delete where[action.column];
      else where[action.column] = codes;
      return { ...state, where };
    }
    case "removeFilter": {
      if (!(action.column in state.where)) return state;
      const where = { ...state.where };
      delete where[action.column];
      return { ...state, where };
    }
    case "setTime":
      return sameRange(state.time, action.range) ? state : { ...state, time: action.range };
    case "clearFilters":
      if (Object.keys(state.where).length === 0 && state.time === null && state.drill === null) return state;
      return { ...state, where: {}, time: null, drill: null };
    case "drill": {
      const steps = state.drill?.blockId === action.blockId ? state.drill.steps : [];
      return { ...state, drill: { blockId: action.blockId, steps: [...steps, action.step] } };
    }
    case "drillTo": {
      if (state.drill === null || action.depth >= state.drill.steps.length) return state;
      if (action.depth <= 0) return { ...state, drill: null };
      return { ...state, drill: { ...state.drill, steps: state.drill.steps.slice(0, action.depth) } };
    }
    case "addBlock": {
      const at = state.blocks.findIndex((b) => b.id === action.id);
      if (at !== -1) {
        const block = state.blocks[at];
        if (at === 0 && !block.hidden && (action.agg === undefined || block.agg === action.agg)) return state;
        const blocks = state.blocks.filter((b) => b.id !== action.id);
        blocks.unshift({ ...block, hidden: false, agg: action.agg ?? block.agg });
        return { ...state, blocks };
      }
      const custom = pack.layout.includes(action.id) ? state.custom : [...state.custom, action.id];
      return { ...state, blocks: [newBlock(pack, action.id, action.agg), ...state.blocks], custom };
    }
    case "removeBlock": {
      const removable = state.custom.includes(action.id) || state.pins.some((p) => p.id === action.id);
      if (!removable) return state;
      return {
        ...state,
        blocks: state.blocks.filter((b) => b.id !== action.id),
        custom: state.custom.filter((id) => id !== action.id),
        pins: state.pins.filter((p) => p.id !== action.id),
        drill: state.drill?.blockId === action.id ? null : state.drill,
      };
    }
    case "addPin":
      if (state.pins.some((p) => p.id === action.pin.id)) return state;
      return {
        ...state,
        pins: [...state.pins, action.pin],
        blocks: [newBlock(pack, action.pin.id), ...state.blocks],
      };
    case "addNote": {
      const text = cleanText(action.note.text);
      if (text === "" || state.notes.length >= NOTES_MAX || state.notes.some((n) => n.id === action.note.id)) return state;
      return { ...state, notes: [...state.notes, { ...action.note, text }] };
    }
    case "editNote": {
      const text = cleanText(action.text);
      const note = state.notes.find((n) => n.id === action.id);
      if (!note || note.text === text) return state;
      if (text === "") return { ...state, notes: state.notes.filter((n) => n.id !== action.id) };
      return { ...state, notes: state.notes.map((n) => (n.id === action.id ? { ...n, text } : n)) };
    }
    case "deleteNote":
      if (!state.notes.some((n) => n.id === action.id)) return state;
      return { ...state, notes: state.notes.filter((n) => n.id !== action.id) };
    case "restore": {
      const next = { ...auto, notes: state.notes };
      return JSON.stringify(state) === JSON.stringify(next) ? state : next;
    }
  }
}

export function reduce(
  history: History,
  action: HistoryAction,
  auto: DashboardState,
  pack: DashboardPack,
): History {
  if (action.type === "undo") {
    if (history.past.length === 0) return history;
    const past = history.past.slice(0, -1);
    return { past, present: history.past[history.past.length - 1], future: [history.present, ...history.future] };
  }
  if (action.type === "redo") {
    if (history.future.length === 0) return history;
    const [present, ...future] = history.future;
    return { past: [...history.past, history.present].slice(-HISTORY_LIMIT), present, future };
  }
  const present = apply(history.present, action, auto, pack);
  if (present === history.present) return history;
  return { past: [...history.past, history.present].slice(-HISTORY_LIMIT), present, future: [] };
}

/**
 * The history after the key columns or measures changed: a new pack of the same table.
 * It starts empty (undo cannot rebuild a pack). The new layout is used;
 * added blocks and pins stay on top, block settings are kept, and filters
 * stay on the columns that are still keys. A value keeps its code in every
 * pack of the table: codes depend on the column alone. Notes all stay: one
 * without a place is listed as loose.
 */
export function rekey(history: History, from: DashboardPack, to: DashboardPack): History {
  const state = history.present;
  const auto = autoState(to);
  const layout = new Set(to.layout);
  const candidates = new Set(to.candidates.map((c) => c.id));
  const custom = state.custom.filter((id) => !layout.has(id) && (candidates.has(id) || validCustom(to, id)));
  // a block added over the old layout may be automatic in the new one, and
  // an old automatic block is not an added one: only `custom` and pins stay
  const extra = new Set([...custom, ...state.pins.map((pin) => pin.id)]);
  const old = new Map(state.blocks.map((block) => [block.id, block]));
  const columns = new Set(to.cube.dimensions.map((dim) => dim.column));
  const present: DashboardState = {
    ...auto,
    blocks: [
      ...state.blocks.filter((block) => extra.has(block.id)),
      ...auto.blocks.map((block) => old.get(block.id) ?? block),
    ],
    where: Object.fromEntries(Object.entries(state.where).filter(([column]) => columns.has(column))),
    time: from.facts.time_column === to.facts.time_column ? state.time : null,
    notes: state.notes,
    custom,
    pins: state.pins,
  };
  return { past: [], present, future: [] };
}

/** Where filters with drill steps on top: a step's code replaces the
 * column's where codes. */
export function sliceOf(state: DashboardState): Slice {
  const where: Where = { ...state.where };
  for (const step of state.drill?.steps ?? []) where[step.dimension] = [step.code];
  return { where, time: state.time };
}

export type ChangeKind =
  | "move"
  | "width"
  | "view"
  | "agg"
  | "hide"
  | "show"
  | "filter"
  | "time"
  | "drill"
  | "add"
  | "remove"
  | "pin"
  | "note"
  | "layout";

/** The one kind of change between two states, for "Undone: …"; "layout"
 * when several kinds changed at once (e.g. restore). */
export function describeChange(before: DashboardState, after: DashboardState): ChangeKind {
  const kinds = new Set<ChangeKind>();
  const ids = (s: DashboardState) => s.blocks.map((b) => b.id).join("\n");
  const beforeIds = new Set(before.blocks.map((b) => b.id));
  const afterIds = new Set(after.blocks.map((b) => b.id));
  const added = after.blocks.some((b) => !beforeIds.has(b.id));
  const removed = before.blocks.some((b) => !afterIds.has(b.id));
  if (JSON.stringify(before.pins) !== JSON.stringify(after.pins) && !removed) kinds.add("pin");
  else {
    if (added) kinds.add("add");
    if (removed) kinds.add("remove");
  }
  if (!added && !removed && ids(before) !== ids(after)) kinds.add("move");
  if (JSON.stringify(before.notes) !== JSON.stringify(after.notes)) kinds.add("note");
  const old = new Map(before.blocks.map((b) => [b.id, b]));
  for (const b of after.blocks) {
    const a = old.get(b.id);
    if (!a) continue;
    if (a.width !== b.width) kinds.add("width");
    if (a.view !== b.view) kinds.add("view");
    if (a.agg !== b.agg) kinds.add("agg");
    if (a.hidden !== b.hidden) kinds.add(b.hidden ? "hide" : "show");
  }
  if (JSON.stringify(before.where) !== JSON.stringify(after.where)) kinds.add("filter");
  if (!sameRange(before.time, after.time)) kinds.add("time");
  if (JSON.stringify(before.drill) !== JSON.stringify(after.drill)) kinds.add("drill");
  return kinds.size === 1 ? [...kinds][0] : "layout";
}
