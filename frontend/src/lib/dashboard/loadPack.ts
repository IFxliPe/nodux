/**
 * First pack of a file: automatic, or with the keys the visitor chose
 * before (this session, or stored with the layout). A choice that cannot be
 * used any more falls back to automatic and is reported once in `reset`.
 */
import { ApiError } from "@/lib/api/client";
import type { DashboardPack } from "@/lib/api/dashboardTypes";
import type { SharedView } from "@/lib/share/link";

import { keysToFetch, staleKeys } from "./keys";
import { autoState, rekey, type DashboardState } from "./state";
import { loadKeys, readState, resetKeys } from "./storage";

export type FetchPack = (keys: string[] | null) => Promise<DashboardPack>;

/** Keys chosen in this session, so opening the page again needs one request. */
const session = new WeakMap<File, { sheet: string | null; keys: string[] }>();

export function rememberKeys(file: File, sheet: string | null, keys: string[] | null): void {
  if (keys) session.set(file, { sheet, keys });
  else session.delete(file);
}

function isRefused(error: unknown): boolean {
  return error instanceof ApiError && error.code === "invalid_keys";
}

export async function loadPack(
  file: File,
  sheet: string | null,
  fetchPack: FetchPack,
): Promise<{ pack: DashboardPack; reset: string[] }> {
  const remembered = session.get(file);
  const recent = remembered && remembered.sheet === sheet ? remembered.keys : null;
  if (recent) {
    try {
      return { pack: await fetchPack(recent), reset: [] };
    } catch (error) {
      // the column types changed since: decide again from the automatic pack
      if (!isRefused(error)) throw error;
      rememberKeys(file, sheet, null);
    }
  }
  const pack = await fetchPack(null);
  const stored = recent ?? loadKeys(pack.facts.fingerprint);
  const wanted = keysToFetch(stored, pack);
  let reset = staleKeys(stored, pack);
  if (wanted) {
    try {
      const chosen = await fetchPack(wanted);
      rememberKeys(file, sheet, wanted);
      return { pack: chosen, reset: [] };
    } catch (error) {
      if (!isRefused(error)) throw error;
      reset = wanted;
    }
  }
  if (reset.length > 0) resetKeys(pack.facts.fingerprint, pack);
  return { pack, reset };
}

/** The pack of a shared view (M19): its keys, or automatic when the server
 * refuses them. Reads and writes nothing of this browser's own dashboards. */
export async function loadSharedPack(keys: string[] | null, fetchPack: FetchPack): Promise<DashboardPack> {
  try {
    return await fetchPack(keys);
  } catch (error) {
    if (keys === null || !isRefused(error)) throw error;
    return fetchPack(null);
  }
}

/** Were the keys of the link refused, so that `pack` is the automatic one? */
export function sharedKeysRefused(view: SharedView, pack: DashboardPack): boolean {
  return view.keys !== null && pack.keys_source !== "user";
}

/** What a link shows on its pack: the view, checked like a stored state. */
export function sharedState(view: SharedView, pack: DashboardPack): DashboardState {
  // value codes only mean something for the table they were made on
  const state = view.fingerprint === pack.facts.fingerprint ? readState(view.state, pack) : null;
  if (!state) return autoState(pack);
  if (!sharedKeysRefused(view, pack)) return state;
  // the blocks belong to other keys: automatic layout, with the edits that fit
  return rekey({ past: [], present: state, future: [] }, pack, pack).present;
}
