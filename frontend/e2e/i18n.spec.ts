import { expect, test, type Page } from "@playwright/test";
import { collectErrors, expectNoSeriousA11yViolations } from "./helpers";

/** English UI words that must not be left over on a Spanish or French page. */
const ENGLISH_UI_WORDS = [
  "Overview", "Columns", "Relationships", "Trends", "Download", "Missing", "Try", "Ask", "Retry",
  "Source code on GitHub", "Dashboard", "Other", "rows", "Undo", "Redo", "Why?", "Mean", "Sum", "Clear",
];
/** Pieces of the English dashboard sentences (findings templates). */
const ENGLISH_FINDINGS = [
  "goes together with", "has the highest", "leads in total", "makes up", "rows across", "centres on",
  "answers are", "stayed close to", "pulls the average", "No rows match", "above the average", "groups; the smallest",
];
/** English sentence starts that must not be left over either (footer, API status). */
const ENGLISH_UI_PREFIXES = ["API online", "API offline", "API: checking", "Early development"];

type Copy = {
  locale: "es" | "fr";
  sample: string;
  explore: string;
  nav: string;
  pages: { columns: string; relationships: string; trends: string; ask: string };
  standsOut: string;
  completeness: string;
  exportButton: string;
  exportTitle: string;
  undo: string;
};

const COPIES: Copy[] = [
  {
    locale: "es",
    sample: "Probar Encuesta de clientes",
    explore: "Explorar",
    nav: "Páginas del explorador",
    pages: { columns: "Columnas", relationships: "Relaciones", trends: "Tendencias", ask: "Preguntar" },
    standsOut: "Lo que destaca",
    completeness: "Completitud",
    exportButton: "Descargar esta vista (CSV)",
    exportTitle: "Informe del explorador Nodux Studio",
    undo: "Deshacer",
  },
  {
    locale: "fr",
    sample: "Essayer Enquête clients",
    explore: "Explorer",
    nav: "Pages de l’explorateur",
    pages: { columns: "Colonnes", relationships: "Relations", trends: "Tendances", ask: "Questions" },
    standsOut: "Ce qui ressort",
    completeness: "Complétude",
    exportButton: "Télécharger cette vue (CSV)",
    exportTitle: "Rapport de l'explorateur Nodux Studio",
    undo: "Annuler",
  },
];

/** Visible lines of the page that are exactly an English UI word. */
async function englishLeftovers(page: Page): Promise<string[]> {
  const lines = await page.evaluate(() => document.body.innerText.split("\n").map((line) => line.trim()));
  return lines.filter(
    (line) => ENGLISH_UI_WORDS.includes(line) || ENGLISH_UI_PREFIXES.some((prefix) => line.startsWith(prefix)),
  );
}

for (const copy of COPIES) {
  test(`${copy.locale}: upload, explorer, Ask and export speak ${copy.locale}`, async ({ page }) => {
    await page.addInitScript((locale) => localStorage.setItem("nodux-locale", locale), copy.locale);
    const errors = collectErrors(page);
    await page.goto("/upload");
    // The locale is applied after hydration: scan once the page speaks it.
    const sample = page.getByRole("button", { name: copy.sample });
    await expect(sample).toBeVisible();
    expect(await englishLeftovers(page)).toEqual([]);
    // Longer words (fr "Connexion") must not push the header past the screen:
    // a wider page makes phones zoom out and hides the bottom tab bar.
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    await sample.click();
    await page.getByRole("button", { name: copy.explore, exact: true }).click();

    const nav = page.getByRole("navigation", { name: copy.nav });
    await expect(page.getByRole("heading", { name: copy.standsOut })).toBeVisible();
    // Survey completeness is 95.8 %: decimal comma and a no-break space before %.
    await expect(
      page.locator("dt", { hasText: new RegExp(`^${copy.completeness}$`) }).locator("xpath=following-sibling::dd[1]"),
    ).toHaveText(/^95,8\s%$/);
    expect(await englishLeftovers(page)).toEqual([]);
    // The dashboard (first page) speaks the locale: toolbar and finding sentences.
    await expect(page.getByRole("button", { name: copy.undo })).toBeVisible();
    const dashboardText = await page.locator(".dv-page").innerText();
    expect(ENGLISH_FINDINGS.filter((bit) => dashboardText.includes(bit))).toEqual([]);

    for (const name of [copy.pages.columns, copy.pages.relationships, copy.pages.trends]) {
      await nav.getByRole("button", { name }).click();
      await expect(nav.getByRole("button", { name })).toHaveAttribute("aria-current", "page");
      expect(await englishLeftovers(page)).toEqual([]);
    }

    await nav.getByRole("button", { name: copy.pages.ask }).click();
    await page.locator(".ex-chip").first().click();
    await expect(page.locator("#ask-answer-title")).toBeVisible();
    expect(await englishLeftovers(page)).toEqual([]);
    await expectNoSeriousA11yViolations(page);

    const [response] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith("/api/v1/datasets/explore/export")),
      page.getByRole("button", { name: copy.exportButton }).click(),
    ]);
    expect(response.status()).toBe(200);
    expect((await response.body()).toString("utf-8")).toContain(copy.exportTitle);
    expect(errors).toEqual([]);
  });
}
