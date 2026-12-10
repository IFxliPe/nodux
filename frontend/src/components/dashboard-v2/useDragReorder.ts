"use client";

import { useState, type PointerEvent as ReactPointerEvent, type RefObject } from "react";

import { useMediaQuery } from "@/lib/usePrefersReducedMotion";

import { dropIndex } from "./dropIndex";

export interface DragState {
  id: string;
  from: number;
  slot: number;
}

/** Drag to reorder by a handle, only with a fine pointer that can hover
 * (touch uses the block menu). Dispatches once, on pointerup. */
export function useDragReorder(
  container: RefObject<HTMLElement | null>,
  ids: string[],
  onDrop: (id: string, slot: number) => void,
): {
  enabled: boolean;
  drag: DragState | null;
  handle(id: string): {
    onPointerDown(e: ReactPointerEvent<HTMLElement>): void;
    onPointerMove(e: ReactPointerEvent<HTMLElement>): void;
    onPointerUp(e: ReactPointerEvent<HTMLElement>): void;
    onPointerCancel(): void;
  };
} {
  const enabled = useMediaQuery("(hover: hover) and (pointer: fine)");
  const [drag, setDrag] = useState<DragState | null>(null);
  const slotAt = (e: ReactPointerEvent<HTMLElement>, from: number) => {
    const blocks = [...(container.current?.querySelectorAll<HTMLElement>(":scope > [data-block]") ?? [])];
    return dropIndex(
      e.clientY,
      e.clientX,
      blocks.map((b) => b.getBoundingClientRect()),
      from,
    );
  };
  return {
    enabled,
    drag,
    handle: (id) => ({
      onPointerDown: (e) => {
        if (e.button !== 0) return;
        const from = ids.indexOf(id);
        if (from === -1) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        setDrag({ id, from, slot: from });
      },
      onPointerMove: (e) => {
        if (!drag || drag.id !== id) return;
        const slot = slotAt(e, drag.from);
        if (slot !== drag.slot) setDrag({ ...drag, slot });
      },
      onPointerUp: (e) => {
        if (!drag || drag.id !== id) return;
        const slot = slotAt(e, drag.from);
        setDrag(null);
        if (slot !== drag.from) onDrop(id, slot);
      },
      onPointerCancel: () => setDrag(null),
    }),
  };
}
