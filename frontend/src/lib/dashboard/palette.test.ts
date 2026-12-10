import { describe, expect, it } from "vitest";

import { fold, rank, score, type PaletteItem } from "./palette";

const item = (id: string, group: PaletteItem["group"], label: string): PaletteItem => ({ id, group, label, run() {} });

describe("palette search", () => {
  it("folds accents and case", () => {
    expect(fold("Bogotá ÉTÉ")).toBe("bogota ete");
    expect(score("bogota", "Filter: city = Bogotá")).not.toBe(null);
  });

  it("matches subsequences and prefers exact and word-start hits", () => {
    expect(score("xyz", "Colombia")).toBe(null);
    expect(score("clmb", "Colombia")).not.toBe(null);
    expect(score("north", "Go to: unit_price goes together with unit_cost")).toBe(null);
    expect(score("col", "Filter: country = Colombia")!).toBeGreaterThan(score("clmb", "Filter: country = Colombia")!);
    expect(score("present", "Present")!).toBeGreaterThan(score("present", "Representative sample")!);
  });

  it("empty query lists actions then blocks, never values", () => {
    const items = [item("b", "blocks", "Go to: A"), item("v", "values", "Filter: x = 1"), item("a", "actions", "Present")];
    expect(rank(items, " ").map((i) => i.id)).toEqual(["a", "b"]);
  });

  it("ranks by score and always ends with the ask item", () => {
    const items = [
      item("v1", "values", "Filter: country = Spain"),
      item("v2", "values", "Filter: country = Colombia"),
      item("add", "add", "Add block: age by country"),
      item("ask", "ask", "Ask: “colombia”"),
    ];
    expect(rank(items, "colombia").map((i) => i.id)).toEqual(["v2", "ask"]);
    expect(rank(items, "zzz").map((i) => i.id)).toEqual(["ask"]);
    expect(rank(items, "country", 2).map((i) => i.id)).toEqual(["v1", "v2", "ask"]);
  });
});
