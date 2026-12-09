import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { collectErrors, expectNoHorizontalScroll, expectNoSeriousA11yViolations } from "./helpers";

const SAMPLE = path.resolve(__dirname, "../public/samples/nexus-retail-sample-synthetic.csv");
const SURVEY = path.resolve(__dirname, "../public/samples/nexus-survey-sample-synthetic.csv");

/** Revenue of the sample computed here, independently of the backend, in integer cents. */
function expectedRevenue(): string {
  const [, ...rows] = readFileSync(SAMPLE, "utf8").trim().split(/\r?\n/);
  let cents = BigInt(0);
  for (const row of rows) {
    const cols = row.split(",");
    const quantity = BigInt(cols[5]);
    const [whole, fraction = ""] = cols[6].split(".");
    cents += quantity * BigInt(whole + fraction.padEnd(2, "0"));
  }
  const text = cents.toString().padStart(3, "0");
  const integer = text.slice(0, -2).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${integer}.${text.slice(-2)}`;
}

test.describe("upload and dashboard", () => {
  test("validates the sample, builds the dashboard and exports the summary", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("nexus-theme", "light"));
    const errors = collectErrors(page);
    await page.goto("/upload");
    await page.locator('input[type="file"]').setInputFiles(SAMPLE);
    await page.getByRole("button", { name: "Open sales dashboard" }).click();

    await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();
    await page.getByRole("button", { name: "Build the dashboard" }).click();

    const revenue = page.locator("dt", { hasText: /^Revenue$/ }).locator("xpath=following-sibling::dd[1]");
    await expect(revenue).toContainText(expectedRevenue());
    await expectNoHorizontalScroll(page);

    // The CSV is checked on the response: reading the saved file is flaky on Windows,
    // where a scanner can keep it locked.
    const [download, response] = await Promise.all([
      page.waitForEvent("download"),
      page.waitForResponse((r) => r.url().endsWith("/api/v1/datasets/export")),
      page.getByRole("button", { name: "Download summary (CSV)" }).click(),
    ]);
    expect(download.suggestedFilename()).toBe("nexus-retail-sample-synthetic-summary.csv");
    expect(response.status()).toBe(200);
    const csv = await response.text();
    expect(csv).toContain(expectedRevenue().replace(/,/g, ""));

    await expectNoSeriousA11yViolations(page);
    expect(errors).toEqual([]);
  });

  test("rejects a file that is not a CSV", async ({ page }) => {
    await page.goto("/upload");
    await page.locator('input[type="file"]').setInputFiles({
      name: "notes.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("hello"),
    });
    await expect(page.getByRole("alert").filter({ hasText: "notes.txt" })).toContainText("notes.txt was not accepted");
  });

  test("upload page has no serious accessibility violations", async ({ page }) => {
    await page.goto("/upload");
    await expect(page.getByRole("heading", { level: 1, name: "Upload data" })).toBeVisible();
    await expectNoSeriousA11yViolations(page);
  });

  test("dashboard has no serious accessibility violations in the dark theme", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("nexus-theme", "dark"));
    await page.goto("/upload");
    await page.locator('input[type="file"]').setInputFiles(SAMPLE);
    await page.getByRole("button", { name: "Open sales dashboard" }).click();
    await page.getByRole("button", { name: "Build the dashboard" }).click();
    await expect(page.getByRole("button", { name: "Download summary (CSV)" })).toBeEnabled();
    await expectNoSeriousA11yViolations(page);
  });
});

test.describe("upload in other languages", () => {
  test("Spanish: upload page, profile and validation speak Spanish", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("nexus-locale", "es"));
    await page.goto("/upload");
    await expect(page.getByRole("heading", { level: 1, name: "Subir datos" })).toBeVisible();
    await page.locator('input[type="file"]').setInputFiles(SAMPLE);
    await expect(page.getByRole("heading", { name: "Columnas encontradas" })).toBeVisible();
    await expect(page.getByText(/ · \d+ filas · \d+ columnas/)).toBeVisible();
    await page.getByRole("button", { name: "Abrir panel de ventas" }).click();
    await expect(page.getByRole("heading", { name: "Resumen" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Crear el panel" })).toBeVisible();
  });

  test("Spanish: the sales dashboard and insights speak Spanish", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("nexus-locale", "es"));
    await page.goto("/upload");
    await page.locator('input[type="file"]').setInputFiles(SAMPLE);
    await page.getByRole("button", { name: "Abrir panel de ventas" }).click();
    await page.getByRole("button", { name: "Crear el panel" }).click();
    await expect(page.getByRole("heading", { name: "Lo que destaca" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Ingresos por mes" })).toBeVisible();
    // Money uses the Spanish separators: "1.234,56".
    await expect(page.locator('xpath=//dt[normalize-space()="Ingresos"]/following-sibling::dd[1]')).toHaveText(/^-?\d{1,3}(\.\d{3})*,\d{2}$/);
    await expect(page.getByRole("button", { name: "Descargar resumen (CSV)" })).toBeVisible();
  });

  test("French: an unsupported file shows the French error", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("nexus-locale", "fr"));
    await page.goto("/upload");
    await page.locator('input[type="file"]').setInputFiles({
      name: "notes.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("hello"),
    });
    await expect(page.getByRole("alert").filter({ hasText: "notes.txt" })).toContainText("notes.txt n’a pas été accepté");
  });
});

test.describe("type overrides", () => {
  test("a rejected re-profile restores the last good types", async ({ page }) => {
    let calls = 0;
    await page.route("**/api/v1/datasets/profile", async (route) => {
      calls += 1;
      if (calls === 1) return route.continue();
      return route.fulfill({
        status: 422,
        contentType: "application/json",
        body: JSON.stringify({ error: { code: "invalid_overrides", message: "Rejected.", details: null } }),
      });
    });
    await page.goto("/upload");
    await page.locator('input[type="file"]').setInputFiles(SURVEY);
    const select = page.getByLabel("Type of country");
    await expect(select).toHaveValue("");
    await select.selectOption("text");
    await page.getByRole("button", { name: "Apply types" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "was not accepted" })).toContainText(
      "One of the type changes is not valid",
    );
    await expect(select).toHaveValue("");
    await expect(page.getByRole("button", { name: "Explore", exact: true })).toBeEnabled();
  });
});
