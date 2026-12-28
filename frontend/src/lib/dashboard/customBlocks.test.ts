import { describe, expect, it } from "vitest";

import type { AskQuery } from "@/lib/api/askTypes";
import { fixtureCase } from "@/lib/pack/fixtures";

import { addableBlocks, customId, queryToBlock, validCustom } from "./customBlocks";

const survey = fixtureCase("survey").pack;
const retail = fixtureCase("retail").pack;

function query(patch: Partial<AskQuery>): AskQuery {
  return { measure: { agg: "count", column: null }, group_by: [], time_grain: null, filters: [], sort: null, limit: null, ...patch };
}

describe("customBlocks", () => {
  it("validates ids against the cube", () => {
    expect(validCustom(survey, customId("rank_bars", "age", "gender"))).toBe(true);
    expect(validCustom(survey, customId("share", null, "country"))).toBe(true);
    expect(validCustom(survey, customId("rank_bars", "ghost", "gender"))).toBe(false);
    expect(validCustom(survey, customId("share", "age", "country"))).toBe(false);
    expect(validCustom(survey, "rank_bars:age:gender:x")).toBe(false);
    expect(validCustom(survey, "distribution:age:-:-")).toBe(false);
    const time = survey.cube.dimensions[0];
    expect(time.kind).toBe("time");
    expect(validCustom(survey, customId("trend", "age", null))).toBe(true);
    expect(validCustom(survey, customId("rank_bars", "age", time.column))).toBe(false);
  });

  it("lists every addable block once, all valid", () => {
    const ids = addableBlocks(retail);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.every((id) => validCustom(retail, id))).toBe(true);
    expect(ids).toContain(customId("trend", null, null));
  });

  it("maps cube-shaped Ask queries to blocks, the rest stays fixed", () => {
    const grain = survey.facts.grain;
    const time = survey.cube.dimensions[0].column;
    expect(queryToBlock(survey, query({ group_by: ["gender"], limit: 10 }))).toEqual({ id: "share:-:gender:-", agg: "mean" });
    expect(queryToBlock(survey, query({ measure: { agg: "sum", column: "age" }, group_by: ["gender"] }))).toEqual({
      id: "rank_bars:age:gender:-",
      agg: "sum",
    });
    expect(queryToBlock(survey, query({ group_by: [time], time_grain: grain }))).toEqual({ id: "trend:-:-:-", agg: "mean" });
    expect(queryToBlock(survey, query({ group_by: [time], time_grain: grain === "year" ? "day" : "year" }))).toBe(null);
    expect(queryToBlock(survey, query({ measure: { agg: "median", column: "age" }, group_by: ["gender"] }))).toBe(null);
    expect(queryToBlock(survey, query({ group_by: ["gender"], filters: [{ column: "country", op: "eq", value: "Spain" }] }))).toBe(null);
    expect(queryToBlock(survey, query({ group_by: [] }))).toBe(null);
    expect(queryToBlock(survey, query({ group_by: ["gender"], share: { part: [] } }))).toBe(null);
    expect(queryToBlock(survey, query({ group_by: ["gender"], share: null }))).toEqual({ id: "share:-:gender:-", agg: "mean" });
    expect(queryToBlock(survey, query({ group_by: ["gender"], limit: 1 }))).toBe(null);
  });
});
