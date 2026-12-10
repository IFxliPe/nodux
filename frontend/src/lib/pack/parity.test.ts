import { describe, expect, it } from "vitest";

import { isDashboardPack } from "@/lib/api/dashboardTypes";

import { groupBy, prepareCube, total } from "./cube";
import { meanText, ratioText } from "./decimal";
import { loadFixtures } from "./fixtures";

const cases = loadFixtures();
const rows = cases.flatMap((c) =>
  c.checks.map((check, i) => ({ name: `${c.sample} #${i} ${check.covers.join("+")}`, pack: c.pack, check })),
);

describe("parity with Python (packs.json)", () => {
  it("every fixture pack passes the type guard, garbage does not", () => {
    for (const c of cases) expect(isDashboardPack(c.pack)).toBe(true);
    expect(isDashboardPack({ facts: {}, cube: { cells: "x" } })).toBe(false);
    expect(isDashboardPack(null)).toBe(false);
  });

  it.each(rows)("$name", ({ pack, check }) => {
    const cube = prepareCube(pack.cube);
    const slice = { where: check.where, time: check.time_range };
    const all = total(cube, slice);
    expect(all.rows).toBe(check.rows);
    cube.measures.forEach((m, j) => {
      expect(String(all.s[j])).toBe(check.sums[m.column]);
      expect(meanText(all.s[j], m.scale, all.n[j])).toBe(check.means[m.column]);
    });
    const { dimension, measure } = check.group_by;
    const j = cube.measureIndex.get(measure)!;
    const scale = cube.measures[j].scale;
    const groups = groupBy(cube, slice, dimension);
    expect([...groups.keys()].map(String).sort()).toEqual(Object.keys(check.group_by.rows).sort());
    for (const [code, expected] of Object.entries(check.group_by.rows)) {
      const g = groups.get(Number(code))!;
      expect(g.rows).toBe(expected.rows);
      expect(meanText(g.s[j], scale, g.n[j])).toBe(expected.mean);
      expect(ratioText(g.rows, all.rows, 6)).toBe(expected.share);
    }
  });
});
