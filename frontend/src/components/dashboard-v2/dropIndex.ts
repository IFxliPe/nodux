/**
 * Where a dragged block lands, from the pointer and the blocks' rects in
 * reading order (rows top to bottom, left to right inside a row).
 */
export interface Box {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

function before(rect: Box, y: number, x: number): boolean {
  if (y >= rect.top && y <= rect.bottom) return (rect.left + rect.right) / 2 < x;
  return (rect.top + rect.bottom) / 2 < y;
}

/** Target index of the block dragged from `from`: how many other blocks
 * come before the pointer. Equal to `from` when it stays in its slot. */
export function dropIndex(pointerY: number, pointerX: number, rects: Box[], from: number): number {
  let index = 0;
  rects.forEach((rect, i) => {
    if (i !== from && before(rect, pointerY, pointerX)) index += 1;
  });
  return index;
}

/** A slot among the visible blocks (the moved one left out) -> the `to`
 * of the reducer's move action over all blocks, hidden ones included.
 * -1 for an unknown id. */
export function visibleToFull(blocks: { id: string; hidden: boolean }[], id: string, slot: number): number {
  if (!blocks.some((b) => b.id === id)) return -1;
  const rest = blocks.filter((b) => b.id !== id);
  const visible = rest.filter((b) => !b.hidden);
  if (visible.length === 0) return 0;
  if (slot >= visible.length) return rest.indexOf(visible[visible.length - 1]) + 1;
  return rest.indexOf(visible[Math.max(0, slot)]);
}
