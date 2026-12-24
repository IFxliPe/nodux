import { describe, expect, it } from "vitest";
import type { Notice } from "@/lib/api/exploreTypes";
import { appMessages } from "./index";
import { NOTICE_CODES, noticeText } from "./notices";

const en = appMessages.en;

function slots(text: string): string[] {
  return [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
}

const SLOTS: Record<(typeof NOTICE_CODES)[number], string[]> = {
  column_unnamed: ["name", "position"],
  column_renamed: ["name", "position", "raw"],
  cells_truncated: ["count", "max"],
  uncached_formulas: ["count"],
  excel_errors: ["count"],
  title_rows_skipped: ["count"],
  total_rows_dropped: ["count"],
  empty_columns_dropped: ["count"],
  join_renamed: ["column", "name"],
};

describe("noticeText", () => {
  it("noticeText accepts a plain string", () => {
    expect(noticeText(en, "es", "Old sentence")).toBe("Old sentence");
  });

  it("en uses the backend message", () => {
    const notice: Notice = { code: "title_rows_skipped", params: { count: 2 }, message: "2 row(s) above the header were skipped (titles or notes)." };
    expect(noticeText(en, "en", notice)).toBe(notice.message);
  });

  it("es/fr fill every code", () => {
    for (const locale of ["es", "fr"] as const) {
      const t = appMessages[locale];
      for (const code of NOTICE_CODES) {
        const template = t.notices[code];
        expect(slots(template), `${locale}.${code}`).toEqual(SLOTS[code]);
        const params = Object.fromEntries(SLOTS[code].map((s) => [s, s === "raw" || s === "name" ? "x" : 1234]));
        const text = noticeText(t, locale, { code, params, message: "English" });
        expect(text).not.toMatch(/\{\w+\}/);
        expect(text).not.toBe("English");
      }
    }
  });

  it("es/fr format counts with the locale separators", () => {
    const notice: Notice = { code: "total_rows_dropped", params: { count: 1234 }, message: "x" };
    expect(noticeText(appMessages.es, "es", notice)).toContain("1.234");
    expect(noticeText(appMessages.fr, "fr", notice)).toContain("1\u202F234");
  });

  it("unknown code falls back to message", () => {
    const notice: Notice = { code: "brand_new", params: {}, message: "Backend sentence." };
    expect(noticeText(appMessages.fr, "fr", notice)).toBe("Backend sentence.");
  });
});
