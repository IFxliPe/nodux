import { describe, expect, it } from "vitest";

import { toClauses } from "./clauses";
import { prepareCube } from "./cube";
import { fixtureCase } from "./fixtures";

const survey = fixtureCase("survey").pack;
const cube = prepareCube(survey.cube);
const edge = fixtureCase("edge").pack;
const edgeCube = prepareCube(edge.cube);

describe("toClauses", () => {
  it("turns where codes and a month range into explore clauses", () => {
    expect(toClauses(cube, { where: { country: [3] }, time: [1, 2] }, "month")).toEqual([
      { column: "country", op: "in", value: ["Germany"] },
      { column: "submitted_at", op: "between", value: ["2026-06-01", "2026-07-31"] },
    ]);
  });

  it("is an empty list for no filters", () => {
    expect(toClauses(cube, { where: {}, time: null }, "month")).toEqual([]);
  });

  it("uses the last day of February and of a year", () => {
    const feb = edgeCube.dims[0].values.indexOf("2026-02");
    expect(toClauses(edgeCube, { where: {}, time: [feb, feb] }, "month")).toEqual([
      { column: "day", op: "between", value: ["2026-02-01", "2026-02-28"] },
    ]);
    const years = prepareCube({
      dimensions: [{ column: "y", kind: "time", values: ["2025", "2026"], has_other: false, other_distinct: 0 }],
      measures: [],
      cells: [],
      dropped_dimensions: [],
    });
    expect(toClauses(years, { where: {}, time: [0, 1] }, "year")?.[0].value).toEqual(["2025-01-01", "2026-12-31"]);
    const days = prepareCube({
      dimensions: [{ column: "d", kind: "time", values: ["2026-03-14"], has_other: false, other_distinct: 0 }],
      measures: [],
      cells: [],
      dropped_dimensions: [],
    });
    expect(toClauses(days, { where: {}, time: [0, 0] }, "day")?.[0].value).toEqual(["2026-03-14", "2026-03-14"]);
  });

  it("returns null when a code is Other or missing", () => {
    const other = edgeCube.dims[1].values.length;
    expect(toClauses(edgeCube, { where: { region: [other] }, time: null }, "month")).toBe(null);
    expect(toClauses(cube, { where: { country: [-1] }, time: null }, "month")).toBe(null);
  });

  it("returns null for a column the cube does not hold or a filter on the time column", () => {
    expect(toClauses(cube, { where: { ghost: [0] }, time: null }, "month")).toBe(null);
    expect(toClauses(cube, { where: { submitted_at: [0] }, time: null }, "month")).toBe(null);
  });
});
