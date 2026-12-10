"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

import type { DashboardPack } from "@/lib/api/dashboardTypes";

import { autoState, type Action, type DashboardState, type History, type HistoryAction, reduce } from "./state";
import { loadState, saveState } from "./storage";

const SAVE_DELAY_MS = 300;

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

/** Dashboard state for one pack: loaded once per pack, saved 300 ms after
 * the last change, Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z bound on window. */
export function useDashboardState(pack: DashboardPack): {
  state: DashboardState;
  auto: DashboardState;
  dispatch: (action: Action | { type: "undo" } | { type: "redo" }) => void;
  canUndo: boolean;
  canRedo: boolean;
} {
  const [store, setStore] = useState<Store>(() => freshStore(pack));
  const current = store.pack === pack ? store : freshStore(pack);
  if (current !== store) setStore(current);

  const auto = useMemo(() => autoState(pack), [pack]);

  const dispatch = useCallback(
    (action: HistoryAction) => {
      setStore((s) => {
        const history = reduce(s.history, action, auto);
        return history === s.history ? s : { ...s, history };
      });
    },
    [auto],
  );

  const present = current.history.present;
  const changed = present !== current.initial;
  const fingerprint = pack.facts.fingerprint;
  useEffect(() => {
    if (!changed) return;
    const timer = window.setTimeout(() => saveState(fingerprint, present), SAVE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [changed, fingerprint, present]);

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
  };
}
