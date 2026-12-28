import { describe, expect, it } from "vitest";

import { exampleQuestions } from "./examples";
import { column, SURVEY_COLUMNS } from "./testColumns";

describe("exampleQuestions", () => {
  it("writes four questions with the file's own column names", () => {
    const questions = exampleQuestions(SURVEY_COLUMNS, "en");
    expect(questions).toEqual([
      "average age by gender",
      "percentage of rows by country",
      "sum of monthly_spend per month",
      "top 5 gender by average satisfaction",
    ]);
  });

  it("skips the monthly question without a time column", () => {
    const cols = SURVEY_COLUMNS.filter((c) => c.role !== "time");
    expect(exampleQuestions(cols, "en").some((q) => q.includes("per month"))).toBe(false);
  });

  it("returns nothing without measures and dimensions", () => {
    expect(exampleQuestions([column("comment", "text", "free_text")], "en")).toEqual([]);
  });

  it("works with dimensions only", () => {
    expect(exampleQuestions([column("country", "category", "dimension")], "en")).toEqual([
      "percentage of rows by country",
      "how many rows by country",
    ]);
  });
});

/**
 * Aggregation and share keywords per language, copied from docs/ASK.md "Keywords".
 * Every example must use one, or the parser sends the user to the builder.
 */
const AGG_KEYWORDS: Record<"en" | "es" | "fr", string[]> = {
  en: ["how many", "count", "number of", "sum", "total", "average", "mean", "avg", "median", "minimum", "maximum", "percentage"],
  es: ["cuántos", "cuántas", "número de", "suma", "total", "promedio", "media", "mediana", "mínimo", "máximo", "porcentaje"],
  fr: ["combien", "nombre de", "somme", "moyenne", "moyen", "médiane", "minimum", "maximum", "pourcentage"],
};

describe("exampleQuestions in Spanish and French", () => {
  it("writes Spanish questions the parser understands", () => {
    expect(exampleQuestions(SURVEY_COLUMNS, "es")).toEqual([
      "promedio de age por gender",
      "porcentaje de filas por country",
      "suma de monthly_spend por mes",
      "los 5 mejores gender por promedio de satisfaction",
    ]);
  });

  it("writes French questions the parser understands", () => {
    expect(exampleQuestions(SURVEY_COLUMNS, "fr")).toEqual([
      "moyenne de age par gender",
      "pourcentage de lignes par country",
      "somme de monthly_spend par mois",
      "les 5 meilleurs gender par moyenne de satisfaction",
    ]);
  });

  it("every example has an aggregation keyword of its language", () => {
    const measureOnly = [column("age", "integer", "measure")];
    for (const locale of ["en", "es", "fr"] as const) {
      const questions = [...exampleQuestions(SURVEY_COLUMNS, locale), ...exampleQuestions(measureOnly, locale)];
      expect(questions.length).toBeGreaterThan(0);
      for (const q of questions) {
        expect(AGG_KEYWORDS[locale].some((k) => q.includes(k)), q).toBe(true);
      }
    }
  });
});
