import { describe, expect, it } from "vitest";
import { messages } from "@/lib/i18n";
import { askFacts, barHeights, landingFacts } from "./facts";

const STALE = /\bAI\b|\bIA\b|sales CSV|CSV de ventas|CSV de ventes|Sign in|Entrar|Se connecter|\b4 (languages|idiomas|langues)\b/;

describe("landing facts", () => {
  it("has an Ask answer for every locale", () => {
    for (const locale of ["en", "es", "fr"] as const) {
      const ask = askFacts(locale);
      expect(ask.question.length).toBeGreaterThan(0);
      expect(ask.chips).toHaveLength(3);
      expect(ask.bars.length).toBeGreaterThan(1);
    }
  });

  it("scales bars against the largest value", () => {
    expect(barHeights(["2", "1"])).toEqual([100, 50]);
    expect(barHeights(["3.77", "0"])).toEqual([100, 0]);
  });

  it("previews six months", () => {
    expect(landingFacts.preview.months).toHaveLength(6);
    expect(landingFacts.preview.revenue).toHaveLength(6);
  });
});

describe("landing copy", () => {
  it("has no stale claim in any locale", () => {
    for (const [locale, dict] of Object.entries(messages)) {
      expect(JSON.stringify(dict), locale).not.toMatch(STALE);
      expect(dict.start.languagesValue).toBe("3");
    }
  });
});
