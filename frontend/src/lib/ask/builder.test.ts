import { describe, expect, it } from "vitest";

import { aggsFor, emptyBuilder, fromDraft, groupableColumns, toQuery } from "./builder";
import { SURVEY_COLUMNS } from "./testColumns";

const byName = (name: string) => SURVEY_COLUMNS.find((c) => c.name === name);

describe("aggsFor", () => {
  it("offers every aggregation for a numeric column", () => {
    expect(aggsFor(byName("satisfaction"))).toEqual([
      "count",
      "sum",
      "mean",
      "median",
      "min",
      "max",
      "distinct",
    ]);
  });

  it("offers only count and distinct for a category", () => {
    expect(aggsFor(byName("country"))).toEqual(["count", "distinct"]);
  });
});

describe("groupableColumns", () => {
  it("keeps dimensions and time columns", () => {
    expect(groupableColumns(SURVEY_COLUMNS).map((c) => c.name)).toEqual([
      "submitted_at",
      "gender",
      "country",
      "channel",
      "subscribed",
    ]);
  });
});

describe("toQuery", () => {
  it("asks for an aggregation first", () => {
    expect(toQuery(emptyBuilder(), SURVEY_COLUMNS)).toEqual({ missing: ["aggregation"] });
  });

  it("asks for a column when the aggregation needs one", () => {
    expect(toQuery({ ...emptyBuilder(), agg: "sum" }, SURVEY_COLUMNS)).toEqual({
      missing: ["column"],
    });
  });

  it("asks for a time grain when grouping by a date", () => {
    const state = { ...emptyBuilder(), agg: "count" as const, group_by: ["submitted_at"] };
    expect(toQuery(state, SURVEY_COLUMNS)).toEqual({ missing: ["time grain"] });
  });

  it("builds a valid query and drops blank filters", () => {
    const state = {
      ...emptyBuilder(),
      agg: "mean" as const,
      column: "satisfaction",
      group_by: ["country"],
      filters: [
        { column: "channel", op: "eq" as const, value: "app" },
        { column: "", op: "eq" as const, value: "" },
      ],
      sort: "asc" as const,
      limit: 5,
    };
    expect(toQuery(state, SURVEY_COLUMNS)).toEqual({
      query: {
        measure: { agg: "mean", column: "satisfaction" },
        group_by: ["country"],
        time_grain: null,
        filters: [{ column: "channel", op: "eq", value: "app" }],
        sort: "asc",
        limit: 5,
      },
    });
  });

  it("sends an 'in' filter typed as text as a list of values", () => {
    const state = {
      ...emptyBuilder(),
      agg: "count" as const,
      filters: [{ column: "country", op: "in" as const, value: "Colombia, Germany" }],
    };
    const result = toQuery(state, SURVEY_COLUMNS);
    expect("query" in result && result.query.filters).toEqual([
      { column: "country", op: "in", value: ["Colombia", "Germany"] },
    ]);
  });

  it("sends no column for count and keeps a grain only with a date group", () => {
    const state = {
      ...emptyBuilder(),
      agg: "count" as const,
      column: "satisfaction",
      group_by: ["submitted_at"],
      time_grain: "month" as const,
    };
    const result = toQuery(state, SURVEY_COLUMNS);
    expect(result).toEqual({
      query: {
        measure: { agg: "count", column: null },
        group_by: ["submitted_at"],
        time_grain: "month",
        filters: [],
        sort: null,
        limit: null,
      },
    });
    const noDate = toQuery({ ...state, group_by: ["country"] }, SURVEY_COLUMNS);
    expect("query" in noDate && noDate.query.time_grain).toBe(null);
  });
});

describe("fromDraft", () => {
  it("keeps every understood part, filters included", () => {
    const state = fromDraft({
      agg: null,
      column: "satisfaction",
      group_by: ["country"],
      time_grain: null,
      filters: [{ column: "country", op: "eq", value: "Colombia" }],
      sort: null,
      limit: null,
    });
    expect(state.column).toBe("satisfaction");
    expect(state.group_by).toEqual(["country"]);
    expect(state.filters).toEqual([{ column: "country", op: "eq", value: "Colombia" }]);
  });
});
