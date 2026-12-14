import { describe, expect, it } from "vitest";

import { autoState, type DashboardState } from "@/lib/dashboard/state";
import { prepareCube } from "@/lib/pack/cube";
import { fixtureCase } from "@/lib/pack/fixtures";

import { blockView } from "./blockView";

const pack = fixtureCase("retail").pack;
const cube = prepareCube(pack.cube);
const auto = autoState(pack);
const rank = auto.blocks.find(
  (b) => b.id === "rank_bars:unit_cost:category:-",
)!;
const trend = auto.blocks.find((b) => b.id.startsWith("trend:"))!;
const dist = auto.blocks.find((b) => b.id.startsWith("distribution:"))!;

describe("blockView", () => {
  const state: DashboardState = {
    ...auto,
    where: { category: [1], region: [0] },
    time: [2, 4],
  };

  it("a bar block ignores its own column's filter only", () => {
    const view = blockView(pack, cube, rank, state);
    expect(view.column).toBe("category");
    expect(view.slice).toEqual({ where: { region: [0] }, time: [2, 4] });
  });

  it("the trend block ignores the time range (the brush shows it)", () => {
    const view = blockView(pack, cube, trend, state);
    expect(view.slice).toEqual({
      where: { category: [1], region: [0] },
      time: null,
    });
    expect(view.column).toBe("order_date");
  });

  it("other blocks use the full slice", () => {
    expect(blockView(pack, cube, dist, state).slice).toEqual({
      where: { category: [1], region: [0] },
      time: [2, 4],
    });
  });

  it("a drilled block regroups by the last step's dimension", () => {
    const drilled: DashboardState = {
      ...auto,
      drill: {
        blockId: rank.id,
        steps: [{ dimension: "category", code: 2, by: "region" }],
      },
    };
    const view = blockView(pack, cube, rank, drilled);
    expect(view.parts.dimension).toBe("region");
    expect(view.drillBy).toBe("region");
    expect(view.slice).toEqual({ where: { category: [2] }, time: null });
    expect(blockView(pack, cube, rank, auto).drillBy).toBeNull();
  });
});
