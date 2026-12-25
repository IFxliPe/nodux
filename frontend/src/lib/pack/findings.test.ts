import { describe, expect, it } from "vitest";

import type { Cube, DashboardPack } from "@/lib/api/dashboardTypes";

import { ALL, codeKind, prepareCube } from "./cube";
import {
  distributionFinding,
  headlineFinding,
  kpiValues,
  parseCandidate,
  rankFinding,
  shareFinding,
  trendFinding,
} from "./findings";
import { fixtureCase } from "./fixtures";

function tinyCube(means: [number, number][], hasOther = false): Cube {
  // one category dimension; cell i has 5 rows and sum means[i][0] * 5 (scale 0)
  return {
    dimensions: [{ column: "g", kind: "category", values: ["a", "b"], has_other: hasOther, other_distinct: 0 }],
    measures: [{ column: "m", scale: 0, rounded: false }],
    cells: means.map(([code, mean]) => ({ k: [code], rows: 5, n: [5], s: [String(mean * 5)] })),
    dropped_dimensions: [],
  };
}

describe("rankFinding", () => {
  it("rank finding matches the fixture", () => {
    const { pack } = fixtureCase("retail");
    const cube = prepareCube(pack.cube);
    const result = rankFinding(cube, ALL, "quantity", "product", "mean");
    expect(result.top?.code).toBe(10);
    expect(result.top?.value).toBe("3.08");
    const product = pack.cube.dimensions[1];
    const other = result.groups.find((g) => g.code === product.values.length);
    expect(other).toBeDefined();
    expect(codeKind(product, other!.code)).toBe("other");
    expect(result.groups.map((g) => g.rank)).toEqual(result.groups.map((_, i) => i + 1));
  });

  it("ties break by code", () => {
    const cube = prepareCube(tinyCube([[1, 4], [0, 4]]));
    expect(rankFinding(cube, ALL, "m", "g", "mean").groups.map((g) => g.code)).toEqual([0, 1]);
  });

  it("Other can be top and is flagged", () => {
    const raw = tinyCube([[0, 1], [1, 2], [2, 9]], true);
    const cube = prepareCube(raw);
    const result = rankFinding(cube, ALL, "m", "g", "mean");
    expect(result.top?.code).toBe(raw.dimensions[0].values.length);
    expect(codeKind(raw.dimensions[0], result.top!.code)).toBe("other");
    expect(result.bottom?.code).toBe(0);
  });

  it("excludes missing and keeps small groups out of top/bottom", () => {
    const raw = tinyCube([[0, 1], [1, 2]]);
    raw.cells.push({ k: [-1], rows: 9, n: [9], s: ["900"] });
    raw.cells[1] = { k: [1], rows: 2, n: [2], s: ["200"] };
    const result = rankFinding(prepareCube(raw), ALL, "m", "g", "mean");
    expect(result.groups.map((g) => g.code)).toEqual([1, 0]);
    expect(result.groups[0].small).toBe(true);
    expect(result.top?.code).toBe(0);
  });

  it("sum aggregation prints integers for scale 0", () => {
    const result = rankFinding(prepareCube(tinyCube([[0, 3], [1, 4]])), ALL, "m", "g", "sum");
    expect(result.groups.map((g) => g.value)).toEqual(["20", "15"]);
  });
});

describe("empty slice gives empty findings", () => {
  it("returns nulls, never zeros", () => {
    const { pack } = fixtureCase("survey");
    const cube = prepareCube(pack.cube);
    const empty = { where: {}, time: [4, 1] as [number, number] };
    const rank = rankFinding(cube, empty, "satisfaction", "country", "mean");
    expect(rank.top).toBeNull();
    expect(rank.average).toBeNull();
    expect(trendFinding(cube, empty, "age", "mean").direction).toBeNull();
    expect(shareFinding(cube, empty, "gender").top).toBeNull();
    for (const kpi of kpiValues(pack, cube, empty)) expect(kpi.value).toBeNull();
  });

  it("the headline has nothing to say, whatever the block types", () => {
    for (const sample of ["survey", "retail"] as const) {
      const { pack } = fixtureCase(sample);
      const cube = prepareCube(pack.cube);
      expect(headlineFinding(pack, cube, { where: {}, time: [4, 1] }, pack.layout)).toBeNull();
    }
  });
});

describe("trendFinding", () => {
  it("trend direction", () => {
    const { pack } = fixtureCase("survey");
    const cube = prepareCube(pack.cube);
    const trend = trendFinding(cube, ALL, "age", "mean");
    expect(trend.points).toHaveLength(6);
    expect(["up", "down", "flat"]).toContain(trend.direction);
    expect(trend.first).toBe(0);
    expect(trend.last).toBe(5);
    const counts = trendFinding(cube, ALL, null, "mean");
    expect(counts.points.reduce((a, p) => a + Number(p.value), 0)).toBe(600);
  });

  it("flat when the change is under 1 %", () => {
    const raw: Cube = {
      dimensions: [{ column: "t", kind: "time", values: ["2026-01", "2026-02"], has_other: false, other_distinct: 0 }],
      measures: [{ column: "m", scale: 0, rounded: false }],
      cells: [
        { k: [0], rows: 1, n: [1], s: ["1000"] },
        { k: [1], rows: 1, n: [1], s: ["1005"] },
      ],
      dropped_dimensions: [],
    };
    const trend = trendFinding(prepareCube(raw), ALL, "m", "mean");
    expect(trend.direction).toBe("flat");
    expect(trend.change).toBe("5.00");
    expect(trend.changeRatio).toBe("0.0050");
    expect(trend.best).toBe(1);
    expect(trend.worst).toBe(0);
  });
});

describe("shareFinding and distributionFinding", () => {
  it("shares are rows over slice rows", () => {
    const { pack } = fixtureCase("survey");
    const result = shareFinding(prepareCube(pack.cube), ALL, "gender");
    expect(result.top).not.toBeNull();
    expect(result.groups.reduce((a, g) => a + g.rows, 0)).toBe(600);
  });

  it("share ranks skip the missing group", () => {
    // the missing group is the largest, so it is listed first
    const cube = prepareCube({
      ...tinyCube([]),
      cells: [
        { k: [-1], rows: 9, n: [9], s: ["9"] },
        { k: [0], rows: 5, n: [5], s: ["5"] },
        { k: [1], rows: 7, n: [7], s: ["7"] },
      ],
    });
    const { groups, top } = shareFinding(cube, ALL, "g");
    expect(groups.map((g) => [g.code, g.rank])).toEqual([
      [-1, 0],
      [1, 1],
      [0, 2],
    ]);
    expect(top?.code).toBe(1);
  });

  it("distribution falls back to all rows", () => {
    const survey = fixtureCase("survey").pack;
    const nps = distributionFinding(survey, prepareCube(survey.cube), ALL, "nps");
    expect(nps.source).toBe("all_rows");
    if (nps.source === "all_rows") expect(nps.histogram.length).toBeGreaterThan(0);
    expect(nps.allMean).not.toBeNull();
    const edge = fixtureCase("edge").pack;
    const qty = distributionFinding(edge, prepareCube(edge.cube), ALL, "qty");
    expect(qty.source).toBe("cube");
    if (qty.source === "cube") {
      expect(qty.bars.reduce((a, b) => a + b.rows, 0)).toBe(400);
      expect(qty.mode).not.toBeNull();
    }
  });
});

describe("kpis, candidates, headline", () => {
  it("kpi values compare the slice with all rows", () => {
    const { pack } = fixtureCase("edge");
    const cube = prepareCube(pack.cube);
    const all = kpiValues(pack, cube, ALL);
    expect(all[0]).toMatchObject({ value: "400", all: "400", gap: null });
    const share = all.find((k) => k.spec.type === "share")!;
    expect(share.value).toMatch(/^0\.\d{4}$/);
    expect(share.gap).toBe("0.0000");
  });

  it("parses candidate ids", () => {
    expect(parseCandidate("rank_bars:unit_cost:product:-")).toEqual({
      type: "rank_bars",
      measure: "unit_cost",
      dimension: "product",
      second: null,
    });
  });

  it("headline is the first block with a finding", () => {
    const { pack } = fixtureCase("retail");
    const cube = prepareCube(pack.cube);
    expect(headlineFinding(pack, cube, ALL, pack.layout)).toEqual({ blockId: pack.layout[0], type: "rank_bars" });
  });

  it("weak pack headline is overview", () => {
    const base = fixtureCase("survey").pack;
    const weak: DashboardPack = {
      ...base,
      cube: { dimensions: [], measures: [], cells: [], dropped_dimensions: [] },
      candidates: [],
      layout: ["overview:-:-:-"],
      headline: "overview:-:-:-",
      kpis: [{ type: "rows" }],
      associations: [],
      extras: {},
    };
    const cube = prepareCube(weak.cube);
    expect(headlineFinding(weak, cube, ALL, weak.layout)?.type).toBe("overview");
    expect(kpiValues(weak, cube, ALL)[0].value).toBeNull();
  });
});
