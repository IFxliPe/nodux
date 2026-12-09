import { describe, expect, it } from "vitest";

import { HEATMAP_MAX, barWidths, heatStyle, lineSegments } from "./geometry";

describe("barWidths", () => {
  it("scales to the largest count", () => {
    expect(barWidths([5, 10, 0])).toEqual([50, 100, 0]);
  });

  it("returns zeros when every count is zero", () => {
    expect(barWidths([0, 0])).toEqual([0, 0]);
    expect(barWidths([])).toEqual([]);
  });
});

describe("lineSegments", () => {
  it("breaks the line at null values", () => {
    expect(lineSegments([1, 2, null, 4, 5], 100, 50)).toHaveLength(2);
  });

  it("draws nothing when every value is null", () => {
    expect(lineSegments([null, null], 100, 50)).toEqual([]);
  });

  it("draws a lone point as a dot", () => {
    expect(lineSegments([3], 100, 50)[0]).toMatch(/h0/);
    expect(lineSegments([1, null, 3], 100, 50)).toHaveLength(2);
  });

  it("never produces NaN coordinates", () => {
    for (const d of lineSegments([0, 0, 0], 100, 50)) expect(d).not.toMatch(/NaN/);
  });
});

describe("heatStyle", () => {
  it("uses accent for positive and warn for negative diverging values", () => {
    expect(heatStyle(-0.5, true)).toEqual({ tone: "warn", opacity: 0.575 });
    expect(heatStyle(1, true)).toEqual({ tone: "accent", opacity: 1 });
  });

  it("uses accent for sequential values", () => {
    expect(heatStyle(0.2, false).tone).toBe("accent");
  });

  it("shows no colour for a missing value", () => {
    expect(heatStyle(null, true)).toEqual({ tone: "none", opacity: 0 });
  });

  it("caps the heatmap at 12 labels", () => {
    expect(HEATMAP_MAX).toBe(12);
  });
});
