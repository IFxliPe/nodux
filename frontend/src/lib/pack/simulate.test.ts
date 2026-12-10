import { describe, expect, it } from "vitest";

import { prepareCube, total } from "./cube";
import { meanText } from "./decimal";
import { loadFixtures } from "./fixtures";
import { simValueScaled, simulateAverage, simulateSize } from "./simulate";

const sims = loadFixtures().flatMap((c) =>
  c.simulations.map((sim, i) => ({ name: `${c.sample} #${i} ${sim.measure} by ${sim.dimension}=${sim.code}`, pack: c.pack, sim })),
);

describe("simulator parity with Python (packs.json)", () => {
  it("has cases for every sample with measures", () => {
    expect(sims.length).toBeGreaterThanOrEqual(10);
  });

  it.each(sims)("$name", ({ pack, sim }) => {
    const cube = prepareCube(pack.cube);
    const slice = { where: sim.where, time: null };
    const j = cube.measureIndex.get(sim.measure)!;
    const all = total(cube, slice);
    expect(meanText(all.s[j], cube.measures[j].scale, all.n[j])).toBe(sim.now);
    for (const [value, expected] of Object.entries(sim.average))
      expect(simulateAverage(cube, slice, sim.measure, sim.dimension, sim.code, value)).toBe(expected);
    for (const [pct, expected] of Object.entries(sim.size))
      expect(simulateSize(cube, slice, sim.measure, sim.dimension, sim.code, Number(pct))).toBe(expected);
  });
});

describe("simulator inputs", () => {
  it("parses decimals with at most two places", () => {
    expect(simValueScaled("3.25")).toBe(325n);
    expect(simValueScaled("-1.5")).toBe(-150n);
    expect(simValueScaled("7")).toBe(700n);
    for (const bad of ["3.255", "1e3", "", "abc", "3,5"]) expect(simValueScaled(bad)).toBe(null);
  });

  it("refuses out-of-range sizes and unknown columns", () => {
    const pack = loadFixtures()[1].pack;
    const cube = prepareCube(pack.cube);
    const slice = { where: {}, time: null };
    const m = pack.cube.measures[0].column;
    const d = pack.cube.dimensions.find((x) => x.kind !== "time")!.column;
    expect(simulateSize(cube, slice, m, d, 0, -51)).toBe(null);
    expect(simulateSize(cube, slice, m, d, 0, 101)).toBe(null);
    expect(simulateSize(cube, slice, m, d, 0, 2.5)).toBe(null);
    expect(simulateAverage(cube, slice, "ghost", d, 0, "1")).toBe(null);
    // size 0 % changes nothing
    const j = cube.measureIndex.get(m)!;
    const all = total(cube, slice);
    expect(simulateSize(cube, slice, m, d, 0, 0)).toBe(meanText(all.s[j], cube.measures[j].scale, all.n[j]));
  });
});
