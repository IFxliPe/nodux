import { describe, expect, test } from "vitest";
import { LOCALES, messages, resolveLocale } from "./index";

type Tree = { [key: string]: string | Tree };

function keyPaths(tree: Tree, prefix = ""): string[] {
  return Object.entries(tree)
    .flatMap(([k, v]) => (typeof v === "string" ? [prefix + k] : keyPaths(v, `${prefix}${k}.`)))
    .sort();
}

function leaves(tree: Tree): string[] {
  return Object.values(tree).flatMap((v) => (typeof v === "string" ? [v] : leaves(v)));
}

describe("resolveLocale", () => {
  test("supports exactly es, en, fr", () => {
    expect(LOCALES).toEqual(["es", "en", "fr"]);
  });
  test("a stored German choice is ignored", () => {
    expect(resolveLocale("de", ["de-DE", "fr-FR"])).toBe("fr");
    expect(resolveLocale("de", ["de-DE"])).toBe("en");
  });
  test("a valid stored choice wins", () => {
    expect(resolveLocale("fr", ["es"])).toBe("fr");
  });
  test("otherwise the first supported browser language", () => {
    expect(resolveLocale("pt", ["fr-CA", "en"])).toBe("fr");
    expect(resolveLocale(null, ["pt-BR", "ES-mx"])).toBe("es");
  });
  test("otherwise English", () => {
    expect(resolveLocale(null, ["pt-BR"])).toBe("en");
    expect(resolveLocale(null, [])).toBe("en");
  });
});

describe("dictionaries", () => {
  test("every locale has exactly the English keys", () => {
    for (const l of LOCALES) expect(keyPaths(messages[l])).toEqual(keyPaths(messages.en));
  });
  test("no empty strings", () => {
    for (const l of LOCALES) for (const v of leaves(messages[l])) expect(v.trim()).not.toBe("");
  });
  test("French: narrow no-break space before ? ! : %", () => {
    for (const v of leaves(messages.fr)) {
      expect(v).not.toMatch(/[ \u00A0][?!:%]/);
      expect(v).not.toMatch(/[^\s][?!:%](\s|$)/u);
    }
  });
  test("no timing or rule-count claims", () => {
    for (const l of LOCALES) for (const v of leaves(messages[l])) expect(v).not.toMatch(/\d\s?s\b|2[.,]4/);
  });
});
