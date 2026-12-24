/**
 * First pack of a file: automatic, or with the keys the visitor chose
 * before (this session, or stored with the layout). A choice that cannot be
 * used any more falls back to automatic and is reported once in `reset`.
 */
import { ApiError } from "@/lib/api/client";
import type { DashboardPack } from "@/lib/api/dashboardTypes";

import { keysToFetch, staleKeys } from "./keys";
import { loadKeys, resetKeys } from "./storage";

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
