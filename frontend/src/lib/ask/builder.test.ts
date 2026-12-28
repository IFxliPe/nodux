import { describe, expect, it } from "vitest";

import { aggsFor, asShare, emptyBuilder, fromDraft, groupableColumns, toQuery } from "./builder";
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

describe("a percentage", () => {
  const app = { column: "channel", op: "eq" as const, value: "app" };
  const blank = { column: "", op: "eq" as const, value: "" };
  const start = { ...emptyBuilder(), agg: "count" as const, share: { part: [] } };
  const missing = (state: Parameters<typeof toQuery>[0]) => {
    const outcome = toQuery(state, SURVEY_COLUMNS);
    return "missing" in outcome ? outcome.missing : null;
  };

  it("is of rows, a sum or different values", () => {
    expect(aggsFor(byName("satisfaction"), true)).toEqual(["count", "sum", "distinct"]);
    expect(aggsFor(byName("country"), true)).toEqual(["count", "distinct"]);
  });

  it("drops an average, and counts rows when nothing was chosen", () => {
    expect(asShare({ ...emptyBuilder(), agg: "mean", column: "nps" }, true)).toMatchObject({ agg: null, share: { part: [] } });
    expect(asShare(emptyBuilder(), true)).toMatchObject({ agg: "count", share: { part: [] } });
    expect(asShare({ ...start, share: { part: [app] } }, false).share).toBeNull();
  });

  it("needs a part or one group", () => {
    expect(missing(start)).toEqual(["a group or a part"]);
    expect(missing({ ...start, group_by: ["country"] })).toBeNull();
    expect(missing({ ...start, group_by: ["country", "gender"] })).toEqual(["one group only, or a part"]);
    expect(missing({ ...start, group_by: ["country", "gender"], share: { part: [app] } })).toBeNull();
    expect(missing({ ...start, agg: "distinct", column: "country", group_by: ["gender"] })).toEqual(["a part"]);
    expect(missing({ ...start, group_by: ["channel"], share: { part: [app] } })).toEqual(["a part on another column"]);
    expect(missing({ ...start, share: { part: [blank] } })).toEqual(["a group or a part"]);
  });

  it("waits for the value of a part: without it, the answer would be another percentage", () => {
    const half = { ...app, value: "" };
    const open = { column: "age", op: "between" as const, value: ["20", ""] };
    const value = ["a value for the part"];
    expect(missing({ ...start, group_by: ["country"], share: { part: [half] } })).toEqual(value);
    expect(missing({ ...start, share: { part: [app, open] } })).toEqual(value);
    expect(missing({ ...start, group_by: ["country"], share: { part: [app, blank] } })).toBeNull();
  });

  it("sends the part as it sends filters, and no share otherwise", () => {
    const several = { column: "country", op: "in" as const, value: "Colombia, Germany" };
    const outcome = toQuery({ ...start, share: { part: [several, blank] } }, SURVEY_COLUMNS);
    expect("query" in outcome && outcome.query.share).toEqual({
      part: [{ column: "country", op: "in", value: ["Colombia", "Germany"] }],
    });
    // an API older than v0.19.0 refuses the field, even null
    const plain = toQuery({ ...emptyBuilder(), agg: "count" }, SURVEY_COLUMNS);
    expect("query" in plain && "share" in plain.query).toBe(false);
  });

  it("survives the draft of a question", () => {
    const draft = { ...start, group_by: ["country"], share: { part: [app] } };
    expect(fromDraft(draft)).toEqual(draft);
    expect(fromDraft(draft).share?.part[0]).not.toBe(app);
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
