import { expect, test, type Page } from "@playwright/test";
import { collectErrors, expectNoSeriousA11yViolations } from "./helpers";

/** English UI words that must not be left over on a Spanish or French page. */
const ENGLISH_UI_WORDS = [
  "Overview", "Columns", "Relationships", "Trends", "Download", "Missing", "Try", "Ask", "Retry",
  "Source code on GitHub", "Dashboard", "Other", "rows", "Undo", "Redo", "Why?", "Mean", "Sum", "Clear",
  "Part", "Of", "Percentage", "Value", "Show as", "The part",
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
  nav: string;
  pages: { columns: string; relationships: string; trends: string; ask: string };
  standsOut: string;
  completeness: string;
  exportButton: string;
  exportTitle: string;
  undo: string;
  /** A percentage: question, title, table headers, first cell of the percentage. */
  share: { input: string; question: string; title: string; headers: string[] };
};

const COPIES: Copy[] = [
  {
    locale: "es",
    sample: "Probar Encuesta de clientes",
    nav: "Páginas del explorador",
    pages: { columns: "Columnas", relationships: "Relaciones", trends: "Tendencias", ask: "Preguntar" },
    standsOut: "Lo que destaca",
    completeness: "Completitud",
    exportButton: "Descargar esta vista (CSV)",
    exportTitle: "Informe del explorador Nodux Studio",
    undo: "Deshacer",
    share: {
      input: "Haz una pregunta sobre este archivo",
      question: "porcentaje de mujeres por país",
      title: "Porcentaje de filas donde gender es female, por country, 10 primeros",
      headers: ["country", "Parte", "De", "Porcentaje"],
    },
  },
  {
    locale: "fr",
    sample: "Essayer Enquête clients",
    nav: "Pages de l’explorateur",
    pages: { columns: "Colonnes", relationships: "Relations", trends: "Tendances", ask: "Questions" },
    standsOut: "Ce qui ressort",
    completeness: "Complétude",
    exportButton: "Télécharger cette vue (CSV)",
    exportTitle: "Rapport de l'explorateur Nodux Studio",
    undo: "Annuler",
    share: {
      input: "Posez une question sur ce fichier",
      question: "pourcentage de femmes par pays",
      title: "Pourcentage de lignes où gender est female, par country, 10 premiers",
      headers: ["country", "Partie", "Sur", "Pourcentage"],
    },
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

    // a percentage, its table and the builder it opens in
    await page.getByLabel(copy.share.input).fill(copy.share.question);
    await page.keyboard.press("Enter");
    const card = page.locator("section[aria-labelledby=ask-answer-title]");
    await expect(card.locator("#ask-answer-title")).toHaveText(copy.share.title);
    await card.locator("summary").click();
    await expect(card.locator("thead th")).toHaveText(copy.share.headers);
    await expect(card.locator("tbody td").last()).toHaveText(/^\d+,\d\s%$/);
    await card.getByRole("button").last().click(); // Edit
    await expect(page.locator("form select").first()).toHaveValue("percentage");
    expect(await englishLeftovers(page)).toEqual([]);
    await expectNoSeriousA11yViolations(page);

    const [response] = await Promise.all([
      // a 410 (token evicted by parallel workers) is answered by a resend
      page.waitForResponse((r) => r.url().endsWith("/api/v1/datasets/explore/export") && r.status() !== 410),
      page.getByRole("button", { name: copy.exportButton }).click(),
    ]);
    expect(response.status()).toBe(200);
    expect((await response.body()).toString("utf-8")).toContain(copy.exportTitle);
    expect(errors).toEqual([]);
  });
}
