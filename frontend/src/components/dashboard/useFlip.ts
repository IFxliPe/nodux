"use client";

import { useLayoutEffect, useRef, type RefObject } from "react";

const FLIP_MS = 320;

/** FLIP for reordered blocks: after the order of `keys` changes, each
 * `[data-block]` child slides from its old place (transform only). Off
 * under reduced motion. */
export function useFlip(container: RefObject<HTMLElement | null>, keys: string[], reduced: boolean): void {
  const rects = useRef(new Map<string, DOMRect>());
  const order = useRef(keys.join("\n"));
  const joined = keys.join("\n");
  useLayoutEffect(() => {
    const root = container.current;
    if (!root) return;
    const elements = [...root.querySelectorAll<HTMLElement>(":scope > [data-block]")];
    const moved = order.current !== joined;
    order.current = joined;
    const next = new Map<string, DOMRect>();
    for (const el of elements) {
      const id = el.dataset.block ?? "";
      const rect = el.getBoundingClientRect();
      next.set(id, rect);
      const old = rects.current.get(id);
      if (!moved || reduced || !old) continue;
      const dx = old.left - rect.left;
      const dy = old.top - rect.top;
      if (dx === 0 && dy === 0) continue;
      el.style.transition = "none";
      el.style.transform = `translate(${dx}px, ${dy}px)`;
      requestAnimationFrame(() => {
        el.style.transition = `transform ${FLIP_MS}ms cubic-bezier(0.2, 0.8, 0.2, 1)`;
        el.style.transform = "";
      });
    }
    rects.current = next;
  });
}
