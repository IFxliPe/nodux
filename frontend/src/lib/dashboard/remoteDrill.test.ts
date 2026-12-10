import { describe, expect, it } from "vitest";

import { prepareCube } from "@/lib/pack/cube";
import { fixtureCase } from "@/lib/pack/fixtures";

import { remoteDrillQuery } from "./remoteDrill";

const pack = fixtureCase("retail").pack;
const cube = prepareCube(pack.cube);
const product = cube.dims[cube.dimIndex.get("product")!];
const measure = { agg: "mean" as const, column: "unit_cost" };

describe("remoteDrillQuery", () => {
  it("inside Other: one ne clause per kept value", () => {
    const q = remoteDrillQuery(
      cube,
      { where: {}, time: null },
      pack.facts.grain,
      { column: "product", code: product.values.length },
      "region",
      measure,
    )!;
    expect(q.group_by).toEqual(["region"]);
    expect(q.measure).toEqual(measure);
    expect(q.filters).toHaveLength(product.values.length);
    expect(
      q.filters.every((f) => f.column === "product" && f.op === "ne"),
    ).toBe(true);
  });

  it("a kept value becomes eq, after the slice's own clauses", () => {
    const q = remoteDrillQuery(
      cube,
      { where: { region: [1] }, time: null },
      pack.facts.grain,
      { column: "product", code: 0 },
      "category",
      measure,
    )!;
    expect(q.filters).toEqual([
      {
        column: "region",
        op: "in",
        value: [cube.dims[cube.dimIndex.get("region")!].values[1]],
      },
      { column: "product", op: "eq", value: product.values[0] },
    ]);
  });

  it("the picked column's own filter is replaced, not doubled", () => {
    const q = remoteDrillQuery(
      cube,
      { where: { product: [0, 1] }, time: null },
      pack.facts.grain,
      { column: "product", code: 1 },
      "region",
      measure,
    )!;
    expect(q.filters).toEqual([
      { column: "product", op: "eq", value: product.values[1] },
    ]);
  });

  it("null when the slice holds Other or the pick is missing", () => {
    const other = { where: { product: [product.values.length] }, time: null };
    expect(
      remoteDrillQuery(
        cube,
        other,
        pack.facts.grain,
        { column: "region", code: 0 },
        "category",
        measure,
      ),
    ).toBeNull();
    expect(
      remoteDrillQuery(
        cube,
        { where: {}, time: null },
        pack.facts.grain,
        { column: "product", code: -1 },
        "region",
        measure,
      ),
    ).toBeNull();
  });
});
