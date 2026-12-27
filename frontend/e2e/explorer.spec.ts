import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { collectErrors, expectNoHorizontalScroll, expectNoSeriousA11yViolations } from "./helpers";

const SURVEY = path.resolve(__dirname, "../public/samples/nodux-survey-sample-synthetic.csv");
const SURVEY_XLSX = path.resolve(__dirname, "../public/samples/nodux-survey-sample-synthetic.xlsx");

/** Rows per country in the survey CSV, counted here, independently of the backend. */
function countryCount(country: string): number {
  const [header, ...rows] = readFileSync(SURVEY, "utf8").trim().split(/\r?\n/);
  const index = header.split(",").indexOf("country");
  return rows.filter((r) => r.split(",")[index] === country).length;
}

test.describe("generic upload and explorer", () => {
  test("profiles the survey sample and applies a type override", async ({ page }) => {
    await page.goto("/upload");
    await page.locator('input[type="file"]').setInputFiles(SURVEY);
    await expect(page.getByText("600 rows · 11 columns")).toBeVisible();
    await expect(page.getByRole("button", { name: "Open sales dashboard" })).toHaveCount(0);
    await page.getByLabel("Type of satisfaction").selectOption("category");
    await page.getByRole("button", { name: "Apply types" }).click();
    await expect(page.getByRole("row", { name: /satisfaction/ })).toContainText("(changed)");
  });

  test("xlsx survey profiles without the sales option", async ({ page }) => {
    await page.goto("/upload");
    await page.locator('input[type="file"]').setInputFiles(SURVEY_XLSX);
    await expect(page.getByText("600 rows · 11 columns")).toBeVisible();
    await expect(page.getByRole("button", { name: "Explore" })).toBeEnabled();
    await expect(page.getByRole("button", { name: "Open sales dashboard" })).toHaveCount(0);
  });

  test("sales sample offers both explorer and sales dashboard", async ({ page }) => {
    await page.goto("/upload");
    await page.getByRole("button", { name: "Try Retail sales" }).click();
    // A sample opens on the Dashboard; the columns view is one click back.
    await page.getByRole("button", { name: "← Back to columns" }).click();
    await expect(page.getByRole("button", { name: "Open sales dashboard" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Explore" })).toBeVisible();
  });

  test("explores the survey: pages, cross-filter, accessibility", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("nodux-theme", "light"));
    const errors = collectErrors(page);
    await page.goto("/upload");
    await page.getByRole("button", { name: "Try Customer survey" }).click();
    const nav = page.getByRole("navigation", { name: "Explorer pages" });
    await expect(page.locator("dt", { hasText: /^Rows$/ }).locator("xpath=following-sibling::dd[1]")).toHaveText("600");

    await nav.getByRole("button", { name: "Columns" }).click();
    await page.getByRole("button", { name: "Filter country = Germany" }).click();
    // Exact: the bar hint "Germany: 73 of 600 rows with a value" must not satisfy the wait.
    await expect(page.getByText(`${countryCount("Germany")} of 600 rows`, { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Remove filter country = Germany" })).toBeVisible();

    for (const name of ["Relationships", "Trends", "Dashboard"]) {
      await nav.getByRole("button", { name }).click();
      await expect(nav.getByRole("button", { name })).toHaveAttribute("aria-current", "page");
    }
    await expectNoHorizontalScroll(page);
    await expectNoSeriousA11yViolations(page);
    // the Dashboard page offers the explorer filters reset in "About this data"
    await page.getByRole("button", { name: "Clear explorer filters" }).click();
    await expect(page.getByText("of 600 rows")).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test("Spanish: explorer pages, numbers and insights speak Spanish", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("nodux-locale", "es"));
    await page.goto("/upload");
    await page.getByRole("button", { name: "Probar Encuesta de clientes" }).click();
    const nav = page.getByRole("navigation", { name: "Páginas del explorador" });
    await expect(page.locator("dt", { hasText: /^Filas$/ }).locator("xpath=following-sibling::dd[1]")).toHaveText("600");
    // Completeness uses a decimal comma and a no-break space before %.
    await expect(page.locator("dt", { hasText: /^Completitud$/ }).locator("xpath=following-sibling::dd[1]")).toHaveText(
      /^\d{1,3},\d %$/,
    );
    await expect(page.getByRole("heading", { name: "Lo que destaca" })).toBeVisible();
    await nav.getByRole("button", { name: "Columnas" }).click();
    await page.getByRole("button", { name: "Filtrar country = Germany" }).click();
    await expect(page.getByText(`${countryCount("Germany")} de 600 filas`, { exact: true })).toBeVisible();
    await nav.getByRole("button", { name: "Relaciones" }).click();
    await expect(page.getByText("Asociación, no causalidad.")).toBeVisible();

    // Export: read the HTTP response, not the downloaded file (EPERM on Windows).
    const [response] = await Promise.all([
      // a 410 (token evicted by parallel workers) is answered by a resend
      page.waitForResponse((r) => r.url().endsWith("/api/v1/datasets/explore/export") && r.status() !== 410),
      page.getByRole("button", { name: "Descargar esta vista (CSV)" }).click(),
    ]);
    expect(response.status()).toBe(200);
    expect(response.headers()["content-disposition"]).toContain("nodux-survey-sample-synthetic-explore.csv");
    const csv = (await response.body()).toString("utf-8");
    expect(csv).toContain("Informe del explorador Nodux Studio");
    expect(csv).toContain(`Filas,${countryCount("Germany")}`);
    expect(csv).toContain("Filtros,country eq Germany");
  });

  test("explorer has no serious accessibility violations in the dark theme", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("nodux-theme", "dark"));
    await page.goto("/upload");
    await page.getByRole("button", { name: "Try Customer survey" }).click();
    await page.getByRole("navigation", { name: "Explorer pages" }).getByRole("button", { name: "Relationships" }).click();
    // Wait for the answer: scanning while the page animates in measures blended colours.
    await expect(page.getByText("Association, not causation.")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
  });

  test("a slow sample download blocks other picks, so a late answer cannot win", async ({ page }) => {
    await page.route("**/samples/nodux-survey-sample-synthetic.csv", async (route) => {
      await new Promise((done) => setTimeout(done, 1500));
      await route.continue();
    });
    await page.goto("/upload");
    await page.getByRole("button", { name: "Try Customer survey" }).click();
    await expect(page.getByRole("button", { name: "Try Retail sales" })).toBeDisabled();
    await page.getByRole("button", { name: "← Back to columns" }).click();
    await expect(page.getByText("600 rows · 11 columns")).toBeVisible();
  });
});

test.describe("the Dashboard request goes first", () => {
  /** The table requests in the order they leave; /dashboard waits for `release`. */
  async function holdDashboard(page: Page, status = 200) {
    const sent: string[] = [];
    let release = () => {};
    const held = new Promise<void>((done) => (release = done));
    page.on("request", (request) => {
      const name = request.url().match(/\/datasets\/(dashboard|explore)$/)?.[1];
      if (name && request.method() === "POST") sent.push(name);
    });
    await page.route("**/datasets/dashboard", async (route) => {
      await held;
      if (status === 200) await route.continue();
      else await route.fulfill({ status, json: { error: { code: "internal_error", message: "x", details: [] } } });
    });
    await page.goto("/upload");
    await page.getByRole("button", { name: "Try Customer survey" }).click();
    await expect.poll(() => sent).toContain("dashboard");
    return { sent, release };
  }

  test("/explore leaves once the pack is here", async ({ page }) => {
    const { sent, release } = await holdDashboard(page);
    await page.waitForTimeout(500);
    expect(sent).toEqual(["dashboard"]);
    release();
    await expect(page.locator(".dv-headline")).toBeVisible();
    await expect(page.getByRole("heading", { name: "About this data" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Trends" })).toBeVisible();
    expect(sent).toEqual(["dashboard", "explore"]);
  });

  test("another page does not wait for the pack, and coming back asks nothing more", async ({ page }) => {
    const { sent, release } = await holdDashboard(page);
    await page.getByRole("button", { name: "Columns", exact: true }).click();
    await expect(page.locator(".ex-page").getByText("monthly_spend").first()).toBeVisible();
    await page.getByRole("button", { name: "Dashboard", exact: true }).click();
    release();
    await expect(page.locator(".dv-headline")).toBeVisible();
    await expect(page.getByRole("heading", { name: "About this data" })).toBeVisible();
    expect(sent.filter((name) => name === "explore")).toHaveLength(1);
  });

  test("a failed pack does not hold the other pages back", async ({ page }) => {
    const { sent, release } = await holdDashboard(page, 500);
    expect(sent).toEqual(["dashboard"]);
    release();
    await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
    await expect.poll(() => sent).toEqual(["dashboard", "explore"]);
    await page.getByRole("button", { name: "Columns", exact: true }).click();
    await expect(page.locator(".ex-page").getByText("monthly_spend").first()).toBeVisible();
  });
});
