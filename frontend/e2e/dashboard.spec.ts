import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { collectErrors, expectNoHorizontalScroll, expectNoSeriousA11yViolations } from "./helpers";

const SURVEY = path.resolve(__dirname, "../public/samples/nodux-survey-sample-synthetic.csv");
const RETAIL = path.resolve(__dirname, "../public/samples/nodux-retail-sample-synthetic.csv");
const WEAK = path.resolve(__dirname, "fixtures/weak-file.csv");

function csv(file: string): { header: string[]; rows: string[][] } {
  const [header, ...rows] = readFileSync(file, "utf8").trim().split(/\r?\n/);
  return { header: header.split(","), rows: rows.map((r) => r.split(",")) };
}

/** Rows per country in the survey CSV, counted here, independently of the backend. */
function countryCount(country: string): number {
  const { header, rows } = csv(SURVEY);
  const index = header.indexOf("country");
  return rows.filter((r) => r[index] === country).length;
}

/** A retail product (most rows first) and a month index where it has no rows. */
function emptyProductMonth(): { product: string; month: number } {
  const { header, rows } = csv(RETAIL);
  const p = header.indexOf("product");
  const d = header.indexOf("order_date");
  const months = [...new Set(rows.map((r) => r[d].slice(0, 7)))].sort();
  const counts = new Map<string, number>();
  for (const r of rows) counts.set(r[p], (counts.get(r[p]) ?? 0) + 1);
  for (const [product] of [...counts].sort((a, b) => b[1] - a[1])) {
    const month = months.findIndex((m) => !rows.some((r) => r[p] === product && r[d].startsWith(m)));
    if (month !== -1) return { product, month };
  }
  throw new Error("the retail sample has no empty product × month");
}

async function openSample(page: Page, sample: "Customer survey" | "Retail sales") {
  await page.goto("/upload");
  await page.getByRole("button", { name: `Try ${sample}` }).click();
  await page.getByRole("button", { name: "Explore" }).click();
  await expect(page.locator(".dv-headline")).toBeVisible();
}

const blocks = (page: Page) => page.locator(".dv-grid > [data-block]");
const kpiRows = (page: Page) => page.getByRole("region", { name: "Key figures" }).locator(".dv-kpi__value").first();

test.describe("dashboard", () => {
  test("survey opens on the dashboard", async ({ page }) => {
    const errors = collectErrors(page);
    await openSample(page, "Customer survey");
    const nav = page.getByRole("navigation", { name: "Explorer pages" });
    await expect(nav.getByRole("button", { name: "Dashboard" })).toHaveAttribute("aria-current", "page");
    await expect(page.locator(".dv-kpi")).toHaveCount(5);
    await expect(blocks(page)).toHaveCount(6);
    await expect(kpiRows(page)).toHaveText("600");
    await expect(page.getByRole("heading", { name: "About this data" })).toBeVisible();
    await expectNoHorizontalScroll(page);
    await expectNoSeriousA11yViolations(page);
    expect(errors).toEqual([]);
  });

  test("cross-filter recomputes", async ({ page }) => {
    await openSample(page, "Customer survey");
    const share = page.locator('[data-block="share:-:country:-"]');
    await share.getByRole("button", { name: /^Germany/ }).click();
    await expect(page.getByRole("button", { name: "Remove filter country: Germany" })).toBeVisible();
    await expect(kpiRows(page)).toHaveText(String(countryCount("Germany")));
    // the block grouped by the filtered column keeps all its values
    await expect(share.locator(".dv-brow__btn")).toHaveCount(6);
    await expect(share.getByRole("button", { name: /^Germany/ })).toHaveAttribute("aria-pressed", "true");
  });

  test("brush and keyboard", async ({ page }) => {
    await openSample(page, "Retail sales");
    const brush = page.getByRole("slider", { name: "Time range on order_date" });
    await brush.focus();
    await page.keyboard.press("Shift+ArrowLeft");
    await page.keyboard.press("Shift+ArrowLeft");
    await expect(page.getByRole("button", { name: /^Remove filter order_date: Jan 2025 – Oct 2025$/ })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("button", { name: /^Remove filter order_date/ })).toHaveCount(0);

    // Review Focus 1: a product × month with no rows empties the page, nothing reads as 0
    const { product, month } = emptyProductMonth();
    await page.locator('[data-block="rank_bars:unit_cost:product:-"]').getByRole("button", { name: new RegExp(`^${product}`) }).click();
    await brush.focus();
    for (let i = 0; i < 11; i++) await page.keyboard.press("Shift+ArrowLeft");
    for (let i = 0; i < month; i++) await page.keyboard.press("ArrowRight");
    await expect(page.locator(".dv-headline")).toHaveText("No rows match these filters.");
    await expect(kpiRows(page)).toHaveText("—");
    await expect(page.getByText("No rows for these filters.").first()).toBeVisible();
  });

  test("undo, redo and memory", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("nodux-theme", "dark"));
    await openSample(page, "Customer survey");
    await blocks(page).nth(1).getByRole("button", { name: /^Options for/ }).click();
    await page.getByRole("menuitem", { name: "Hide this block" }).click();
    await expect(blocks(page)).toHaveCount(5);
    await page.keyboard.press("Control+z");
    await expect(blocks(page)).toHaveCount(6);
    await expect(page.getByText("Undone: hidden block")).toBeVisible();
    await page.keyboard.press("Control+y");
    await expect(blocks(page)).toHaveCount(5);
    await expectNoSeriousA11yViolations(page);
    // saved 300 ms after the change; the same file brings it back
    await page.waitForTimeout(600);
    await page.reload();
    await page.locator('input[type="file"]').setInputFiles(SURVEY);
    await page.getByRole("button", { name: "Explore" }).click();
    await expect(blocks(page)).toHaveCount(5);
    await expect(page.getByRole("region", { name: "Hidden blocks" })).toBeVisible();
    await page.getByRole("button", { name: "Restore automatic layout" }).click();
    await expect(blocks(page)).toHaveCount(6);
  });

  test("drill and Why?", async ({ page }) => {
    await openSample(page, "Retail sales");
    const rank = page.locator('[data-block="rank_bars:unit_cost:category:-"]');
    await rank.getByRole("button", { name: "Why?" }).click();
    await expect(rank.getByRole("dialog").locator("li")).toHaveCount(2);
    await page.keyboard.press("Escape");
    const first = rank.locator(".dv-brow__btn").first();
    const label = (await first.locator(".dv-brow__name").innerText()).trim();
    await first.focus();
    await page.keyboard.press("m");
    await page.getByRole("menuitem", { name: "Drill down by region" }).click();
    const crumbs = page.getByRole("navigation", { name: "Drill-down path" });
    await expect(crumbs).toContainText("All");
    await expect(crumbs).toContainText(label);
    // the drilled block regroups by region (order follows the values)
    await expect.poll(async () => (await rank.locator(".dv-brow__name").allInnerTexts()).sort()).toEqual([
      "East",
      "North",
      "South",
      "West",
    ]);
    await crumbs.getByRole("button", { name: "All" }).click();
    await expect(crumbs).toHaveCount(0);
  });

  test("the bar menu keeps focus while the pointer moves over other bars", async ({ page }) => {
    test.skip(test.info().project.name !== "desktop", "hover needs a mouse");
    await openSample(page, "Retail sales");
    const rank = page.locator('[data-block="rank_bars:unit_cost:category:-"]');
    await rank.locator(".dv-brow__btn").first().focus();
    await page.keyboard.press("m");
    const items = page.getByRole("menuitem");
    await expect(items.first()).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(items.nth(1)).toBeFocused();
    // linked hover re-renders every block; the open menu must not jump back
    const other = page.locator('[data-block="rank_bars:unit_cost:product:-"] .dv-brow__btn').nth(2);
    await other.scrollIntoViewIfNeeded();
    const box = (await other.boundingBox())!;
    await page.mouse.move(box.x + 20, box.y + box.height / 2, { steps: 4 });
    await expect(page.locator(".dv-tip")).toHaveCount(1);
    await expect(items.nth(1)).toBeFocused();
  });

  test("weak file", async ({ page }) => {
    await page.goto("/upload");
    await page.locator('input[type="file"]').setInputFiles(WEAK);
    await page.getByRole("button", { name: "Explore" }).click();
    await expect(page.locator(".dv-headline")).toBeVisible();
    await expect(page.locator(".dv-headline")).toHaveText("60 rows across 2 columns");
    await expect(page.getByRole("button", { name: "Why?" })).toHaveCount(0);
    await expect(page.getByRole("slider")).toHaveCount(0);
  });
});
