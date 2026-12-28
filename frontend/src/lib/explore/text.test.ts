import { describe, expect, it } from "vitest";

import type { ColumnProfile, GenericInsight } from "@/lib/api/exploreTypes";

import { appMessages } from "@/lib/i18n/app";

import {
  columnWarningLabel,
  derivedText,
  completenessText,
  describeExploreInsight as describeWith,
  describeLimitation as limitationWith,
  kindLabel,
  readingLabel,
  readingNotes,
} from "./text";

const describeExploreInsight = (i: GenericInsight) => describeWith(i, appMessages.en, "en");
const describeLimitation = (i: GenericInsight) => limitationWith(i, appMessages.en, "en");

describe("describeExploreInsight", () => {
  it("names both columns and the coefficient of an association", () => {
    expect(
      describeExploreInsight({
        code: "strong_association",
        params: { a: "nps", b: "satisfaction", method: "spearman", value: 0.81 },
      }),
    ).toMatch(/nps.*satisfaction.*0\.81/);
  });

  it("never claims causation", () => {
    const text = describeExploreInsight({
      code: "strong_association",
      params: { a: "x", b: "y", method: "spearman", value: 0.9 },
    });
    expect(text).toMatch(/associated/);
    expect(text).not.toMatch(/cause/i);
  });

  it("describes every known code without a raw code or NaN", () => {
    const cases: GenericInsight[] = [
      { code: "dominant_category", params: { column: "country", value: "Germany", share_pct: 62.5 } },
      { code: "outliers", params: { column: "age", outliers: 4, share_pct: 0.7 } },
      { code: "high_missing", params: { column: "comment", missing_pct: 41.2 } },
      { code: "period_change", params: { column: "date", from: "2026-01", to: "2026-02", change_pct: -12.5 } },
    ];
    for (const insight of cases) {
      const text = describeExploreInsight(insight);
      expect(text).not.toMatch(/NaN|undefined|_/);
    }
  });

  it("falls back to a generic sentence for unknown codes", () => {
    expect(describeExploreInsight({ code: "mystery", params: {} })).toBeTypeOf("string");
  });

  it("renders a null number as a dash, never NaN", () => {
    expect(
      describeExploreInsight({ code: "high_missing", params: { column: "c", missing_pct: null } }),
    ).not.toMatch(/NaN/);
  });
});

describe("describeLimitation", () => {
  it("explains the known limitations", () => {
    expect(describeLimitation({ code: "no_rows_after_filters", params: {} })).toMatch(/no rows/i);
    expect(describeLimitation({ code: "small_sample", params: { rows: 12 } })).toMatch(/12/);
    expect(describeLimitation({ code: "ambiguous_dates", params: { column: "when" } })).toMatch(/when/);
  });

  it("falls back for unknown codes", () => {
    expect(describeLimitation({ code: "mystery", params: {} })).toBeTypeOf("string");
  });
});

describe("labels", () => {
  it("gives readable labels for warnings and kinds", () => {
    expect(columnWarningLabel(appMessages.en, "mixed_types")).not.toBe("mixed_types");
    expect(columnWarningLabel(appMessages.en, "brand_new")).toBe("brand_new");
    expect(kindLabel(appMessages.en, "number")).toBe("Number");
  });
  it("translates kinds and warnings", () => {
    expect(kindLabel(appMessages.es, "date")).toBe("Fecha");
    const fr = columnWarningLabel(appMessages.fr, "high_missing");
    expect(fr).not.toBe("");
    expect(fr).not.toBe(columnWarningLabel(appMessages.en, "high_missing"));
    expect(columnWarningLabel(appMessages.fr, "brand_new")).toBe("brand_new");
  });
});

describe("explorer sentences in Spanish and French", () => {
  const all: GenericInsight[] = [
    { code: "strong_association", params: { a: "nps", b: "satisfaction", method: "cramers_v", value: 0.81 } },
    { code: "dominant_category", params: { column: "country", value: "Germany", share_pct: 62.5 } },
    { code: "outliers", params: { column: "age", outliers: 1234, share_pct: 0.7 } },
    { code: "high_missing", params: { column: "comment", missing_pct: 41.2 } },
    { code: "period_change", params: { column: "date", from: "2026-01", to: "2026-02", change_pct: -12.5 } },
    { code: "mystery", params: {} },
  ];
  const limits: GenericInsight[] = [
    { code: "no_rows_after_filters", params: {} },
    { code: "small_sample", params: { rows: 1200 } },
    { code: "ambiguous_dates", params: { column: "when" } },
    { code: "mystery", params: {} },
  ];

  it("every insight code has its own es and fr sentence, figures in the locale", () => {
    for (const locale of ["es", "fr"] as const) {
      for (const insight of all) {
        const local = describeWith(insight, appMessages[locale], locale);
        expect(local).not.toBe(describeWith(insight, appMessages.en, "en"));
        expect(local).not.toMatch(/NaN|undefined|\{\w+\}/);
      }
    }
    expect(describeWith(all[0], appMessages.es, "es")).toContain("0,81");
    expect(describeWith(all[2], appMessages.es, "es")).toContain("1.234");
    expect(describeWith(all[1], appMessages.fr, "fr")).toContain("62,5\u202f%");
    expect(describeWith(all[4], appMessages.es, "es")).toContain("12,5\u00a0%");
  });

  it("every limitation has its own es and fr sentence", () => {
    for (const locale of ["es", "fr"] as const) {
      for (const insight of limits) {
        const local = limitationWith(insight, appMessages[locale], locale);
        expect(local).not.toBe(limitationWith(insight, appMessages.en, "en"));
        expect(local).not.toMatch(/\{\w+\}/);
      }
    }
    expect(limitationWith(limits[1], appMessages.es, "es")).toContain("1.200");
  });

  it("never translates column names or values", () => {
    expect(describeWith(all[1], appMessages.es, "es")).toContain('"Germany"');
    expect(describeWith(all[1], appMessages.fr, "fr")).toContain("country");
  });
});

describe("completenessText", () => {
  const overview = { rows: 600, columns: 11, completeness_pct: 95.8, duplicate_rows: 0, kinds: {} };
  it("shows a dash when there are no rows", () => {
    expect(completenessText({ ...overview, rows: 0, completeness_pct: 0 }, "es")).toBe("—");
    expect(completenessText({ ...overview, rows: 0, completeness_pct: 0 }, "en")).toBe("—");
  });
  it("formats the percent in the locale", () => {
    expect(completenessText(overview, "es")).toBe("95,8\u00a0%");
    expect(completenessText(overview, "en")).toBe("95.8%");
  });
});

describe("derivedText", () => {
  it("derivedText bracket/code in en, es, fr keeps the column name", () => {
    expect(derivedText(appMessages.en, { column: "Âge", relation: "bracket" })).toBe(
      "Looks like brackets of Âge; not compared with it.",
    );
    expect(derivedText(appMessages.en, { column: "Pays", relation: "code" })).toBe(
      "Codes for Pays; the analysis uses Pays.",
    );
    for (const locale of ["es", "fr"] as const) {
      for (const relation of ["bracket", "code"] as const) {
        const text = derivedText(appMessages[locale], { column: "Âge", relation });
        expect(text).toContain("Âge");
        expect(text).not.toBe(derivedText(appMessages.en, { column: "Âge", relation }));
      }
    }
  });
});

describe("readingLabel", () => {
  it("has a sentence for every note of the API in each language", () => {
    const codes = ["code", "year", "month", "zone_dropped", "no_answer_words"];
    for (const t of Object.values(appMessages)) {
      expect(Object.keys(t.reading).sort()).toEqual([...codes].sort());
      expect(new Set(codes.map((code) => readingLabel(t, code))).size).toBe(codes.length);
    }
    expect(readingLabel(appMessages.en, "code")).toBe("Read as a code: counted and compared, never averaged.");
    expect(readingLabel(appMessages.es, "year")).toBe("Leída como años.");
  });

  it("says nothing for a note it does not know", () => {
    expect(readingLabel(appMessages.en, "quarter")).toBeNull();
    expect(readingLabel(appMessages.en, "toString")).toBeNull();
  });

  it("gives no line for a profile of an older backend", () => {
    expect(readingNotes(appMessages.en, { name: "a" } as ColumnProfile)).toEqual([]);
    const column = { name: "a", reading: ["year", "new_rule", "no_answer_words"] } as unknown as ColumnProfile;
    expect(readingNotes(appMessages.fr, column)).toHaveLength(2);
  });
});
