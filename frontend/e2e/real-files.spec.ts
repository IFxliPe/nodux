import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { appEn } from "../src/lib/i18n/app/en";
import { appEs } from "../src/lib/i18n/app/es";
import { collectErrors, expectNoHorizontalScroll, expectNoSeriousA11yViolations } from "./helpers";

/** Synthetic files with the columns of a form, an order export and a yearly panel. */
const FORMS = path.resolve(__dirname, "fixtures/forms-fr.csv");
const ORDERS = path.resolve(__dirname, "fixtures/orders.csv");
const PANEL = path.resolve(__dirname, "fixtures/panel-years.tsv");

type Copy = typeof appEn;

const PANEL_ROWS = readFileSync(PANEL, "utf8")
  .trim()
  .split(/\r?\n/)
  .slice(1)
  .map((line) => line.split("\t"))
  .map(([country, continent, year, lifeExp]) => ({ country, continent, year, tenths: Math.round(Number(lifeExp) * 10) }));
const YEARS = [...new Set(PANEL_ROWS.map((row) => row.year))].sort();

/** Counted here in whole tenths, never by the app. */
function meanLifeExp(keep: (row: (typeof PANEL_ROWS)[number]) => boolean): string {
  const rows = PANEL_ROWS.filter(keep);
  const mean = rows.reduce((sum, row) => sum + row.tenths, 0) / rows.length / 10;
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(mean);
}

const headline = (page: Page) => page.locator(".dv-headline");
const kpi = (page: Page, label: string) => page.locator(".dv-kpi", { has: page.getByText(label, { exact: true }) });
const kpiRows = (page: Page) => page.locator(".dv-kpi").first().locator(".dv-kpi__value");
const profileRow = (page: Page, column: string) =>
  page.getByRole("row").filter({ has: page.getByRole("rowheader", { name: column, exact: true }) });

async function choose(page: Page, file: string) {
  await page.goto("/upload");
  await page.locator('input[type="file"]').first().setInputFiles(file);
  await expect(page.getByRole("table").first()).toBeVisible();
}

async function explore(page: Page, t: Copy = appEn) {
  await page.getByRole("button", { name: t.profile.explore, exact: true }).click();
  await expect(headline(page)).toBeVisible();
}

const toPage = (page: Page, name: string) =>
  page.getByRole("navigation", { name: appEn.explorer.nav }).getByRole("button", { name, exact: true }).click();

async function ask(page: Page, question: string) {
  await page.getByLabel("Ask a question about this file").fill(question);
  await page.getByRole("search").getByRole("button", { name: "Ask" }).click();
}

test.describe("files as people have them", () => {
  test("a Google Forms export has a trend and a time filter", async ({ page }) => {
    const errors = collectErrors(page);
    await choose(page, FORMS);
    await expect(profileRow(page, "Budget mensuel")).toContainText(appEn.reading.no_answer_words);
    await explore(page);
    await expect(kpiRows(page)).toHaveText("120");
    await expect(kpi(page, "Average Budget mensuel")).toBeVisible();
    const trend = page.locator('.dv-grid > [data-block^="trend:"]').first();
    await expect(trend).toBeVisible();
    // a dash on this line is measured in screen pixels and cuts it on a wide chart
    await expect(trend.locator(".dv-trend__line")).toHaveCSS("stroke-dasharray", "none");
    await page.getByRole("slider", { name: "Time range on Horodateur" }).first().focus();
    await page.keyboard.press("Shift+ArrowLeft");
    await expect(kpiRows(page)).not.toHaveText("120");
    await expect(page.getByRole("button", { name: /^Remove filter Horodateur: Jan 2025 – / })).toBeVisible();
    await expectNoHorizontalScroll(page);
    expect(errors).toEqual([]);
  });

  test("codes are counted, never averaged, and the profile says why", async ({ page }) => {
    await choose(page, ORDERS);
    for (const code of ["InvoiceNo", "CustomerID", "Postal Code"]) {
      await expect(profileRow(page, code)).toContainText(appEn.reading.code);
    }
    await expect(profileRow(page, "Postal Code")).toContainText("02458"); // the zero stays
    await expect(profileRow(page, "Sales")).not.toContainText(appEn.reading.code);
    await explore(page);
    await expect(headline(page)).toContainText("Sales");
    await expect(page.locator(".dv-kpi__label")).toHaveText(["Rows", "Average Sales"]);
    await toPage(page, "Columns");
    await expect(page.getByText(appEn.reading.code)).toHaveCount(3);
  });

  test("a year column is time until the visitor says it is a number", async ({ page }) => {
    await choose(page, PANEL);
    const year = profileRow(page, "year");
    await expect(year).toContainText(appEn.reading.year);
    await explore(page);
    await expect(headline(page)).toHaveText(/^lifeExp rose .* from 1952 to 2007$/);
    await expect(page.locator(".dv-kpi__label")).toHaveText(["Rows", "Average lifeExp"]);
    await expect(page.locator('.dv-grid > [data-block^="trend:lifeExp"] .dv-trend__dot')).toHaveCount(YEARS.length);
    await toPage(page, "Trends");
    await page.getByText(appEn.explorer.showAsTable).click();
    await expect(page.getByRole("table").getByRole("row")).toHaveCount(YEARS.length + 1);

    await page.getByRole("button", { name: appEn.upload.back }).click();
    await page.getByLabel("Type of year").selectOption("integer");
    await page.getByRole("button", { name: appEn.profile.applyTypes }).click();
    await expect(year).toContainText(appEn.profile.changed);
    await expect(year).not.toContainText(appEn.reading.year);
    await explore(page);
    await expect(kpi(page, "Average year").locator(".dv-kpi__value")).toHaveText(/^1,?979\.50?$/);
  });

  test("Ask answers by year and filters on a year", async ({ page }) => {
    await choose(page, PANEL);
    await explore(page);
    await toPage(page, "Ask");
    await ask(page, "average lifeExp by year");
    await expect(page.locator("#ask-answer-title")).toHaveText("Average of lifeExp per year");
    await page.getByText(appEn.explorer.showAsTable).click();
    const rows = page.getByRole("table").getByRole("row");
    await expect(rows).toHaveCount(YEARS.length + 1);
    await expect(rows.nth(1)).toContainText("1952");
    await expect(rows.nth(1)).toContainText(meanLifeExp((row) => row.year === "1952"));

    await ask(page, "average lifeExp where year > 1990");
    await expect(page.locator("#ask-answer-title")).toHaveText("Average of lifeExp where year > 1990");
    await expect(page.getByTestId("ask-number")).toHaveText(meanLifeExp((row) => Number(row.year) > 1990));

    // the builder offers the only grain, and a filter value as the column shows it
    await page.getByRole("button", { name: "Edit" }).click();
    const builder = page.getByRole("form", { name: "Query builder" });
    await builder.getByLabel("Group by").selectOption("year");
    await expect(builder.getByLabel(appEn.ask.timeGrain)).toHaveValue("year");
    await builder.getByLabel("Group by").selectOption("");
    await builder.getByLabel("Filter 1 operator").selectOption("eq");
    await builder.getByLabel("Filter 1 value").fill("2007");
    await builder.getByRole("button", { name: "Run" }).click();
    await expect(page.getByTestId("ask-number")).toHaveText(meanLifeExp((row) => row.year === "2007"));
  });

  test("part of a date: a year column only has years", async ({ page }) => {
    await choose(page, PANEL);
    const c = appEn.calculated;
    await page.getByRole("button", { name: c.toggle, exact: true }).click();
    const form = page.locator("form", { has: page.getByRole("heading", { name: c.toggle }) });
    await form.getByRole("radio", { name: c.types.date_part }).check();
    await expect(form.getByLabel(c.part, { exact: true }).getByRole("option")).toHaveText([c.parts.year]);
    await form.getByRole("textbox", { name: c.name, exact: true }).fill("survey year");
    await form.getByRole("button", { name: c.add, exact: true }).click();
    await expect(profileRow(page, "survey year")).toContainText(`${YEARS.length}`);
  });

  for (const theme of ["light", "dark"] as const) {
    test(`notes in Spanish and accessible profile (${theme})`, async ({ page }) => {
      const errors = collectErrors(page);
      await page.addInitScript((mode) => {
        localStorage.setItem("nodux-locale", "es");
        localStorage.setItem("nodux-theme", mode);
      }, theme);
      await choose(page, ORDERS);
      await expect(page.getByText(appEs.upload.limits)).toBeVisible();
      await expect(page.getByText(appEs.reading.code)).toHaveCount(3);
      await expectNoSeriousA11yViolations(page);
      await expectNoHorizontalScroll(page);
      expect(errors).toEqual([]);
    });
  }

  test("a type this version cannot read gets a sentence that says what to do", async ({ page }) => {
    await page.goto("/upload");
    await page.locator('input[type="file"]').first().setInputFiles({
      name: "old.ods", mimeType: "application/vnd.oasis.opendocument.spreadsheet", buffer: Buffer.from("PK"),
    });
    await expect(page.getByText(appEn.errors.unsupported_file_type)).toBeVisible();
  });
});
