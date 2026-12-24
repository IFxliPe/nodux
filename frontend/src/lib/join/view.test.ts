import { describe, expect, it } from "vitest";

import type { JoinSuggestion, JoinSummary } from "@/lib/api/joinTypes";
import { appMessages } from "@/lib/i18n/app";

import { bannerParts, sharePercent, suggestionLabel } from "./view";

const suggestion: JoinSuggestion = {
  main_key: "country",
  lookup_key: "country",
  matched_rows: 559,
  main_rows: 600,
  match_share: "0.9317",
  lookup_unique: true,
};

const summary: JoinSummary = {
  main_key: "country",
  lookup_key: "country",
  lookup_filename: "nodux-countries-lookup-synthetic.csv",
  main_rows: 600,
  matched_rows: 559,
  match_share: "0.9317",
  unmatched_rows: 41,
  unmatched_examples: [{ value: "Canada", rows: 41 }],
  unused_lookup_rows: 1,
  added_columns: ["region", "main_language", "support_team", "market_tier"],
  renamed: {},
};

describe("sharePercent", () => {
  it("moves the decimal point of the 4-dp share string", () => {
    expect(sharePercent("0.9317")).toBe(93.17);
    expect(sharePercent("1.0000")).toBe(100);
    expect(sharePercent("0.0005")).toBe(0.05);
    expect(sharePercent("0.25")).toBe(25);
  });
  it("gives null for a value that is not a share", () => {
    expect(sharePercent("abc")).toBe(null);
  });
});

describe("suggestionLabel", () => {
  it("en", () => {
    expect(suggestionLabel(appMessages.en, suggestion, "en")).toBe(
      "country ↔ country — 559 of 600 rows match (93.2%)",
    );
  });
  it("es", () => {
    expect(suggestionLabel(appMessages.es, suggestion, "es")).toBe(
      "country ↔ country — 559 de 600 filas coinciden (93,2\u00A0%)",
    );
  });
  it("fr", () => {
    expect(suggestionLabel(appMessages.fr, suggestion, "fr")).toBe(
      "country ↔ country — 559 sur 600 lignes correspondent (93,2\u202F%)",
    );
  });
  it("large counts use the locale separators", () => {
    const big = { ...suggestion, matched_rows: 12000, main_rows: 40000, match_share: "0.3000" };
    expect(suggestionLabel(appMessages.es, big, "es")).toContain("12.000 de 40.000");
  });
});

describe("bannerParts", () => {
  it("en", () => {
    const parts = bannerParts(summary, appMessages.en, "en");
    expect(parts.title).toBe(
      "Joined with nodux-countries-lookup-synthetic.csv on country: 559 of 600 rows matched (93.2%).",
    );
    expect(parts.unmatched).toBe("Not matched: Canada (41).");
    expect(parts.added).toBe("Columns added (4): region, main_language, support_team, market_tier.");
    expect(parts.note).toBe(appMessages.en.join.overridesReset);
  });
  it("es and fr", () => {
    expect(bannerParts(summary, appMessages.es, "es").title).toBe(
      "Unido con nodux-countries-lookup-synthetic.csv por country: 559 de 600 filas coinciden (93,2\u00A0%).",
    );
    expect(bannerParts(summary, appMessages.fr, "fr").unmatched).toBe("Sans correspondance\u202F: Canada (41).");
  });
  it("more unmatched rows than the examples show ends with an ellipsis", () => {
    const more = { ...summary, unmatched_rows: 50 };
    expect(bannerParts(more, appMessages.en, "en").unmatched).toBe("Not matched: Canada (41), …");
  });
  it("only empty keys unmatched: a count, no examples", () => {
    const empty = { ...summary, unmatched_rows: 3, unmatched_examples: [] };
    expect(bannerParts(empty, appMessages.en, "en").unmatched).toBe("Not matched: 3 rows.");
  });
  it("every row matched: no unmatched line", () => {
    const all = { ...summary, matched_rows: 600, unmatched_rows: 0, unmatched_examples: [], match_share: "1.0000" };
    expect(bannerParts(all, appMessages.en, "en").unmatched).toBe(null);
  });
  it("renamed columns are listed under their new names", () => {
    const renamed = { ...summary, added_columns: ["region (countries)"], renamed: { region: "region (countries)" } };
    expect(bannerParts(renamed, appMessages.en, "en").added).toBe("Columns added (1): region (countries).");
  });
});
