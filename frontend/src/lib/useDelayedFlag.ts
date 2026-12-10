"use client";

import { useEffect, useState } from "react";

/**
 * Start a timer that sets the flag after `ms` while `active`; the returned
 * cleanup cancels it and clears the flag. Kept apart from the hook so it can
 * be tested without a DOM.
 */
export function scheduleFlag(active: boolean, ms: number, set: (value: boolean) => void): () => void {
  if (!active) return () => {};
  const id = setTimeout(() => set(true), ms);
  return () => {
    clearTimeout(id);
    set(false);
  };
}

/** True once `active` has stayed true for `ms`; false again as soon as it stops. */
export function useDelayedFlag(active: boolean, ms: number): boolean {
  const [late, setLate] = useState(false);
  useEffect(() => scheduleFlag(active, ms, setLate), [active, ms]);
  return active && late;
}
