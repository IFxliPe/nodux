import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { collectErrors, expectNoHorizontalScroll, expectNoSeriousA11yViolations } from "./helpers";

const SAMPLE = path.resolve(__dirname, "../public/samples/nodux-retail-sample-synthetic.csv");
const SURVEY = path.resolve(__dirname, "../public/samples/nodux-survey-sample-synthetic.csv");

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
    await page.addInitScript(() => localStorage.setItem("nodux-theme", "light"));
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
    expect(download.suggestedFilename()).toBe("nodux-retail-sample-synthetic-summary.csv");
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
    await page.addInitScript(() => localStorage.setItem("nodux-theme", "dark"));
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
    await page.addInitScript(() => localStorage.setItem("nodux-locale", "es"));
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
    await page.addInitScript(() => localStorage.setItem("nodux-locale", "es"));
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
    await page.addInitScript(() => localStorage.setItem("nodux-locale", "fr"));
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

test.describe("sample cards (first visit)", () => {
  for (const theme of ["light", "dark"] as const) {
    test(`cards come before the drop zone, ${theme} theme`, async ({ page }) => {
      await page.addInitScript((value) => localStorage.setItem("nodux-theme", value), theme);
      await page.goto("/upload");
      const cards = page.locator("#sample li");
      await expect(cards).toHaveCount(3);
      await expect(page.getByRole("heading", { name: "Try a sample (synthetic data)" })).toBeVisible();
      await expect(cards.first()).toContainText("Orders with dates, categories and prices");
      const cardsBox = await page.locator("#sample").boundingBox();
      const ownBox = await page.getByRole("heading", { name: "Or use your own file" }).boundingBox();
      expect(cardsBox && ownBox && cardsBox.y + cardsBox.height <= ownBox.y).toBe(true);
      await expectNoHorizontalScroll(page);
      await expectNoSeriousA11yViolations(page);
    });
  }

  test("a sample is sent by id and opens on the Dashboard", async ({ page }) => {
    const errors = collectErrors(page);
    await page.goto("/upload");
    const profileRequest = page.waitForRequest((r) => r.url().endsWith("/api/v1/datasets/profile"));
    await page.getByRole("button", { name: "Try Customer survey" }).click();
    const body = (await profileRequest).postDataBuffer()?.toString("latin1") ?? "";
    expect(body).toContain('name="sample"');
    expect(body).toContain("survey");
    expect(body).not.toContain('name="file"');
    await expect(page.getByRole("heading", { level: 2, name: /^Dashboard/ })).toBeVisible({ timeout: 5_000 });
    // No cleaning on this sample: no cleaned line.
    await expect(page.getByTestId("cleaned-line")).toHaveCount(0);
    expect(errors).toEqual([]);
  });
});
