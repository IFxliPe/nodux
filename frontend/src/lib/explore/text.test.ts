import { describe, expect, it } from "vitest";

import type { GenericInsight } from "@/lib/api/exploreTypes";

import { appMessages } from "@/lib/i18n/app";

import { columnWarningLabel, describeExploreInsight, describeLimitation, kindLabel } from "./text";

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
