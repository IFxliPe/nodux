import { describe, expect, it } from "vitest";

import { formatNumber, formatPct } from "./format";

describe("formatNumber", () => {
  it("groups thousands and trims to the fraction limit", () => {
    expect(formatNumber(1234.5)).toBe("1,234.5");
    expect(formatNumber(0.12345, 4)).toBe("0.1235");
  });

  it("shows a dash for null and non-finite values", () => {
    expect(formatNumber(null)).toBe("—");
    expect(formatNumber(Number.NaN)).toBe("—");
    expect(formatNumber(Number.POSITIVE_INFINITY)).toBe("—");
  });
});

describe("formatPct", () => {
  it("formats a 0-100 value with one decimal", () => {
    expect(formatPct(12.34)).toBe("12.3%");
    expect(formatPct(0)).toBe("0.0%");
  });

  it("shows a dash for null", () => {
    expect(formatPct(null)).toBe("—");
  });
});
