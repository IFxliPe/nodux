import { describe, expect, it } from "vitest";

import type { GroupStat } from "@/lib/pack/findings";

import { divergingBars, linePath } from "./geometry";

function group(code: number, value: string | null): GroupStat {
  return { code, rows: 10, n: 10, value, share: "0.1000", rank: code + 1, gap: null, small: false };
}

describe("divergingBars", () => {
  const groups = [group(0, "5.00"), group(1, "3.00"), group(2, "1.00")];

  it("gives a zero-width bar for a group equal to the average", () => {
    const bars = divergingBars(groups, "3.00", 200);
    expect(bars[1]).toMatchObject({ code: 1, w: 0, side: "equal" });
  });

  it("ends below-average bars at the average line and starts above ones there", () => {
    const bars = divergingBars(groups, "3.00", 200);
    const avgX = bars[1].x;
    expect(bars[2].side).toBe("below");
    expect(bars[2].x + bars[2].w).toBeCloseTo(avgX);
    expect(bars[0].side).toBe("above");
    expect(bars[0].x).toBeCloseTo(avgX);
    expect(bars[0].w).toBeGreaterThan(0);
    // symmetric gaps give equal widths, inside the plot
    expect(bars[0].w).toBeCloseTo(bars[2].w);
    for (const b of bars) {
      expect(b.x).toBeGreaterThanOrEqual(0);
      expect(b.x + b.w).toBeLessThanOrEqual(200);
    }
  });

  it("skips groups without a value and survives a null average", () => {
    expect(divergingBars([group(0, null), group(1, "2.00")], "2.00", 100).map((b) => b.code)).toEqual([1]);
    expect(divergingBars(groups, null, 100)).toEqual([]);
  });
});

describe("linePath", () => {
  it("breaks at a null value into two subpaths", () => {
    const d = linePath([{ value: "1" }, { value: "2" }, { value: null }, { value: "3" }, { value: "4" }], 300, 100);
    expect(d.match(/M/g)).toHaveLength(2);
  });

  it("is empty without values", () => {
    expect(linePath([{ value: null }], 100, 50)).toBe("");
  });
});
