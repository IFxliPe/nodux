"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { DashboardPack } from "@/lib/api/dashboardTypes";

import {
  autoState,
  describeChange,
  type Action,
  type ChangeKind,
  type DashboardState,
  type History,
  type HistoryAction,
  reduce,
  rekey,
} from "./state";
import { loadState, saveState } from "./storage";

const SAVE_DELAY_MS = 300;

/** What the last undo or redo changed, for a polite live region. */
export interface Announcement {
  kind: ChangeKind;
  redo: boolean;
  /** Bumps on every undo/redo so the same words are read again. */
  n: number;
}

interface Store {
  pack: DashboardPack;
  initial: DashboardState;
  history: History;
}

function freshStore(pack: DashboardPack): Store {
  const initial = loadState(pack.facts.fingerprint, pack) ?? autoState(pack);
  return { pack, initial, history: { past: [], present: initial, future: [] } };
}

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
}

/** The same table with other key columns (M18): the edits move on to the new
 * pack, and are saved because `initial` is not the new state. */
function rekeyedStore(store: Store, pack: DashboardPack): Store {
  return { pack, initial: store.initial, history: rekey(store.history, store.pack, pack) };
}

/** Dashboard state for one pack: loaded once per table, saved 300 ms after
 * the last change (at once when the page is left), Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z bound on window. */
export function useDashboardState(pack: DashboardPack): {
  state: DashboardState;
  auto: DashboardState;
  dispatch: (action: Action | { type: "undo" } | { type: "redo" }) => void;
  canUndo: boolean;
  canRedo: boolean;
  announcement: Announcement | null;
} {
  const [store, setStore] = useState<Store>(() => freshStore(pack));
  const current =
    store.pack === pack
      ? store
      : store.pack.facts.fingerprint === pack.facts.fingerprint
        ? rekeyedStore(store, pack)
        : freshStore(pack);
  if (current !== store) setStore(current);

  const auto = useMemo(() => autoState(pack), [pack]);
  const [announcement, setAnnouncement] = useState<Announcement | null>(null);
  const latest = useRef(current.history);
  useEffect(() => {
    latest.current = current.history;
  });

  const dispatch = useCallback(
    (action: HistoryAction) => {
      const h = latest.current;
      if (action.type === "undo" && h.past.length > 0) {
        const kind = describeChange(h.past[h.past.length - 1], h.present);
        setAnnouncement((a) => ({ kind, redo: false, n: (a?.n ?? 0) + 1 }));
      } else if (action.type === "redo" && h.future.length > 0) {
        const kind = describeChange(h.present, h.future[0]);
        setAnnouncement((a) => ({ kind, redo: true, n: (a?.n ?? 0) + 1 }));
      }
      setStore((s) => {
        const history = reduce(s.history, action, auto, s.pack);
        return history === s.history ? s : { ...s, history };
      });
    },
    [auto],
  );

  const present = current.history.present;
  const initial = current.initial;
  const fingerprint = pack.facts.fingerprint;
  const unsaved = useRef<{ fingerprint: string; state: DashboardState } | null>(null);
  /** The state storage holds, once this page has written one. */
  const saved = useRef<DashboardState | null>(null);
  const flush = useCallback(() => {
    if (!unsaved.current) return;
    saveState(unsaved.current.fingerprint, unsaved.current.state);
    saved.current = unsaved.current.state;
    unsaved.current = null;
  }, []);
  useEffect(() => {
    // undo can come back to what is stored: then nothing is left to save
    unsaved.current = present === (saved.current ?? initial) ? null : { fingerprint, state: present };
    if (!unsaved.current) return;
    const timer = window.setTimeout(flush, SAVE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [initial, fingerprint, present, flush]);
  useEffect(() => {
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, [flush]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || isTyping(event.target)) return;
      const key = event.key.toLowerCase();
      if (key === "z") {
        event.preventDefault();
        dispatch({ type: event.shiftKey ? "redo" : "undo" });
      } else if (key === "y") {
        event.preventDefault();
        dispatch({ type: "redo" });
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dispatch]);

  return {
    state: present,
    auto,
    dispatch,
    canUndo: current.history.past.length > 0,
    canRedo: current.history.future.length > 0,
    announcement,
  };
}
