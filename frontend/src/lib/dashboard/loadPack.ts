/**
 * First pack of a file: automatic, or with the columns the visitor chose
 * before (this session, or stored with the layout). A part of the choice that
 * cannot be used any more falls back to automatic and is reported once in `reset`.
 */
import { ApiError } from "@/lib/api/client";
import type { DashboardPack } from "@/lib/api/dashboardTypes";
import type { SharedView } from "@/lib/share/link";

import { AUTOMATIC, automaticMeasures, choiceToFetch, isAutomatic, staleKeys, staleMeasures, type Choice } from "./keys";
import { autoState, rekey, type DashboardState } from "./state";
import { admitStoredMeasure, loadChoice, readState, resetChoice, withMeasure } from "./storage";

export type FetchPack = (choice: Choice) => Promise<DashboardPack>;

/** The choice of this session, for a browser that stores nothing. */
const session = new WeakMap<File, { sheet: string | null; choice: Choice }>();

/** What the last pack of a file would measure by itself (`admitMeasure`). */
const automaticOf = new WeakMap<File, string[]>();

export function rememberChoice(file: File, sheet: string | null, choice: Choice | null): void {
  if (choice && !isAutomatic(choice)) session.set(file, { sheet, choice });
  else session.delete(file);
}

/** A calculated number column was added: when the measures are the visitor's
 * choice, it goes first in it, and an automatic one makes room. */
export function admitMeasure(file: File, fingerprint: string, column: string): void {
  const automatic = automaticOf.get(file) ?? [];
  const entry = session.get(file);
  const measures = entry?.choice.measures;
  if (entry && measures) {
    session.set(file, { ...entry, choice: { ...entry.choice, measures: withMeasure(measures, column, automatic) } });
  }
  admitStoredMeasure(fingerprint, column, automatic);
}

function isRefused(error: unknown): boolean {
  return error instanceof ApiError && (error.code === "invalid_keys" || error.code === "invalid_measures");
}

function namesOf(choice: Choice): string[] {
  return [...(choice.keys ?? []), ...(choice.measures ?? [])];
}

type Loaded = { pack: DashboardPack; reset: string[] };

/** With the `fingerprint` of the profile, a stored choice goes with the first
 * request. A backend older than v0.15.0 has none: automatic first, then the choice. */
export async function loadPack(
  file: File,
  sheet: string | null,
  fingerprint: string | null,
  fetchPack: FetchPack,
): Promise<Loaded> {
  const loaded = await firstPack(file, sheet, fingerprint, fetchPack);
  automaticOf.set(file, automaticMeasures(loaded.pack));
  return loaded;
}

async function firstPack(
  file: File,
  sheet: string | null,
  fingerprint: string | null,
  fetchPack: FetchPack,
): Promise<Loaded> {
  const remembered = session.get(file);
  const recent = remembered && remembered.sheet === sheet ? remembered.choice : null;
  const known = recent ?? (fingerprint ? loadChoice(fingerprint) : null);
  const direct = known !== null && !isAutomatic(known);
  if (direct) {
    try {
      const pack = await fetchPack(known);
      rememberChoice(file, sheet, known);
      return { pack, reset: [] };
    } catch (error) {
      // the column types changed since: decide again from the automatic pack
      if (!isRefused(error)) throw error;
      rememberChoice(file, sheet, null);
    }
  }
  const auto = await fetchPack(AUTOMATIC);
  const stored = known ?? loadChoice(auto.facts.fingerprint);
  const wanted = choiceToFetch(stored, auto);
  let reset = [...staleKeys(stored.keys, auto), ...staleMeasures(stored.measures, auto)];
  let pack = auto;
  if (direct && reset.length === 0) {
    // refused although every name is an option: asking again would not help
    reset = namesOf(stored);
  } else if (!isAutomatic(wanted)) {
    try {
      pack = await fetchPack(wanted);
      rememberChoice(file, sheet, wanted);
    } catch (error) {
      if (!isRefused(error)) throw error;
      reset = [...namesOf(wanted), ...reset];
    }
  }
  if (reset.length > 0) resetChoice(auto.facts.fingerprint, pack);
  return { pack, reset };
}

/** The pack of a shared view (M19): its columns, or automatic when the server
 * refuses them. Reads and writes nothing of this browser's own dashboards. */
export async function loadSharedPack(choice: Choice, fetchPack: FetchPack): Promise<DashboardPack> {
  try {
    return await fetchPack(choice);
  } catch (error) {
    if (isAutomatic(choice) || !isRefused(error)) throw error;
    return fetchPack(AUTOMATIC);
  }
}

/** The columns of the link that `pack` was not made with, because the server refused them. */
export function sharedRefused(view: SharedView, pack: DashboardPack): string[] {
  return [
    ...(pack.keys_source === "user" ? [] : (view.keys ?? [])),
    ...(pack.measures_source === "user" ? [] : (view.measures ?? [])),
  ];
}

/** What a link shows on its pack: the view, checked like a stored state. */
export function sharedState(view: SharedView, pack: DashboardPack): DashboardState {
  // value codes only mean something for the table they were made on
  const state = view.fingerprint === pack.facts.fingerprint ? readState(view.state, pack) : null;
  if (!state) return autoState(pack);
  if (sharedRefused(view, pack).length === 0) return state;
  // the blocks belong to other columns: automatic layout, with the edits that fit
  return rekey({ past: [], present: state, future: [] }, pack, pack).present;
}
