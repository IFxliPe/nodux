"use client";

import { useEffect, useRef, type KeyboardEvent, type RefObject } from "react";

/** Tab from the last control of a dialog goes to its first one, and back. */
export function keepTabInside(event: KeyboardEvent, root: HTMLElement | null): void {
  const stops = [...(root?.querySelectorAll<HTMLElement>("input:not(:disabled), button:not(:disabled)") ?? [])];
  if (stops.length === 0) return;
  const at = stops.indexOf(document.activeElement as HTMLElement);
  // only the two ends need help: Tab moves by itself between them
  if (event.shiftKey ? at > 0 : at !== -1 && at < stops.length - 1) return;
  event.preventDefault();
  stops[event.shiftKey ? stops.length - 1 : 0].focus();
}

/** While the calling dialog is mounted, everything outside its overlay is
 * `inert`: no focus, no clicks, not read by screen readers. When it closes,
 * the page wakes up first and then `returnFocus()` gets the focus (a focus
 * call on an element that is still inert does nothing). Elements that were
 * inert before stay so. */
export function useModal(overlay: RefObject<HTMLElement | null>, returnFocus: () => HTMLElement | null): void {
  const back = useRef(returnFocus);
  useEffect(() => {
    back.current = returnFocus;
  });
  useEffect(() => {
    const asleep: Element[] = [];
    for (let el: Element | null = overlay.current; el && el !== document.body; el = el.parentElement) {
      for (const sibling of el.parentElement?.children ?? []) {
        if (sibling === el || sibling.hasAttribute("inert")) continue;
        sibling.setAttribute("inert", "");
        asleep.push(sibling);
      }
    }
    return () => {
      for (const el of asleep) el.removeAttribute("inert");
      back.current()?.focus();
    };
  }, [overlay]);
}
