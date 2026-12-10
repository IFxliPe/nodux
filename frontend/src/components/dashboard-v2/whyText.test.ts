import { describe, expect, it } from "vitest";

import { appMessages, fill } from "@/lib/i18n/app";
import { ALL, prepareCube } from "@/lib/pack/cube";
import { roundText } from "@/lib/pack/decimal";
import { drivers, gapText } from "@/lib/pack/drivers";
import { fixtureCase } from "@/lib/pack/fixtures";
import { formatMoney } from "@/lib/format";

import { whyText } from "./whyText";

const en = appMessages.en;
const { pack, checks } = fixtureCase("survey");
const cube = prepareCube(pack.cube);
const labels = (column: string, code: number) => {
  const dim = cube.dims[cube.dimIndex.get(column)!];
  return dim.values[code] ?? String(code);
};

describe("whyText", () => {
  it("one line per top driver, filled with the fixture contribution (2 dp)", () => {
    const check = checks[7]; // country = France, monthly_spend
    const slice = { where: check.where, time: check.time_range };
    const measure = check.group_by.measure;
    const gap = gapText(cube, slice, ALL, measure)!;
    expect(gap).toBe(check.gap);
    const lines = whyText(
      en,
      "en",
      cube,
      labels,
      gap,
      drivers(cube, slice, ALL, measure),
    );
    expect(lines).toHaveLength(2);
    const list = drivers(cube, slice, ALL, measure).filter(
      (d) => !d.contribution.startsWith("-"),
    );
    const first = list[0];
    expect(check.drivers![first.dimension][String(first.code)]).toBe(
      first.contribution,
    );
    expect(lines[0]).toBe(
      fill(en.findings.drivers.line, {
        group: labels(first.dimension, first.code),
        dimension: first.dimension,
        direction: en.findings.drivers.direction.up,
        contribution: formatMoney(roundText(first.contribution, 2), "en"),
      }),
    );
  });

  it("a zero gap gives the none text", () => {
    const check = checks[3]; // subscribed 0+1 = everyone, gap 0
    const slice = { where: check.where, time: check.time_range };
    const gap = gapText(cube, slice, ALL, check.group_by.measure)!;
    expect(gap).toBe("0.000000");
    expect(
      whyText(
        en,
        "en",
        cube,
        labels,
        gap,
        drivers(cube, slice, ALL, check.group_by.measure),
      ),
    ).toEqual([en.findings.drivers.none]);
  });

  it("speaks es and fr", () => {
    const check = checks[7];
    const slice = { where: check.where, time: check.time_range };
    const gap = gapText(cube, slice, ALL, check.group_by.measure)!;
    const list = drivers(cube, slice, ALL, check.group_by.measure);
    for (const locale of ["es", "fr"] as const) {
      const lines = whyText(
        appMessages[locale],
        locale,
        cube,
        labels,
        gap,
        list,
      );
      expect(lines).toHaveLength(2);
      expect(lines[0]).not.toContain("pulls the average");
    }
  });
});
