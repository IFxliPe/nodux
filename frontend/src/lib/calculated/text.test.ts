import { describe, expect, it } from "vitest";

import type { NumericSummary } from "@/lib/api/exploreTypes";
import { appMessages } from "@/lib/i18n/app";

import { calculatedError, describeCalculated, divides, insertAt, parseEdges, proposeEdges, proposeName, quoteColumn } from "./text";

const { en, es, fr } = appMessages;

describe("quoteColumn", () => {
  it("puts a name in brackets and doubles a closing one", () => {
    expect(quoteColumn("unit price")).toBe("[unit price]");
    expect(quoteColumn("a]b")).toBe("[a]]b]");
  });
});

describe("insertAt", () => {
  it("replaces the selection and puts the caret after the piece", () => {
    expect(insertAt("a + b", 4, 5, "[c]")).toEqual({ text: "a + [c]", caret: 7 });
    expect(insertAt("", 0, 0, "[c]")).toEqual({ text: "[c]", caret: 3 });
    expect(insertAt("a*", 0, 0, "[c]")).toEqual({ text: "[c]a*", caret: 3 });
  });
});

describe("divides", () => {
  it("looks at the signs, not at the column names", () => {
    expect(divides("a/b")).toBe(true);
    expect(divides("a ÷ 2")).toBe(true);
    expect(divides("[cost/unit]*2")).toBe(false);
    expect(divides("[a]]/b]*2")).toBe(false);
    expect(divides("[a]]b]/2")).toBe(true);
  });
});

describe("parseEdges", () => {
  it.each([
    ["18; 30; 45", ["18", "30", "45"]],
    ["18, 30, 45", ["18", "30", "45"]],
    ["18;30", ["18", "30"]],
    ["18 30", ["18", "30"]],
    ["1,5; 2,5", ["1.5", "2.5"]],
    ["-1.5; 0; ", ["-1.5", "0"]],
    ["−2; 3", ["-2", "3"]],
    ["30, 18", ["30", "18"]],
  ])("%s", (text, edges) => {
    expect(parseEdges(text)).toEqual(edges);
  });

  it.each(["a", "", " ; ", "18; x", "1e3", "1.2.3", "18,30,45"])("refuses %j", (text) => {
    expect(parseEdges(text)).toBeNull();
  });
});

describe("proposeEdges", () => {
  const numeric = (p25: number | null, median: number | null, p75: number | null): NumericSummary => ({
    min: 0, max: 9, mean: 1, median, std: 1, p25, p75, outliers: 0, histogram: [],
  });

  it("uses the quartiles, rounded and distinct", () => {
    expect(proposeEdges(numeric(1.25, 2.004, 3.456))).toEqual(["1.25", "2", "3.46"]);
    expect(proposeEdges(numeric(1, 1.001, 3))).toEqual(["1", "3"]);
    expect(proposeEdges(numeric(null, null, null))).toEqual([]);
  });
});

describe("proposeName", () => {
  it("avoids the names of the table, in any case", () => {
    expect(proposeName("weekday", [])).toBe("weekday");
    expect(proposeName("weekday", ["Weekday"])).toBe("weekday 2");
    expect(proposeName("weekday", ["weekday", "weekday 2"])).toBe("weekday 3");
  });

  it("stays inside the rules for names", () => {
    expect(proposeName("a[b]: c", [])).toBe("ab c");
    expect(proposeName("x".repeat(80), ["x".repeat(60)])).toBe(`${"x".repeat(58)} 2`);
  });
});

describe("describeCalculated", () => {
  it("says what a column is made of", () => {
    expect(describeCalculated(en, { type: "formula", name: "r", formula: "a*b" })).toBe("a*b");
    const part = { type: "date_part", name: "w", column: "order_date", part: "weekday", locale: "en" } as const;
    expect(describeCalculated(en, part)).toBe("Weekday of order_date");
    expect(describeCalculated(es, part)).toBe("Día de la semana de order_date");
    const ranges = { type: "ranges", name: "s", column: "age", edges: ["18", "30"] } as const;
    expect(describeCalculated(en, { ...ranges, edges: [...ranges.edges] })).toBe("Ranges of age: 18; 30");
  });
});

describe("calculatedError", () => {
  const details = (column: string, reason: string, value?: string) => [
    { field: "column", message: column },
    { field: "reason", message: reason },
    ...(value === undefined ? [] : [{ field: "value", message: value }]),
  ];

  it("names the column and what is wrong with it", () => {
    expect(calculatedError(en, details("margin", "unknown_column", "revenue"))).toBe(
      "margin: there is no column revenue.",
    );
    expect(calculatedError(en, details("x", "syntax", "4"))).toBe("The formula can't be read at character 4.");
    expect(calculatedError(en, details("x", "too_long"))).toContain("50 operations");
    expect(calculatedError(es, details("revenue", "not_a_number", "quantity"))).toContain("quantity");
  });

  it("answers null for a reason it does not know", () => {
    expect(calculatedError(en, details("x", "new_reason"))).toBeNull();
    expect(calculatedError(en, details("x", "toString"))).toBeNull();
    expect(calculatedError(en, null)).toBeNull();
    expect(calculatedError(en, [])).toBeNull();
  });

  it("has a sentence for every reason of the API in each language", () => {
    const reasons = [
      "shape", "too_many", "bad_name", "name_taken", "unknown_column", "not_a_number", "not_a_date", "no_time",
      "syntax", "too_long", "no_column", "bad_edges", "too_coarse",
    ];
    for (const t of [en, es, fr]) {
      expect(Object.keys(t.calculated.reasons).sort()).toEqual([...reasons].sort());
      for (const reason of reasons) expect(calculatedError(t, details("c", reason, "v"))).not.toMatch(/[{}]/);
    }
  });
});
