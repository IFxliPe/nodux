import { describe, expect, it } from "vitest";

import { dropIndex, visibleToFull } from "./dropIndex";

type R = { top: number; bottom: number; left: number; right: number };
const rect = (top: number, left = 0, w = 500, h = 100): R => ({ top, bottom: top + h, left, right: left + w });
// one column: four blocks 100 tall with 20 gaps
const column = [rect(0), rect(120), rect(240), rect(360)];

describe("dropIndex", () => {
  it("pointer above the first rect gives 0", () => {
    expect(dropIndex(-10, 50, column, 2)).toBe(0);
  });

  it("between rects 2 and 3 gives 2", () => {
    expect(dropIndex(230, 50, column, 3)).toBe(2);
  });

  it("the same slot gives `from`", () => {
    expect(dropIndex(410, 50, column, 3)).toBe(3);
    expect(dropIndex(50, 50, column, 0)).toBe(0);
  });

  it("moving the first block down lands after the rect it passes", () => {
    expect(dropIndex(230, 50, column, 0)).toBe(1);
    expect(dropIndex(999, 50, column, 0)).toBe(3);
  });

  it("two columns: the x position decides inside a row", () => {
    const grid = [rect(0, 0), rect(0, 520), rect(120, 0), rect(120, 520)];
    expect(dropIndex(50, 600, grid, 3)).toBe(1);
    expect(dropIndex(50, 100, grid, 3)).toBe(0);
    expect(dropIndex(170, 300, grid, 0)).toBe(2);
    expect(dropIndex(170, 100, grid, 0)).toBe(1);
  });
});

describe("visibleToFull", () => {
  const blocks = ["a", "h1", "b", "c", "h2", "d"].map((id) => ({ id, hidden: id.startsWith("h") }));

  it("places the block before the visible block now at that slot", () => {
    // visible without "d": a b c; slot 1 = before b
    expect(visibleToFull(blocks, "d", 1)).toBe(2);
    expect(visibleToFull(blocks, "d", 0)).toBe(0);
  });

  it("slot past the end goes after the last visible block", () => {
    expect(visibleToFull(blocks, "a", 3)).toBe(5);
  });

  it("returns the current index when the block is unknown", () => {
    expect(visibleToFull(blocks, "zz", 1)).toBe(-1);
  });
});
