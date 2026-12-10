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
  localStorage: { getItem(key: string): string | null; setItem?(key: string, value: string): void; removeItem?(key: string): void };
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
    localStorage: {
      getItem: (k) => store[k] ?? null,
      setItem: (k, v) => {
        store[k] = v;
      },
      removeItem: (k) => {
        delete store[k];
      },
    },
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
    const html = runBoot(env({ "nodux-theme": "light", "nodux-locale": "fr" }, true, ["es-ES"]));
    expect(html.dataset.theme).toBe("light");
    expect(html.lang).toBe("fr");
  });
  test("a stored German choice falls back to the browser language", () => {
    const html = runBoot(env({ "nodux-locale": "de" }, true, ["es-ES"]));
    expect(html.lang).toBe("es");
  });
  test("unsupported stored values fall back silently", () => {
    const html = runBoot(env({ "nodux-theme": "blue", "nodux-locale": "pt-BR" }, false, ["pt-BR"]));
    expect(html.dataset.theme).toBe("light");
    expect(html.lang).toBe("en");
  });
});

describe("BOOT_SCRIPT storage migration (NEXUS BI → Nodux Studio)", () => {
  test("old keys are moved to the new ones and still apply", () => {
    const store: Record<string, string> = { "nexus-theme": "light", "nexus-locale": "fr" };
    const html = runBoot(env(store, true, ["es-ES"]));
    expect(html.dataset.theme).toBe("light");
    expect(html.lang).toBe("fr");
    expect(store).toEqual({ "nodux-theme": "light", "nodux-locale": "fr" });
  });
  test("a new key wins over a leftover old one", () => {
    const store: Record<string, string> = { "nodux-theme": "dark", "nexus-theme": "light" };
    const html = runBoot(env(store, false, ["en-US"]));
    expect(html.dataset.theme).toBe("dark");
    expect(store["nodux-theme"]).toBe("dark");
    expect(store["nexus-theme"]).toBeUndefined();
  });
});
