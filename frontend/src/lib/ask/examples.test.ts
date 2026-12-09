import { describe, expect, it } from "vitest";

import { exampleQuestions } from "./examples";
import { column, SURVEY_COLUMNS } from "./testColumns";

describe("exampleQuestions", () => {
  it("writes four questions with the file's own column names", () => {
    const questions = exampleQuestions(SURVEY_COLUMNS);
    expect(questions).toEqual([
      "average age by gender",
      "how many rows by country",
      "sum of monthly_spend per month",
      "top 5 gender by average satisfaction",
    ]);
  });

  it("skips the monthly question without a time column", () => {
    const cols = SURVEY_COLUMNS.filter((c) => c.role !== "time");
    expect(exampleQuestions(cols).some((q) => q.includes("per month"))).toBe(false);
  });

  it("returns nothing without measures and dimensions", () => {
    expect(exampleQuestions([column("comment", "text", "free_text")])).toEqual([]);
  });

  it("works with dimensions only", () => {
    expect(exampleQuestions([column("country", "category", "dimension")])).toEqual([
      "how many rows by country",
    ]);
  });
});
