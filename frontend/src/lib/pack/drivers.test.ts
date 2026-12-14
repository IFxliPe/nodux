import { describe, expect, it } from "vitest";

import { ALL, prepareCube } from "./cube";
import { drivers, gapText, topDrivers } from "./drivers";
import { fixtureCase, loadFixtures } from "./fixtures";

const rows = loadFixtures().flatMap((c) =>
  c.checks
    .map((check, i) => ({ name: `${c.sample} #${i} ${check.covers.join("+")}`, pack: c.pack, check }))
    .filter((row) => row.check.drivers !== undefined),
);

describe("drivers parity with Python (packs.json)", () => {
  it("the fixture has driver checks in every sample", () => {
    expect(new Set(rows.map((r) => r.pack.facts.filename)).size).toBe(loadFixtures().length);
  });

  it.each(rows)("$name", ({ pack, check }) => {
    const cube = prepareCube(pack.cube);
    const slice = { where: check.where, time: check.time_range };
    const measure = check.group_by.measure;
    expect(gapText(cube, slice, ALL, measure)).toBe(check.gap);
    const list = drivers(cube, slice, ALL, measure);
    const got: Record<string, Record<string, string>> = {};
    for (const d of list) (got[d.dimension] ??= {})[String(d.code)] = d.contribution;
    expect(got).toEqual(check.drivers);
  });
});

describe("drivers", () => {
  const { pack, checks } = fixtureCase("survey");
  const cube = prepareCube(pack.cube);
  const france = checks[7];

  it("sorts by absolute contribution, then dimension, then code", () => {
    const slice = { where: france.where, time: france.time_range };
    const list = drivers(cube, slice, ALL, france.group_by.measure);
    const size = (d: { contribution: string }) => Math.abs(Number(d.contribution));
    for (let i = 1; i < list.length; i++) expect(size(list[i - 1])).toBeGreaterThanOrEqual(size(list[i]));
    expect(list.some((d) => d.dimension === "country")).toBe(false);
  });

  it("topDrivers keeps the gap's sign only", () => {
    const slice = { where: france.where, time: france.time_range };
    const gap = gapText(cube, slice, ALL, france.group_by.measure)!;
    const top = topDrivers(drivers(cube, slice, ALL, france.group_by.measure), gap.startsWith("-") ? -1 : 1);
    expect(top).toHaveLength(2);
    for (const d of top) expect(d.contribution.startsWith("-")).toBe(gap.startsWith("-"));
    expect(topDrivers(drivers(cube, slice, ALL, france.group_by.measure), 0)).toEqual([]);
  });

  it("an empty slice has no gap and no drivers", () => {
    const empty = { where: {}, time: [3, 2] as [number, number] };
    expect(gapText(cube, empty, ALL, "age")).toBeNull();
    expect(drivers(cube, empty, ALL, "age")).toEqual([]);
  });
});
