import path from "node:path";
import { expect, test } from "@playwright/test";

const SURVEY = path.resolve(__dirname, "../public/samples/nexus-survey-sample-synthetic.csv");
const SURVEY_XLSX = path.resolve(__dirname, "../public/samples/nexus-survey-sample-synthetic.xlsx");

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
});
