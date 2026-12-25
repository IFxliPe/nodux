"use client";

import { useEffect, useRef, type RefObject } from "react";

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
