import { expect, test } from "@playwright/test";
import { collectErrors, expectNoSeriousA11yViolations } from "./helpers";

// The messy synthetic workbook (M15b): title rows, a Total row, an empty
// unnamed column, brackets of a measure and a code/label pair.
test.describe("messy Excel sample", () => {
  test("cleaning notices, derived-column notes and a dashboard without restating pairs", async ({ page }) => {
    test.setTimeout(90_000);
    const errors = collectErrors(page);
    await page.goto("/upload");
    await page.getByRole("button", { name: "Try Messy Excel" }).click();
    // A sample opens on the Dashboard; the cleaning is summed up in one line.
    const headline = page.locator(".dv-headline");
    await expect(headline).toBeVisible({ timeout: 30_000 });
    const text = (await headline.innerText()).trim();
    expect(text.includes("Âge") && text.includes("Tranche d'âge"), text).toBe(false);
    await expect(page.getByTestId("cleaned-line")).toContainText(/Fixes made while reading this file: \d+\./);
    await expectNoSeriousA11yViolations(page);

    // Its button opens the columns view with the notices.
    await page.getByRole("button", { name: "See them in the columns view" }).click();
    await expect(page.getByRole("button", { name: "Explore" })).toBeVisible();
    for (const words of ["above the header", "total row", "empty column"]) {
      await expect(page.getByText(words, { exact: false }).first()).toBeVisible();
    }
    await expectNoSeriousA11yViolations(page);
    await page.getByRole("button", { name: "Explore" }).click();

    const nav = page.getByRole("navigation", { name: "Explorer pages" });
    await nav.getByRole("button", { name: "Columns" }).click();
    const card = page.getByRole("region", { name: "Tranche d'âge", exact: true });
    await expect(card.getByText("Looks like brackets of Âge")).toBeVisible();
    await expect(page.getByRole("region", { name: "Code pays", exact: true }).getByText("Codes for Pays")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
    expect(errors).toEqual([]);
  });

  test("es: the cleaning notices are translated", async ({ page }) => {
    test.setTimeout(90_000);
    await page.addInitScript(() => localStorage.setItem("nodux-locale", "es"));
    await page.goto("/upload");
    await page.getByRole("button", { name: "Probar Excel desordenado" }).click();
    await page.getByRole("button", { name: "Verlas en la vista de columnas" }).click({ timeout: 30_000 });
    await expect(page.getByText("Se omitieron 2 fila(s) sobre el encabezado")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText("Se quitaron 1 fila(s) de total al final")).toBeVisible();
  });
});
