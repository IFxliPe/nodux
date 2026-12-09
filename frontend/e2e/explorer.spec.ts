import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { collectErrors, expectNoHorizontalScroll, expectNoSeriousA11yViolations } from "./helpers";

const SURVEY = path.resolve(__dirname, "../public/samples/nexus-survey-sample-synthetic.csv");
const SURVEY_XLSX = path.resolve(__dirname, "../public/samples/nexus-survey-sample-synthetic.xlsx");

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
    await expect(page.getByRole("button", { name: "Open sales dashboard" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Explore" })).toBeVisible();
  });

  test("explores the survey: pages, cross-filter, accessibility", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("nexus-theme", "light"));
    const errors = collectErrors(page);
    await page.goto("/upload");
    await page.getByRole("button", { name: "Try Customer survey" }).click();
    await page.getByRole("button", { name: "Explore" }).click();
    const nav = page.getByRole("navigation", { name: "Explorer pages" });
    await expect(page.locator("dt", { hasText: /^Rows$/ }).locator("xpath=following-sibling::dd[1]")).toHaveText("600");

    await nav.getByRole("button", { name: "Columns" }).click();
    await page.getByRole("button", { name: "Filter country = Germany" }).click();
    await expect(page.getByText(`${countryCount("Germany")} of 600 rows`)).toBeVisible();
    await expect(page.getByRole("button", { name: "Remove filter country = Germany" })).toBeVisible();

    for (const name of ["Relationships", "Trends", "Overview"]) {
      await nav.getByRole("button", { name }).click();
      await expect(nav.getByRole("button", { name })).toHaveAttribute("aria-current", "page");
    }
    await expectNoHorizontalScroll(page);
    await expectNoSeriousA11yViolations(page);
    await page.getByRole("button", { name: "Clear filters" }).click();
    await expect(page.getByText("of 600 rows")).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test("explorer has no serious accessibility violations in the dark theme", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("nexus-theme", "dark"));
    await page.goto("/upload");
    await page.getByRole("button", { name: "Try Customer survey" }).click();
    await page.getByRole("button", { name: "Explore" }).click();
    await page.getByRole("navigation", { name: "Explorer pages" }).getByRole("button", { name: "Relationships" }).click();
    // Wait for the answer: scanning while the page animates in measures blended colours.
    await expect(page.getByText("Association, not causation.")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
  });

  test("a slow sample download blocks other picks, so a late answer cannot win", async ({ page }) => {
    await page.route("**/samples/nexus-survey-sample-synthetic.csv", async (route) => {
      await new Promise((done) => setTimeout(done, 1500));
      await route.continue();
    });
    await page.goto("/upload");
    await page.getByRole("button", { name: "Try Customer survey" }).click();
    await expect(page.getByRole("button", { name: "Try Retail sales" })).toBeDisabled();
    await expect(page.getByText("600 rows · 11 columns")).toBeVisible();
  });
});
