/**
 * Per-file dashboard state in localStorage (key nodux-dashboard:<fingerprint>).
 * Only the layout and filters are stored, never rows. Every read/write is
 * guarded: private mode, quota errors and stale or foreign entries all fall
 * back to the automatic layout (null).
 */
import type { CubeDimension, DashboardPack } from "@/lib/api/dashboardTypes";
import type { TimeRange, Where } from "@/lib/pack/cube";

import type { BlockState, DashboardState, DrillStep } from "./state";

export const STORAGE_PREFIX = "nodux-dashboard:";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validCode(dim: CubeDimension, code: unknown): code is number {
  if (typeof code !== "number" || !Number.isInteger(code)) return false;
  if (code === -1 || (code >= 0 && code < dim.values.length)) return true;
  return dim.has_other && code === dim.values.length;
}

function readBlock(raw: unknown, candidates: Set<string>): BlockState | null {
  if (!isRecord(raw) || typeof raw.id !== "string" || !candidates.has(raw.id)) return null;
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

export function loadState(fingerprint: string, pack: DashboardPack): DashboardState | null {
  let raw: unknown;
  try {
    const text = localStorage.getItem(STORAGE_PREFIX + fingerprint);
    if (text === null) return null;
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(raw) || raw.version !== 1 || !Array.isArray(raw.blocks)) return null;
  const candidates = new Set(pack.candidates.map((c) => c.id));
  const seen = new Set<string>();
  const blocks: BlockState[] = [];
  for (const item of raw.blocks) {
    const block = readBlock(item, candidates);
    if (block && !seen.has(block.id)) {
      seen.add(block.id);
      blocks.push(block);
    }
  }
  if (blocks.length === 0) return null;
  const dims = new Map(pack.cube.dimensions.map((d) => [d.column, d]));
  return {
    version: 1,
    blocks,
    where: readWhere(raw.where, dims),
    time: readTime(raw.time, pack),
    drill: readDrill(raw.drill, blocks, dims),
  };
}

export function saveState(fingerprint: string, state: DashboardState): void {
  const { version, blocks, where, time, drill } = state;
  try {
    localStorage.setItem(STORAGE_PREFIX + fingerprint, JSON.stringify({ version, blocks, where, time, drill }));
  } catch {
    // private mode or quota: the dashboard still works, it just forgets
  }
}
