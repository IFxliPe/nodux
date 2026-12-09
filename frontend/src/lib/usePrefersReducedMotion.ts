"use client";

import { useCallback, useSyncExternalStore } from "react";

const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";
/** Phones and tablets: no hover, finger as pointer. */
const TOUCH = "(hover: none) and (pointer: coarse)";

/** Live result of a CSS media query. The server assumes false. */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const media = window.matchMedia(query);
      media.addEventListener("change", onChange);
      return () => media.removeEventListener("change", onChange);
    },
    [query],
  );
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(query).matches,
    () => false,
  );
}

/** True when the visitor asked the system for less motion. The server assumes false. */
export function usePrefersReducedMotion(): boolean {
  return useMediaQuery(REDUCED_MOTION);
}

/** True on touch-first devices (phones, tablets). The server assumes false. */
export function useIsTouchDevice(): boolean {
  return useMediaQuery(TOUCH);
}
