import { describe, expect, it } from "vitest";

import { compareRatio, divideHalfUp, meanText, ratioText, roundText, scaledText, toPlotNumber } from "./decimal";

describe("divideHalfUp", () => {
  it("rounds half up", () => {
    expect(divideHalfUp(5n, 2n, 0)).toBe("3");
    expect(divideHalfUp(1n, 3n, 4)).toBe("0.3333");
    expect(divideHalfUp(2n, 3n, 4)).toBe("0.6667");
  });

  it("half-up away from zero on negatives", () => {
    expect(divideHalfUp(-5n, 2n, 0)).toBe("-3");
    expect(divideHalfUp(-1n, 8n, 2)).toBe("-0.13");
  });

  it("never prints negative zero", () => {
    expect(divideHalfUp(-1n, 10_000_000n, 6)).toBe("0.000000");
    expect(divideHalfUp(0n, 7n, 2)).toBe("0.00");
  });

  it("rejects a non-positive denominator", () => {
    expect(() => divideHalfUp(1n, 0n, 2)).toThrow(RangeError);
  });
});

describe("scaledText", () => {
  it("prints the exact decimal", () => {
    expect(scaledText(-13678465378n, 6)).toBe("-13678.465378");
    expect(scaledText(5n, 2)).toBe("0.05");
    expect(scaledText(-5n, 2)).toBe("-0.05");
    expect(scaledText(1200n, 0)).toBe("1200");
    expect(scaledText(10n ** 20n, 2)).toBe("1000000000000000000.00");
  });
});

describe("meanText / ratioText / compareRatio", () => {
  it("returns null on an empty group", () => {
    expect(meanText(10n, 0, 0)).toBeNull();
    expect(ratioText(1, 0)).toBeNull();
  });

  it("divides scaled sums", () => {
    expect(meanText(1234n, 2, 4)).toBe("3.085000");
    expect(meanText(1234n, 2, 4, 2)).toBe("3.09");
    expect(ratioText(1, 3)).toBe("0.3333");
    expect(ratioText(1n, 3n, 6)).toBe("0.333333");
  });

  it("compares exact ratios", () => {
    expect(compareRatio([1n, 3n], [2n, 6n])).toBe(0);
    expect(compareRatio([1n, 3n], [1n, 2n])).toBe(-1);
    expect(compareRatio([-1n, 3n], [-1n, 2n])).toBe(1);
  });
});

describe("toPlotNumber", () => {
  it("is for geometry only and passes null through", () => {
    expect(toPlotNumber("-12.50")).toBe(-12.5);
    expect(toPlotNumber(null)).toBeNull();
    expect(toPlotNumber("abc")).toBeNull();
  });
});

describe("roundText", () => {
  it("rounds exact text half-up away from zero, no negative zero", () => {
    expect(roundText("1.691692", 2)).toBe("1.69");
    expect(roundText("0.125000", 2)).toBe("0.13");
    expect(roundText("-0.125000", 2)).toBe("-0.13");
    expect(roundText("-0.004000", 2)).toBe("0.00");
    expect(roundText("12", 2)).toBe("12.00");
  });
});
