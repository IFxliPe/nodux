/**
 * Dashboard state: block order, widths, views, hidden blocks, filters and
 * drill-down, with an undo history. Pure functions; React wiring lives in
 * useDashboardState.ts and persistence in storage.ts. Rows are never here.
 */
import type { DashboardPack } from "@/lib/api/dashboardTypes";
import type { Slice, TimeRange, Where } from "@/lib/pack/cube";
import { blockParts, type Agg } from "@/lib/pack/findings";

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

export interface DashboardState {
  version: 1;
  blocks: BlockState[];
  where: Where;
  time: TimeRange;
  drill: { blockId: string; steps: DrillStep[] } | null;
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
  | { type: "restore" };

export type HistoryAction = Action | { type: "undo" } | { type: "redo" };

export interface History {
  past: DashboardState[];
  present: DashboardState;
  future: DashboardState[];
}

export const HISTORY_LIMIT = 50;

export function autoState(pack: DashboardPack): DashboardState {
  return {
    version: 1,
    blocks: pack.layout.map((id) => {
      const type = blockParts(pack, id).type;
      return { id, width: type === "trend" || type === "overview" ? "full" : "half", view: "chart", hidden: false, agg: "mean" };
    }),
    where: {},
    time: null,
    drill: null,
  };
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
function apply(state: DashboardState, action: Action, auto: DashboardState): DashboardState {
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
    case "restore":
      return JSON.stringify(state) === JSON.stringify(auto) ? state : auto;
  }
}

export function reduce(history: History, action: HistoryAction, auto: DashboardState): History {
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
  const present = apply(history.present, action, auto);
  if (present === history.present) return history;
  return { past: [...history.past, history.present].slice(-HISTORY_LIMIT), present, future: [] };
}

/** Where filters with drill steps on top: a step's code replaces the
 * column's where codes. */
export function sliceOf(state: DashboardState): Slice {
  const where: Where = { ...state.where };
  for (const step of state.drill?.steps ?? []) where[step.dimension] = [step.code];
  return { where, time: state.time };
}

export type ChangeKind = "move" | "width" | "view" | "agg" | "hide" | "show" | "filter" | "time" | "drill" | "layout";

/** The one kind of change between two states, for "Undone: …"; "layout"
 * when several kinds changed at once (e.g. restore). */
export function describeChange(before: DashboardState, after: DashboardState): ChangeKind {
  const kinds = new Set<ChangeKind>();
  const ids = (s: DashboardState) => s.blocks.map((b) => b.id).join("\n");
  if (ids(before) !== ids(after)) kinds.add("move");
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
