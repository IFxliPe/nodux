import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { collectErrors, expectNoHorizontalScroll, expectNoSeriousA11yViolations } from "./helpers";

const SURVEY = path.resolve(__dirname, "../public/samples/nodux-survey-sample-synthetic.csv");
const COUNTRIES = path.resolve(__dirname, "../public/samples/nodux-countries-lookup-synthetic.csv");
const DUP = path.resolve(__dirname, "fixtures/join-lookup-dup.csv");

/** Survey rows whose country is in the lookup with the given region, counted here (case-insensitive). */
function rowsInRegion(region: string): number {
  const read = (file: string) => readFileSync(file, "utf8").trim().split(/\r?\n/);
  const [lookupHeader, ...lookupRows] = read(COUNTRIES);
  const li = lookupHeader.split(",");
  const countries = new Set(
    lookupRows
      .map((r) => r.split(","))
      .filter((c) => c[li.indexOf("region")] === region)
      .map((c) => c[li.indexOf("country")].trim().toLowerCase()),
  );
  const [header, ...rows] = read(SURVEY);
  const index = header.split(",").indexOf("country");
  // comment is the last column and may hold commas; country comes before it.
  return rows.filter((row) => countries.has(row.split(",")[index].trim().toLowerCase())).length;
}

const joinSection = (page: Page) =>
  page.locator("section", { has: page.getByRole("heading", { name: "Add columns from another file" }) });

/** Survey sample, back to its columns, join section open. */
async function openJoin(page: Page) {
  await page.goto("/upload");
  await page.getByRole("button", { name: "Try Customer survey" }).click();
  await page.getByRole("button", { name: "← Back to columns" }).click();
  await page.getByRole("button", { name: "Add columns from another file" }).click();
}

test.describe("join", () => {
  test("sample countries list: join, Dashboard filter, Ask, Undo", async ({ page }) => {
    const errors = collectErrors(page);
    await openJoin(page);
    await page.getByRole("button", { name: "Use the sample countries list" }).click();
    const first = page.getByRole("radio").first();
    await expect(first).toBeChecked();
    await expect(joinSection(page).locator("fieldset label").first()).toContainText("559 of 600 rows match");
    await page.getByRole("button", { name: "Add columns", exact: true }).click();

    const banner = page.getByRole("status").filter({ hasText: "Joined with" });
    await expect(banner).toContainText("559 of 600 rows matched");
    await expect(banner).toContainText("Canada (41)");
    await expect(page.locator("#profile-title + p")).toContainText("15 columns");
    await expectNoHorizontalScroll(page);

    await page.getByRole("button", { name: "Explore", exact: true }).click();
    await expect(page.locator(".dv-headline")).toBeVisible();
    // region is not an automatic dimension: the hint leads to the choice
    const hint = page.getByText("Columns from the join can be compared here.");
    await expect(hint).toBeVisible();
    await page.getByRole("button", { name: "Choose dimensions", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Choose dimensions" });
    await dialog.getByRole("checkbox", { name: /subscribed/ }).uncheck();
    await dialog.getByRole("checkbox", { name: /region/ }).check();
    await dialog.getByRole("button", { name: "Apply" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(hint).toHaveCount(0);
    const rows = page.getByRole("region", { name: "Key figures" }).locator(".dv-kpi__value").first();
    await expect(rows).toHaveText("600");
    const region = page.locator('.dv-grid > [data-block*=":region:"]').first();
    await region.getByRole("button", { name: /^Europe/ }).click();
    await expect(rows).toHaveText(String(rowsInRegion("Europe")));

    const nav = page.getByRole("navigation", { name: "Explorer pages" });
    await nav.getByRole("button", { name: "Ask" }).click();
    await page.getByLabel("Ask a question about this file").fill("mean satisfaction by region");
    await page.getByRole("search").getByRole("button", { name: "Ask" }).click();
    await expect(page.locator("#ask-answer-title")).toContainText("region");

    await page.getByRole("button", { name: "← Back to columns" }).click();
    await page.getByRole("button", { name: "Undo join" }).click();
    await expect(page.locator("#profile-title + p")).toContainText("11 columns");
    await expect(page.getByRole("button", { name: "Add columns from another file" })).toBeVisible();
    // A 410 is the planned recovery path: parallel workers share the 8-entry
    // table cache, an evicted token is resent as the sample (or re-joined).
    expect(errors.filter((e) => !e.includes("status of 410"))).toEqual([]);
  });

  test("own files: a lookup key with duplicates is refused", async ({ page }) => {
    await page.goto("/upload");
    await page.locator('input[type="file"]').setInputFiles(SURVEY);
    await page.getByRole("button", { name: "Add columns from another file" }).click();
    // No "sample countries list" for a file the visitor uploaded.
    await expect(page.getByRole("button", { name: "Use the sample countries list" })).toHaveCount(0);
    await joinSection(page).locator('input[type="file"]').setInputFiles(DUP);
    await page.getByRole("radio", { name: "Choose columns myself" }).check();
    await page.getByLabel("Column in this file").selectOption("country");
    await page.getByLabel("Column in join-lookup-dup.csv").selectOption("country");
    await expect(joinSection(page).getByText("This column repeats values in the second file")).toBeVisible();
    await page.getByRole("button", { name: "Add columns", exact: true }).click();
    await expect(joinSection(page).getByRole("alert")).toContainText(
      "The chosen column of the second file repeats some values",
    );
    await expect(joinSection(page).getByRole("alert")).toContainText("Repeated: Spain");
    await expect(page.getByRole("button", { name: "Undo join" })).toHaveCount(0);
  });

  test("es: the banner speaks Spanish", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("nodux-locale", "es"));
    await page.goto("/upload");
    await page.getByRole("button", { name: "Probar Encuesta de clientes" }).click();
    await page.getByRole("button", { name: "← Volver a las columnas" }).click();
    await page.getByRole("button", { name: "Añadir columnas de otro archivo" }).click();
    await page.getByRole("button", { name: "Usar la lista de países de ejemplo" }).click();
    await expect(page.getByRole("radio").first()).toBeChecked();
    await page.getByRole("button", { name: "Añadir columnas", exact: true }).click();
    const banner = page.getByRole("status").filter({ hasText: "Unido con" });
    await expect(banner).toContainText("559 de 600 filas coinciden (93,2\u00A0%)");
    await expect(banner).toContainText("Sin coincidencia: Canada (41).");
  });

  for (const theme of ["light", "dark"] as const) {
    test(`axe: join section and banner, ${theme}`, async ({ page }) => {
      await page.addInitScript((t) => localStorage.setItem("nodux-theme", t), theme);
      await openJoin(page);
      await page.getByRole("button", { name: "Use the sample countries list" }).click();
      await expect(page.getByRole("radio").first()).toBeChecked();
      await expectNoSeriousA11yViolations(page);
      await page.getByRole("button", { name: "Add columns", exact: true }).click();
      await expect(page.getByRole("button", { name: "Undo join" })).toBeVisible();
      await expectNoSeriousA11yViolations(page);
    });
  }
});
