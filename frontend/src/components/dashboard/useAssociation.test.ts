import { describe, expect, it } from "vitest";

import type { ExploreResponse } from "@/lib/api/exploreTypes";

import { pairRho } from "./useAssociation";

const pair = { a: "satisfaction", b: "nps", method: "spearman" as const, value: 0.87, n: 600, points: [] };

function explore(topN: number | null): ExploreResponse {
  return {
    overview: { rows: 120, columns: 11, completeness_pct: 100, duplicate_rows: 0, kinds: {} },
    relationships: {
      measures: ["age", "satisfaction", "nps"],
      spearman: [
        [1, 0.1, 0.2],
        [0.1, 1, 0.81],
        [0.2, 0.81, 1],
      ],
      dimensions: [],
      cramers_v: [],
      top_pairs: topN === null ? [] : [{ a: "nps", b: "satisfaction", method: "spearman", value: 0.81, n: topN }],
    },
  } as unknown as ExploreResponse;
}

describe("pairRho", () => {
  it("reads the filtered rho from the matrix and n from top_pairs in either order", () => {
    expect(pairRho(explore(117), pair)).toEqual({ value: 0.81, n: 117 });
  });

  it("falls back to the filtered row count when the pair is not listed", () => {
    expect(pairRho(explore(null), pair)).toEqual({ value: 0.81, n: 120 });
  });

  it("gives a null rho when a measure is gone after filtering", () => {
    expect(pairRho(explore(null), { ...pair, b: "ghost" })?.value).toBe(null);
  });
});
