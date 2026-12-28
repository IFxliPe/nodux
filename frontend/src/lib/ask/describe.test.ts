import { describe, expect, it } from "vitest";

import type { AskQuery } from "@/lib/api/askTypes";
import { appMessages } from "@/lib/i18n/app";

import { describeQuery, missingLabel } from "./describe";

function query(partial: Partial<AskQuery>): AskQuery {
  return {
    measure: { agg: "count", column: null },
    group_by: [],
    time_grain: null,
    filters: [],
    sort: null,
    limit: null,
    ...partial,
  };
}

const meanByCountry = query({ measure: { agg: "mean", column: "satisfaction" }, group_by: ["country"] });
const countColombia = query({ filters: [{ column: "country", op: "eq", value: "Colombia" }] });
const sumPerMonth = query({
  measure: { agg: "sum", column: "monthly_spend" },
  group_by: ["submitted_at"],
  time_grain: "month",
});

describe("describeQuery", () => {
  it("English matches the backend sentences in docs/ASK.md", () => {
    const en = appMessages.en;
    expect(describeQuery(meanByCountry, en)).toBe("Average of satisfaction by country, top 10");
    expect(describeQuery(countColombia, en)).toBe("Number of rows where country is Colombia");
    expect(describeQuery(sumPerMonth, en)).toBe("Sum of monthly_spend per month of submitted_at");
    expect(describeQuery({ ...meanByCountry, sort: "asc", limit: 3 }, en)).toBe(
      "Average of satisfaction by country, bottom 3",
    );
  });

  it("Spanish and French sentences keep column names and values as written", () => {
    expect(describeQuery(meanByCountry, appMessages.es)).toBe("Promedio de satisfaction por country, 10 primeros");
    expect(describeQuery(countColombia, appMessages.es)).toBe("Número de filas donde country es Colombia");
    expect(describeQuery(sumPerMonth, appMessages.fr)).toBe("Somme de monthly_spend par mois de submitted_at");
    expect(
      describeQuery(
        query({
          group_by: ["channel", "country"],
          filters: [
            { column: "age", op: "between", value: [18, 30] },
            { column: "nps", op: "gte", value: 7 },
          ],
        }),
        appMessages.fr,
      ),
    ).toBe("Nombre de lignes par channel et country où age entre 18 et 30 et nps >= 7, 10 premiers");
  });
});

describe("describeQuery on a column that is a period", () => {
  const byYear = query({ measure: { agg: "mean", column: "lifeExp" }, group_by: ["year"], time_grain: "year" });

  it("does not repeat the word, as the backend", () => {
    expect(describeQuery(byYear, appMessages.en)).toBe("Average of lifeExp per year");
    expect(describeQuery(byYear, appMessages.es)).toBe("Promedio de lifeExp por año");
    expect(describeQuery({ ...byYear, group_by: ["Año"] }, appMessages.es)).toBe("Promedio de lifeExp por año");
    expect(describeQuery({ ...byYear, group_by: ["release_year"] }, appMessages.fr)).toBe(
      "Moyenne de lifeExp par année de release_year",
    );
  });
});

describe("missingLabel", () => {
  it("translates the builder's missing items and keeps unknown ones", () => {
    expect(missingLabel(appMessages.en, "time grain")).toBe("time grain");
    expect(missingLabel(appMessages.es, "aggregation")).toBe("agregación");
    expect(missingLabel(appMessages.fr, "something new")).toBe("something new");
  });
});
