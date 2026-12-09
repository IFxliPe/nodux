import { describe, expect, it } from "vitest";

import { reportFilename, tableForm } from "./client";

describe("reportFilename", () => {
  it("reads the plain file name the backend sends", () => {
    expect(reportFilename('attachment; filename="sales-2025-summary.csv"')).toBe(
      "sales-2025-summary.csv",
    );
  });

  it("falls back when the header is missing or unexpected", () => {
    expect(reportFilename(null)).toBe("nexus-bi-summary.csv");
    expect(reportFilename("attachment")).toBe("nexus-bi-summary.csv");
    expect(reportFilename('attachment; filename="../x/evil.csv"')).toBe("nexus-bi-summary.csv");
  });
});

describe("tableForm", () => {
  const file = new File(["a,b\n1,2"], "t.csv", { type: "text/csv" });

  it("sends only the file when no option is set", () => {
    const form = tableForm(file, {});
    expect([...form.keys()]).toEqual(["file"]);
  });

  it("sends sheet, overrides and filters as form fields", () => {
    const form = tableForm(file, {
      sheet: "Data",
      overrides: { age: "category" },
      filters: [{ column: "country", op: "eq", value: "Germany" }],
    });
    expect(form.get("sheet")).toBe("Data");
    expect(JSON.parse(form.get("overrides") as string)).toEqual({ age: "category" });
    expect(JSON.parse(form.get("filters") as string)).toEqual([
      { column: "country", op: "eq", value: "Germany" },
    ]);
  });

  it("omits empty overrides and filters", () => {
    const form = tableForm(file, { sheet: null, overrides: {}, filters: [] });
    expect([...form.keys()]).toEqual(["file"]);
  });
});
