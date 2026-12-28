import { describe, expect, it } from "vitest";

import { isQueryResponse, type AskQuery, type QueryResponse, type ReadAs } from "@/lib/api/askTypes";
import { appMessages } from "@/lib/i18n/app";

import {
  answerHeaders,
  describeQuery,
  formatValue,
  isShare,
  missingLabel,
  otherAgg,
  readAsLines,
  rowsMissingText,
  shareOf,
  shareShort,
  valueName,
} from "./describe";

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

const WOMEN = { column: "gender", op: "eq", value: "female" } as const;
const GERMANY = { column: "country", op: "eq", value: "Germany" } as const;
const ELECTRONICS = { column: "category", op: "eq", value: "Electronics" } as const;
const units = { agg: "sum", column: "quantity" } as const;
const orders = { agg: "distinct", column: "order_id" } as const;
const women = query({ share: { part: [WOMEN] } });

describe("percentages", () => {
  it("English sentences are the backend's (backend/tests/test_ask_share.py)", () => {
    const en = appMessages.en;
    expect(describeQuery({ ...women, filters: [GERMANY] }, en)).toBe(
      "Percentage of rows where gender is female, among rows where country is Germany",
    );
    expect(describeQuery(query({ measure: units, group_by: ["category"], share: { part: [] } }), en)).toBe(
      "Percentage of the sum of quantity, by category, top 10",
    );
    expect(describeQuery({ ...women, group_by: ["country"] }, en)).toBe(
      "Percentage of rows where gender is female, by country, top 10",
    );
    expect(describeQuery({ ...women, group_by: ["submitted_at"], time_grain: "month" }, en)).toBe(
      "Percentage of rows where gender is female, per month of submitted_at",
    );
    expect(describeQuery({ ...women, group_by: ["year"], time_grain: "year" }, en)).toBe(
      "Percentage of rows where gender is female, per year",
    );
    expect(
      describeQuery(query({ group_by: ["channel"], filters: [GERMANY], sort: "asc", limit: 3, share: { part: [] } }), en),
    ).toBe("Percentage of rows, by channel, among rows where country is Germany, bottom 3");
    expect(describeQuery(query({ measure: orders, share: { part: [ELECTRONICS] } }), en)).toBe(
      "Percentage of distinct values of order_id where category is Electronics",
    );
  });

  it("Spanish and French", () => {
    const both = { ...women, group_by: ["channel"], filters: [GERMANY] };
    expect(describeQuery(both, appMessages.es)).toBe(
      "Porcentaje de filas donde gender es female, por channel, entre las filas donde country es Germany, 10 primeros",
    );
    expect(describeQuery(both, appMessages.fr)).toBe(
      "Pourcentage de lignes où gender est female, par channel, parmi les lignes où country est Germany, 10 premiers",
    );
    const split = query({ measure: units, group_by: ["category"], share: { part: [] } });
    expect(describeQuery(split, appMessages.es)).toBe("Porcentaje de la suma de quantity, por category, 10 primeros");
  });

  it("a query with no share, or from an older API, is no percentage", () => {
    expect(isShare(women)).toBe(true);
    expect(isShare({ ...women, share: null })).toBe(false);
    expect(isShare(meanByCountry)).toBe(false);
    expect(isShare(null)).toBe(false);
  });

  it("formats a percentage with one decimal and other values as before", () => {
    expect(formatValue(47.9452, women, "en")).toBe("47.9%");
    expect(formatValue(47.9452, women, "es")).toBe("47,9\u00a0%");
    expect(formatValue(null, women, "en")).toBe("—");
    expect(formatValue(3.7671, meanByCountry, "en")).toBe("3.77");
  });

  it("says the two numbers behind it", () => {
    const en = appMessages.en;
    expect(shareOf([35, 73, 47.9452], women, en, "en")).toBe("35 of the 73 rows");
    expect(shareOf(["Electronics", 411, 1629, 25.2302], query({ measure: units, share: { part: [] } }), en, "en")).toBe(
      "411 of 1,629 (sum of quantity)",
    );
    expect(shareOf([159, 400, 39.75], query({ measure: orders, share: { part: [ELECTRONICS] } }), en, "en")).toBe(
      "159 of the 400 values of order_id",
    );
    expect(shareOf([35, 73, 47.9452], women, appMessages.es, "es")).toBe("35 de las 73 filas");
    expect(shareShort(["Mexico", 34, 54, 62.963], women, "en")).toBe("34 / 54");
    expect(shareShort(["x", 10.5, 1629.25, 0.6], query({ measure: units, share: { part: [] } }), "es")).toBe("10,5 / 1.629,25");
  });

  it("names the columns of the rows it leaves out", () => {
    const asked = { ...women, group_by: ["country"] };
    expect(rowsMissingText(38, asked, appMessages.en, "en")).toBe("Rows left out (no value in gender or country): 38");
    expect(rowsMissingText(1234, { ...asked, group_by: ["country", "channel"] }, appMessages.es, "es")).toBe(
      "Filas que no cuentan (sin valor en gender, country o channel): 1.234",
    );
    expect(rowsMissingText(0, asked, appMessages.en, "en")).toBeNull();
    expect(rowsMissingText(undefined, meanByCountry, appMessages.en, "en")).toBeNull();
  });
});

describe("names of the value", () => {
  it("speak the app language for every answer", () => {
    expect(valueName(meanByCountry, appMessages.en)).toBe("Average of satisfaction");
    expect(valueName(meanByCountry, appMessages.es)).toBe("Promedio de satisfaction");
    expect(valueName(countColombia, appMessages.fr)).toBe("Nombre de lignes");
    expect(valueName(women, appMessages.es)).toBe("Porcentaje");
    expect(answerHeaders(meanByCountry, appMessages.es)).toEqual(["country", "Promedio de satisfaction"]);
    expect(answerHeaders({ ...women, group_by: ["country"] }, appMessages.fr)).toEqual([
      "country",
      "Partie",
      "Sur",
      "Pourcentage",
    ]);
  });
});

describe("missingLabel", () => {
  it("translates the builder's missing items and keeps unknown ones", () => {
    expect(missingLabel(appMessages.en, "time grain")).toBe("time grain");
    expect(missingLabel(appMessages.es, "aggregation")).toBe("agregación");
    expect(missingLabel(appMessages.fr, "something new")).toBe("something new");
  });
});

function response(readAs: ReadAs[] | undefined, asked: AskQuery | null = meanByCountry): QueryResponse {
  return {
    status: asked ? "answered" : "needs_builder",
    query: asked,
    draft: { agg: null, column: null, group_by: [], time_grain: null, filters: [], sort: null, limit: null },
    interpretation: asked ? "Average of satisfaction by country, top 10" : null,
    confidence: 1,
    language: "en",
    recognised: [],
    unknown: [],
    result: asked ? { columns: ["country", "value"], rows: [["Germany", 3.77]], rows_used: 600 } : null,
    chart_hint: asked ? "bar" : null,
    ...(readAs ? { read_as: readAs } : {}),
  };
}

const ALL_CODES: ReadAs[] = [
  { code: "agg", words: "", value: "mean" },
  { code: "column", words: "gasto", value: "monthly_spend" },
  { code: "label", words: "women", value: "female" },
  { code: "month", words: "march", value: "2025-03" },
  { code: "age", words: "over 40", value: "age" },
];

describe("readAsLines", () => {
  it("writes one line per assumption, the average or total last", () => {
    expect(readAsLines(response(ALL_CODES), appMessages.en, "en")).toEqual([
      "“gasto” read as monthly_spend.",
      "“women” read as female.",
      "“march” read as Mar 2025.",
      "“over 40” read as age.",
      "No “average” or “total” in the question: average used.",
    ]);
    expect(readAsLines(response(ALL_CODES), appMessages.es, "es")).toEqual([
      "«gasto» leído como monthly_spend.",
      "«women» leído como female.",
      "«march» leído como mar 2025.",
      "«over 40» leído como age.",
      "La pregunta no dice «promedio» ni «total»: se usó el promedio.",
    ]);
    expect(readAsLines(response(ALL_CODES), appMessages.fr, "fr")).toEqual([
      "«\u202fgasto\u202f» lu comme monthly_spend.",
      "«\u202fwomen\u202f» lu comme female.",
      "«\u202fmarch\u202f» lu comme mars 2025.",
      "«\u202fover 40\u202f» lu comme age.",
      "La question ne dit ni «\u202fmoyenne\u202f» ni «\u202ftotal\u202f»\u202f: moyenne utilisée.",
    ]);
  });

  it("says total for a sum", () => {
    const sum = response([{ code: "agg", words: "", value: "sum" }]);
    expect(readAsLines(sum, appMessages.en, "en")).toEqual(["No “average” or “total” in the question: total used."]);
    expect(readAsLines(sum, appMessages.es, "es")).toEqual([
      "La pregunta no dice «promedio» ni «total»: se usó el total.",
    ]);
  });

  it("gives no line for a code it does not know, nor for a backend older than v0.18.0", () => {
    expect(readAsLines(response([{ code: "constructor", words: "x", value: "y" }]), appMessages.en, "en")).toEqual([]);
    expect(readAsLines(response(undefined), appMessages.en, "en")).toEqual([]);
  });

  it("says it once when a word comes twice", () => {
    const twice: ReadAs = { code: "column", words: "gasto", value: "monthly_spend" };
    expect(readAsLines(response([twice, twice]), appMessages.en, "en")).toHaveLength(1);
  });

  it("keeps a column name with braces or dollars as it is written", () => {
    const odd = response([{ code: "column", words: "price", value: "price {value} $&" }]);
    expect(readAsLines(odd, appMessages.en, "en")).toEqual(["“price” read as price {value} $&."]);
  });
});

describe("otherAgg", () => {
  const assumed: ReadAs[] = [{ code: "agg", words: "", value: "mean" }];

  it("offers the same query with the other aggregation", () => {
    const total = otherAgg(response(assumed));
    expect(total).toEqual({ ...meanByCountry, measure: { agg: "sum", column: "satisfaction" } });
    expect(otherAgg(response([{ code: "agg", words: "", value: "sum" }], total))).toEqual(meanByCountry);
  });

  it("is null when the question said it, or gave no answer", () => {
    expect(otherAgg(response([]))).toBeNull();
    expect(otherAgg(response(undefined))).toBeNull();
    expect(otherAgg(response(assumed, null))).toBeNull();
    expect(otherAgg(response(assumed, countColombia))).toBeNull();
  });
});

describe("isQueryResponse", () => {
  it("accepts an answer with and without read_as", () => {
    expect(isQueryResponse(response(ALL_CODES))).toBe(true);
    expect(isQueryResponse(response(undefined))).toBe(true);
    expect(isQueryResponse(response(undefined, null))).toBe(true);
    expect(isQueryResponse({ ...response([]), read_as: "price" })).toBe(false);
  });
});
