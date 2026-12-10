import { describe, expect, it } from "vitest";

import type { Cube } from "@/lib/api/dashboardTypes";

import { ALL, codeKind, groupBy, prepareCube, series, sliceKey, sliceWithout, total } from "./cube";
import { fixtureCase } from "./fixtures";

describe("cube", () => {
  it("series has one entry per period with empty periods as zeros", () => {
    const cube = prepareCube(fixtureCase("survey").pack.cube);
    const points = series(cube, ALL);
    expect(points).toHaveLength(6);
    expect(points.reduce((a, p) => a + p.rows, 0)).toBe(600);
    const narrow = series(cube, { where: {}, time: [1, 2] });
    expect(narrow[0]).toEqual({ rows: 0, n: [0, 0, 0, 0], s: [0n, 0n, 0n, 0n] });
  });

  it("series is empty without a time dimension", () => {
    const cube = prepareCube({ dimensions: [], measures: [], cells: [], dropped_dimensions: [] });
    expect(series(cube, ALL)).toEqual([]);
    expect(total(cube, ALL)).toEqual({ rows: 0, n: [], s: [] });
  });

  it("codeKind flags Other only with has_other, missing as -1", () => {
    const pack = fixtureCase("retail").pack;
    const product = pack.cube.dimensions.find((d) => d.column === "product")!;
    const category = pack.cube.dimensions.find((d) => d.column === "category")!;
    expect(codeKind(product, product.values.length)).toBe("other");
    expect(codeKind(category, category.values.length)).toBe("value");
    expect(codeKind(category, -1)).toBe("missing");
    expect(codeKind(category, 0)).toBe("value");
  });

  it("a filter on an unknown column or an empty code list matches nothing", () => {
    const cube = prepareCube(fixtureCase("retail").pack.cube);
    expect(total(cube, { where: { nope: [0] }, time: null }).rows).toBe(0);
    expect(total(cube, { where: { product: [] }, time: null }).rows).toBe(0);
  });

  it("sliceKey is stable across key and code order", () => {
    expect(sliceKey({ where: { b: [2, 1], a: [0] }, time: null })).toBe(
      sliceKey({ where: { a: [0], b: [1, 2] }, time: null }),
    );
    expect(sliceKey(ALL)).not.toBe(sliceKey({ where: {}, time: [0, 1] }));
  });

  it("answers a 20,000-cell pack in under 100 ms", () => {
    const sizes = [20, 10, 10, 10];
    const dims = sizes.map((size, d) => ({
      column: `d${d}`,
      kind: d === 0 ? ("time" as const) : ("category" as const),
      values: Array.from({ length: size }, (_, i) => `v${i}`),
      has_other: false,
      other_distinct: 0,
    }));
    const measures = Array.from({ length: 6 }, (_, m) => ({ column: `m${m}`, scale: 2, rounded: false }));
    const cells: Cube["cells"] = [];
    for (let a = 0; a < 20; a++)
      for (let b = 0; b < 10; b++)
        for (let c = 0; c < 10; c++)
          for (let d = 0; d < 10; d++)
            cells.push({ k: [a, b, c, d], rows: 3, n: [3, 3, 3, 3, 3, 3], s: Array(6).fill("123456789012") });
    const cube = prepareCube({ dimensions: dims, measures, cells, dropped_dimensions: [] });
    const slice = { where: { d1: [0, 3], d2: [1, 2, 3] }, time: [2, 15] as [number, number] };
    const times: number[] = [];
    for (let run = 0; run < 5; run++) {
      const start = performance.now();
      total(cube, slice);
      for (const dim of ["d0", "d1", "d2", "d3"]) groupBy(cube, slice, dim);
      series(cube, slice);
      times.push(performance.now() - start);
    }
    times.sort((x, y) => x - y);
    expect(times[2]).toBeLessThan(100);
  });

  it("sliceWithout keeps the other columns", () => {
    const slice = { where: { country: [3], gender: [0, 1] }, time: [1, 2] as [number, number] };
    expect(sliceWithout(slice, "country")).toEqual({ where: { gender: [0, 1] }, time: [1, 2] });
    expect(slice.where.country).toEqual([3]);
    expect(sliceWithout(slice, "region")).toEqual(slice);
  });
});
