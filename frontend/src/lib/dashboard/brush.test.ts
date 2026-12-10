import { describe, expect, it } from "vitest";

import { brushKey, brushRange, fullToNull } from "./brush";

const xs = [0, 100, 200, 300, 400, 500];

describe("brushRange", () => {
  it("orders codes when dragged right to left", () => {
    expect(brushRange(420, 90, xs)).toEqual([1, 4]);
  });

  it("snaps to the nearest period and clamps outside the track", () => {
    expect(brushRange(-50, 140, xs)).toEqual([0, 1]);
    expect(brushRange(260, 900, xs)).toEqual([3, 5]);
  });

  it("gives null without periods", () => {
    expect(brushRange(0, 10, [])).toBeNull();
  });
});

describe("brushKey", () => {
  it("Shift+ArrowRight at the last period stays", () => {
    expect(brushKey([2, 5], "ArrowRight", true, 6)).toEqual([2, 5]);
  });

  it("plain ArrowLeft at 0 stays", () => {
    expect(brushKey([0, 2], "ArrowLeft", false, 6)).toEqual([0, 2]);
  });

  it("plain arrows move the whole range by one period", () => {
    expect(brushKey([1, 3], "ArrowRight", false, 6)).toEqual([2, 4]);
    expect(brushKey([1, 3], "ArrowLeft", false, 6)).toEqual([0, 2]);
    expect(brushKey([3, 5], "ArrowRight", false, 6)).toEqual([3, 5]);
  });

  it("Shift+arrows move the end, never before the start", () => {
    expect(brushKey([1, 3], "ArrowLeft", true, 6)).toEqual([1, 2]);
    expect(brushKey([1, 1], "ArrowLeft", true, 6)).toEqual([1, 1]);
    expect(brushKey([1, 3], "ArrowRight", true, 6)).toEqual([1, 4]);
  });

  it("starts from the full range when nothing is brushed", () => {
    expect(brushKey(null, "ArrowLeft", true, 6)).toEqual([0, 4]);
    expect(brushKey(null, "ArrowRight", false, 6)).toEqual([0, 5]);
  });

  it("fullToNull turns the full range into no filter", () => {
    expect(fullToNull([0, 5], 6)).toBeNull();
    expect(fullToNull([0, 4], 6)).toEqual([0, 4]);
    expect(fullToNull(null, 6)).toBeNull();
  });
});
