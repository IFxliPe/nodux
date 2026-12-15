import { expect, test, type Page } from "@playwright/test";
import facts from "../src/components/landing/landing-facts.json";
import { collectErrors, expectNoSeriousA11yViolations } from "./helpers";

// Phrases the landing must never show again (M16): claims from before the generic product.
const STALE = /\bAI\b|\bIA\b|sales CSV|CSV de ventas|CSV de ventes|Sign in|Coming soon|Próximamente|Bientôt disponible|\b4 (languages|idiomas|langues)\b/;

const dashboardHeading = (page: Page) => page.getByRole("heading", { level: 2, name: /^Dashboard/ });

test.describe("front door", () => {
  test("deep link opens the survey Dashboard once", async ({ page }) => {
    const errors = collectErrors(page);
    await page.goto("/upload?sample=survey");
    await expect(dashboardHeading(page)).toBeVisible();
    await expect(page.locator(".dv-headline")).toBeVisible();
    expect(new URL(page.url()).search).toBe("");
    await page.reload();
    await expect(page.getByRole("button", { name: "Try Customer survey" })).toBeVisible();
    await expect(dashboardHeading(page)).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test("unknown sample id shows the plain upload page", async ({ page }) => {
    await page.goto("/upload?sample=nope");
    await expect(page.getByRole("button", { name: "Try Customer survey" })).toBeVisible();
    // Next.js keeps an empty route announcer with role alert; only a message counts.
    await expect(page.getByRole("alert").filter({ hasText: /\S/ })).toHaveCount(0);
    await expect(dashboardHeading(page)).toHaveCount(0);
  });

  test("landing call to action reaches the survey Dashboard", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    await page.locator("#act-start").getByRole("link", { name: "Try a sample" }).click();
    await expect(page.locator(".dv-headline")).toBeVisible();
  });

  for (const [locale, value, rows] of [
    ["en", "Germany: 3.77", "600 rows"],
    ["es", "Germany: 3,77", "600 filas"],
    ["fr", "Germany : 3,77", "600 lignes"],
  ] as const) {
    test(`landing (${locale}) shows true copy and the engine's answer`, async ({ page }) => {
      await page.addInitScript((l) => localStorage.setItem("nodux-locale", l), locale);
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.goto("/");
      await expect(page.locator("html")).toHaveAttribute("lang", locale);
      const text = await page.locator("body").innerText();
      expect(text).not.toMatch(STALE);
      expect(text).toContain(facts.ask[locale].question);
      await expect(page.locator(".ld-answer")).toContainText(value);
      await expect(page.locator(".ld-answer")).toContainText(rows);
      await expectNoSeriousA11yViolations(page);
    });
  }
});
