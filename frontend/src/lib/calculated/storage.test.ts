import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { COLUMNS_PREFIX, loadCalculated, saveCalculated } from "./storage";
import { CALCULATED_MAX, isCalculatedList, type Calculated } from "./types";

const revenue: Calculated = { type: "formula", name: "revenue", formula: "[quantity]*[unit_price]" };
const weekday: Calculated = { type: "date_part", name: "weekday", column: "order_date", part: "weekday", locale: "es" };
const sizes: Calculated = { type: "ranges", name: "sizes", column: "quantity", edges: ["2", "4.5"] };
const list = [revenue, weekday, sizes];

let data: Map<string, string>;

beforeEach(() => {
  data = new Map();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
    removeItem: (key: string) => data.delete(key),
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("isCalculatedList", () => {
  it("accepts the three kinds and an empty list", () => {
    expect(isCalculatedList(list)).toBe(true);
    expect(isCalculatedList([])).toBe(true);
  });

  it.each([
    ["no list", { 0: revenue }],
    ["null", null],
    ["a text", [1]],
    ["an unknown kind", [{ ...revenue, type: "sql" }]],
    ["a kind of every object", [{ ...revenue, type: "toString" }]],
    ["a missing field", [{ type: "formula", name: "x" }]],
    ["one field too many", [{ ...revenue, extra: 1 }]],
    ["a number as name", [{ ...revenue, name: 1 }]],
    ["an unknown part", [{ ...weekday, part: "week" }]],
    ["an unknown language", [{ ...weekday, locale: "de" }]],
    ["limits that are numbers", [{ ...sizes, edges: [2] }]],
    ["too many", Array.from({ length: CALCULATED_MAX + 1 }, () => revenue)],
  ])("refuses %s", (_, value) => {
    expect(isCalculatedList(value)).toBe(false);
  });
});

describe("saved columns", () => {
  it("round-trips a list per file", () => {
    saveCalculated("a", list);
    expect([...data.keys()]).toEqual(["nodux-columns:a"]);
    expect(loadCalculated("a")).toEqual(list);
    expect(loadCalculated("b")).toEqual([]);
  });

  it("an empty list removes the entry", () => {
    saveCalculated("a", list);
    saveCalculated("a", []);
    expect(data.size).toBe(0);
  });

  it("loadCalculated refuses a bad or foreign entry", () => {
    for (const text of ["{", "null", '{"a":1}', '[{"type":"formula"}]']) {
      data.set(COLUMNS_PREFIX + "a", text);
      expect(loadCalculated("a")).toEqual([]);
    }
  });

  it("survives a browser that refuses storage", () => {
    const refuse = () => {
      throw new Error("private mode");
    };
    vi.stubGlobal("localStorage", { getItem: refuse, setItem: refuse, removeItem: refuse });
    expect(loadCalculated("a")).toEqual([]);
    expect(() => saveCalculated("a", list)).not.toThrow();
    expect(() => saveCalculated("a", [])).not.toThrow();
  });
});
