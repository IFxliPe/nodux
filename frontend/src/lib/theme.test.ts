import { describe, expect, test } from "vitest";
import { BOOT_SCRIPT, resolveTheme } from "./theme";

describe("resolveTheme", () => {
  test("a valid stored choice wins", () => {
    expect(resolveTheme("light", true)).toBe("light");
    expect(resolveTheme("dark", false)).toBe("dark");
  });
  test("no stored choice follows the system", () => {
    expect(resolveTheme(null, true)).toBe("dark");
    expect(resolveTheme(null, false)).toBe("light");
  });
  test("an unknown stored value is ignored", () => {
    expect(resolveTheme("blue", false)).toBe("light");
    expect(resolveTheme("blue", true)).toBe("dark");
  });
});

type Env = {
  document: { documentElement: { dataset: Record<string, string>; lang: string } };
  localStorage: { getItem(key: string): string | null };
  matchMedia: (q: string) => { matches: boolean };
  navigator: { languages: readonly string[] };
};

function runBoot(env: Env) {
  new Function(...Object.keys(env), BOOT_SCRIPT)(...Object.values(env));
  return env.document.documentElement;
}

function env(store: Record<string, string>, prefersDark: boolean, languages: string[]): Env {
  return {
    document: { documentElement: { dataset: {}, lang: "" } },
    localStorage: { getItem: (k) => store[k] ?? null },
    matchMedia: () => ({ matches: prefersDark }),
    navigator: { languages },
  };
}

describe("BOOT_SCRIPT", () => {
  test("survives a throwing localStorage", () => {
    const html = runBoot({
      ...env({}, true, ["fr-FR"]),
      localStorage: {
        getItem() {
          throw new Error("blocked");
        },
      },
    });
    expect(html.dataset.theme).toBe("dark");
    expect(html.lang).toBe("fr");
  });
  test("stored values win over the system", () => {
    const html = runBoot(env({ "nexus-theme": "light", "nexus-locale": "fr" }, true, ["es-ES"]));
    expect(html.dataset.theme).toBe("light");
    expect(html.lang).toBe("fr");
  });
  test("a stored German choice falls back to the browser language", () => {
    const html = runBoot(env({ "nexus-locale": "de" }, true, ["es-ES"]));
    expect(html.lang).toBe("es");
  });
  test("unsupported stored values fall back silently", () => {
    const html = runBoot(env({ "nexus-theme": "blue", "nexus-locale": "pt-BR" }, false, ["pt-BR"]));
    expect(html.dataset.theme).toBe("light");
    expect(html.lang).toBe("en");
  });
});
