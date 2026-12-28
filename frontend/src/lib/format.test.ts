import { describe, expect, it } from "vitest";

import { formatCount, formatDate, formatMonth, formatMoney, formatNumber, formatPct, formatPercent } from "./format";

describe("formatNumber", () => {
  it("groups thousands and trims to the fraction limit", () => {
    expect(formatNumber(1234.5)).toBe("1,234.5");
    expect(formatNumber(0.12345, 4)).toBe("0.1235");
  });

  it("never prints a negative zero", () => {
    expect(formatNumber(-0.001)).toBe("0");
    expect(formatNumber(-0)).toBe("0");
    expect(formatNumber(-0.5)).toBe("-0.5");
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

const NNBSP = "\u202F";
const NBSP = "\u00A0";

describe("locale-aware formatting", () => {
  it("money keeps every digit and the sign, with the locale separators", () => {
    expect(formatMoney("-1234567.50", "es")).toBe("-1.234.567,50");
    expect(formatMoney("-1234567.50", "fr")).toBe(`-1${NNBSP}234${NNBSP}567,50`);
    expect(formatMoney("-1234567.50", "en")).toBe("-1,234,567.50");
    expect(formatMoney("-1234567.50")).toBe("-1,234,567.50");
    expect(formatMoney("12345678901.235", "es")).toBe("12.345.678.901,235");
    expect(formatMoney("-12345678901.235", "fr")).toBe(`-12${NNBSP}345${NNBSP}678${NNBSP}901,235`);
  });
  it("percent puts a no-break space before the sign in es and fr", () => {
    expect(formatPercent("0.3125", "es")).toBe(`31,25${NBSP}%`);
    expect(formatPercent("0.3125", "fr")).toBe(`31,25${NNBSP}%`);
    expect(formatPercent("0.3125", "en")).toBe("31.25%");
    expect(formatPercent(null, "fr")).toBe("—");
  });
  it("counts group in every locale, also with four digits", () => {
    expect(formatCount(12345, "es")).toBe("12.345");
    expect(formatCount(12345, "fr")).toBe(`12${NNBSP}345`);
    expect(formatCount(1234, "es")).toBe("1.234");
    expect(formatCount(12345)).toBe("12,345");
  });
  it("dates do not shift a day and use the locale month", () => {
    expect(formatDate("2026-03-14", "es")).toBe("14 mar 2026");
    expect(formatDate("2026-03-14", "fr")).toBe("14 mars 2026");
    expect(formatDate("2026-01-01", "es")).toBe("1 ene 2026");
    expect(formatDate("2026-12-31", "fr")).toBe(
      new Intl.DateTimeFormat("fr", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(
        Date.UTC(2026, 11, 31),
      ),
    );
    expect(formatDate("2026-03-14", "en")).toBe("14 Mar 2026");
  });
  it("months use the locale month", () => {
    expect(formatMonth("2026-03", "fr")).toBe("mars 2026");
    expect(formatMonth("2026-12", "es")).toBe("dic 2026");
    expect(formatMonth("2026-03")).toBe("Mar 2026");
  });
  it("explorer numbers and percentages follow the locale", () => {
    expect(formatNumber(1234.5, 2, "fr")).toBe(`1${NNBSP}234,5`);
    expect(formatNumber(1234.5, 2, "es")).toBe("1.234,5");
    expect(formatNumber(-0.001, 2, "es")).toBe("0");
    expect(formatPct(12.34, "es")).toBe(`12,3${NBSP}%`);
    expect(formatPct(null, "es")).toBe("—");
    expect(formatPct(12.34)).toBe("12.3%");
  });
});

describe("dates of a year or month column", () => {
  it("shows no more than they have", () => {
    for (const locale of [undefined, "en", "es", "fr"] as const) expect(formatDate("1952", locale)).toBe("1952");
    expect(formatDate("2024-03")).toBe("Mar 2024");
    expect(formatDate("2024-03", "es")).toBe("mar 2024");
    expect(formatDate("2024-03", "fr")).toBe("mars 2024");
  });
});
