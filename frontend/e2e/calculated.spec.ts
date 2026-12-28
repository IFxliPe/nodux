import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { appEn } from "../src/lib/i18n/app/en";
import { appEs } from "../src/lib/i18n/app/es";
import { collectErrors, expectNoHorizontalScroll, expectNoSeriousA11yViolations } from "./helpers";

const SAMPLES = path.resolve(__dirname, "../public/samples");
const SURVEY = path.join(SAMPLES, "nodux-survey-sample-synthetic.csv");
const RETAIL = path.join(SAMPLES, "nodux-retail-sample-synthetic.csv");
const COUNTRIES = path.join(SAMPLES, "nodux-countries-lookup-synthetic.csv");
const NOTE = "Ask the team";

type Row = Record<string, string>;
type Copy = typeof appEn;

/** The CSV read here: every expected figure is counted by the test, not by the app. */
function rows(file: string): Row[] {
  const [header, ...lines] = readFileSync(file, "utf8").trim().split(/\r?\n/);
  const names = header.split(",");
  return lines.map((line) => Object.fromEntries(line.split(",").map((cell, i) => [names[i], cell])));
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const weekdayOf = (row: Row) => WEEKDAYS[new Date(`${row.order_date}T00:00:00Z`).getUTCDay()];
const ageBetween = (low: number, high: number) =>
  rows(SURVEY).filter((row) => row.age !== "" && Number(row.age) >= low && Number(row.age) < high).length;

/** Mean of quantity × unit_price in whole cents, so no float error piles up. */
function meanRevenue(of: Row[]): string {
  const cents = of.map((row) => Number(row.quantity) * Math.round(Number(row.unit_price) * 100));
  return (cents.reduce((a, b) => a + b, 0) / of.length / 100).toFixed(2);
}

const fill = (text: string, values: Record<string, string>) =>
  text.replace(/\{(\w+)\}/g, (_, key: string) => values[key] ?? "");
const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const headline = (page: Page) => page.locator(".dv-headline");
const kpiRows = (page: Page) => page.locator(".dv-kpi").first().locator(".dv-kpi__value");
const blockOn = (page: Page, column: string) => page.locator(`.dv-grid > [data-block*=":${column}:"]`).first();
const bar = (page: Page, column: string, value: string) =>
  blockOn(page, column).getByRole("button", { name: new RegExp(`^${literal(value)}`) });
const removeButton = (page: Page, name: string, t: Copy = appEn) =>
  page.getByRole("button", { name: fill(t.calculated.removeNamed, { name }), exact: true });

async function openSample(page: Page, sample: "sales" | "survey", t: Copy = appEn) {
  await page.goto("/upload");
  await page.getByRole("button", { name: fill(t.upload.trySample, { label: t.upload.samples[sample] }) }).click();
  await expect(headline(page)).toBeVisible();
}

/** The form for a new column: opened with **Add column** on the Dashboard, or already open. */
function form(page: Page, t: Copy = appEn) {
  const c = t.calculated;
  const box = page.locator("form", { has: page.getByRole("heading", { name: c.toggle }) });
  const formula = box.getByRole("textbox", { name: c.formula, exact: true });
  const name = box.getByRole("textbox", { name: c.name, exact: true });
  const submit = box.getByRole("button", { name: c.add, exact: true });
  const kind = (which: "formula" | "date_part" | "ranges") => box.getByRole("radio", { name: c.types[which] }).check();
  return {
    box,
    formula,
    name,
    submit,
    kind,
    alert: box.getByRole("alert"),
    insert: (column: string) => box.getByRole("button", { name: fill(c.insertNamed, { name: column }), exact: true }),
    async addFormula(called: string, text: string) {
      await formula.fill(text);
      await name.fill(called);
      await submit.click();
    },
    async addPart(part: "weekday" | "month", called?: string) {
      await kind("date_part");
      await box.getByLabel(c.part, { exact: true }).selectOption(part);
      if (called !== undefined) await name.fill(called);
      await submit.click();
    },
    async addRanges(called: string, column: string, edges: string) {
      await kind("ranges");
      await box.getByLabel(c.numberColumn, { exact: true }).selectOption(column);
      await box.getByLabel(c.edges, { exact: true }).fill(edges);
      await name.fill(called);
      await submit.click();
    },
  };
}

const openForm = (page: Page, t: Copy = appEn) =>
  page.getByRole("button", { name: t.calculated.button, exact: true }).click();
const toColumns = (page: Page, t: Copy = appEn) => page.getByRole("button", { name: t.upload.back }).click();
const explore = (page: Page) => page.getByRole("button", { name: "Explore", exact: true }).click();

async function backOnDashboard(page: Page, added: string, t: Copy = appEn) {
  await expect(page.getByText(fill(t.calculated.added, { name: added }))).toBeVisible();
  await expect(headline(page)).toBeVisible();
}

async function addNote(page: Page, column: string, value: string) {
  const block = blockOn(page, column);
  await bar(page, column, value).focus();
  await page.keyboard.press("m");
  await page.getByRole("menuitem", { name: "Add note" }).click();
  await block.getByRole("textbox", { name: "Note" }).fill(NOTE);
  await block.getByRole("button", { name: "Save note" }).click();
  await expect(page.getByText(NOTE)).toBeVisible();
}

/** Names of the calculated columns this browser keeps. */
const savedNames = (page: Page) =>
  page.evaluate(() =>
    Object.keys(localStorage)
      .filter((key) => key.startsWith("nodux-columns:"))
      .flatMap((key) => (JSON.parse(localStorage.getItem(key)!) as { name: string }[]).map((item) => item.name)),
  );

test.describe("calculated columns", () => {
  test("revenue with the insert buttons, from the toolbar and from Ctrl+K", async ({ page }) => {
    const errors = collectErrors(page);
    await openSample(page, "sales");
    await openForm(page);
    const f = form(page);
    await expect(page.getByRole("heading", { name: "Add a calculated column" })).toBeFocused();
    await f.insert("quantity").click();
    await expect(f.formula).toBeFocused();
    await page.keyboard.type(" * ");
    await f.insert("unit_price").click();
    await expect(f.formula).toHaveValue("[quantity] * [unit_price]");
    await f.name.fill("revenue");
    await f.submit.click();
    await backOnDashboard(page, "revenue");
    await expect(blockOn(page, "revenue")).toBeVisible();
    const tile = page.locator(".dv-kpi", { hasText: "revenue" }).first();
    await expect(tile).toContainText(meanRevenue(rows(RETAIL)));

    await page.keyboard.press("Control+k");
    await page.keyboard.type("calculated");
    await page.getByRole("option", { name: "Add a calculated column…" }).click();
    await expect(page.getByRole("heading", { name: "Add a calculated column" })).toBeFocused();
    await f.box.getByRole("button", { name: "Cancel" }).click();
    await expect(headline(page)).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("weekday: a Dashboard dimension, a filter and an Ask answer", async ({ page }) => {
    const errors = collectErrors(page);
    await openSample(page, "sales");
    const f = form(page);
    await openForm(page);
    await f.addFormula("revenue", "quantity * unit_price");
    await backOnDashboard(page, "revenue");
    await openForm(page);
    await f.addPart("weekday");
    await backOnDashboard(page, "weekday");

    await expect(page.locator('.dv-grid > [data-block="rank_bars:revenue:weekday:-"]')).toBeVisible();
    await bar(page, "weekday", "Monday").click();
    const mondays = rows(RETAIL).filter((row) => weekdayOf(row) === "Monday");
    await expect(kpiRows(page)).toHaveText(String(mondays.length));

    const nav = page.getByRole("navigation", { name: "Explorer pages" });
    await nav.getByRole("button", { name: "Ask" }).click();
    await page.getByLabel("Ask a question about this file").fill("average revenue by weekday");
    await page.getByRole("search").getByRole("button", { name: "Ask" }).click();
    await expect(page.locator("#ask-answer-title")).toHaveText(/^Average of revenue by weekday/);
    const best = WEEKDAYS.map((day) => ({
      day,
      mean: Number(meanRevenue(rows(RETAIL).filter((row) => weekdayOf(row) === day))),
    })).sort((a, b) => b.mean - a.mean)[0];
    await expect(page.getByRole("list", { name: "Average of revenue" }).getByRole("listitem").first()).toHaveAccessibleName(
      new RegExp(`${best.day}.*${literal(best.mean.toFixed(2))}`),
    );
    expect(errors).toEqual([]);
  });

  test("an edited Dashboard takes the new column in and keeps its filter and note", async ({ page }) => {
    const errors = collectErrors(page);
    const women = rows(SURVEY).filter((row) => row.gender === "female").length;
    await openSample(page, "survey");
    await addNote(page, "gender", "female");
    await bar(page, "gender", "female").click();
    await expect(kpiRows(page)).toHaveText(String(women));
    await openForm(page);
    await form(page).addRanges("age range", "age", "30; 45; 60");
    await backOnDashboard(page, "age range");

    const check = async () => {
      await expect(blockOn(page, "age range")).toBeVisible();
      await expect(kpiRows(page)).toHaveText(String(women));
      await expect(page.getByText(NOTE)).toBeVisible();
    };
    await check();
    await page.reload();
    await openSample(page, "survey");
    await check();
    expect(errors).toEqual([]);
  });

  test("a new column with the name of a removed one starts clean", async ({ page }) => {
    const errors = collectErrors(page);
    await openSample(page, "survey");
    await openForm(page);
    await form(page).addRanges("band", "age", "30; 45; 60");
    await backOnDashboard(page, "band");
    await addNote(page, "band", "30 – < 45");
    await bar(page, "band", "30 – < 45").click();
    await expect(kpiRows(page)).toHaveText(String(ageBetween(30, 45)));

    await toColumns(page);
    await removeButton(page, "band").click();
    await expect(page.getByText("Column band removed.")).toBeVisible();
    await page.getByRole("button", { name: "Add a calculated column", exact: true }).click();
    await form(page).addRanges("band", "age", "50");
    await expect(page.getByText("Column band added.")).toBeVisible();
    await explore(page);
    await expect(blockOn(page, "band")).toBeVisible();
    await expect(kpiRows(page)).toHaveText("600");
    await expect(page.getByText(NOTE)).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test("a type change that breaks a formula is refused, also with the form open", async ({ page }) => {
    await page.goto("/upload");
    await page.locator('input[type="file"]').setInputFiles(RETAIL);
    const toggle = page.getByRole("button", { name: "Add a calculated column", exact: true });
    await toggle.click();
    const f = form(page);
    await f.addFormula("revenue", "quantity * unit_price");
    await expect(removeButton(page, "revenue")).toBeVisible();
    await expect(toggle).toBeFocused();

    // the form is open, with something typed, while the type changes
    await toggle.click();
    await f.formula.fill("unit_cost * 2");
    const type = page.getByRole("combobox", { name: "Type of quantity" });
    await type.selectOption("category");
    await page.getByRole("button", { name: "Apply types" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "revenue: quantity is not a number column." })).toBeVisible();
    await expect(type).toHaveValue("");
    await expect(removeButton(page, "revenue")).toBeVisible();
    await expect(f.formula).toHaveValue("unit_cost * 2");

    // a change that breaks nothing takes the column out of the open form
    await page.getByRole("combobox", { name: "Type of unit_cost" }).selectOption("category");
    await page.getByRole("button", { name: "Apply types" }).click();
    await expect(f.insert("unit_cost")).toHaveCount(0);
    await expect(f.insert("unit_price")).toBeVisible();
    await f.name.fill("double");
    await f.submit.click();
    await expect(f.alert).toHaveText("double: unit_cost is not a number column.");
    await expect(f.formula).toHaveValue("unit_cost * 2");
  });

  test("saved columns that no longer fit: a sentence, then they come back", async ({ page }) => {
    const errors = collectErrors(page);
    // an identifier for the backend, a number only when the visitor says so
    const lines = Array.from({ length: 40 }, (_, i) => `${100 + i},${"abcd"[i % 4]},${i * 3 + 1}`);
    const file = {
      name: "codes.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(["code,team,score", ...lines].join("\n")),
    };
    const asNumber = async () => {
      await page.getByRole("combobox", { name: "Type of code" }).selectOption("number");
      await page.getByRole("button", { name: "Apply types" }).click();
    };
    const sentence = page.getByText(appEn.calculated.savedRefused);
    await page.goto("/upload");
    await page.locator('input[type="file"]').setInputFiles(file);
    await asNumber();
    await page.getByRole("button", { name: "Add a calculated column", exact: true }).click();
    await form(page).addFormula("double", "code * 2");
    await expect(removeButton(page, "double")).toBeVisible();

    await page.reload();
    await page.locator('input[type="file"]').setInputFiles(file);
    await expect(sentence).toBeVisible();
    await expect(removeButton(page, "double")).toHaveCount(0);
    expect(await savedNames(page)).toEqual(["double"]);
    await asNumber();
    await expect(removeButton(page, "double")).toBeVisible();
    await expect(sentence).toHaveCount(0);
    expect(errors.filter((text) => !text.includes("status of 422"))).toEqual([]);
  });

  test("a shared link carries the columns; the recipient's own stay until Keep", async ({ page, browser }) => {
    const errors = collectErrors(page);
    await openSample(page, "survey");
    await openForm(page);
    await form(page).addFormula("yearly", "monthly_spend * 12");
    await backOnDashboard(page, "yearly");
    await page.getByRole("button", { name: "Share", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Share this view" });
    await expect(dialog).toContainText("The link holds column names, formulas, filters");
    await expect(dialog.getByLabel("Link", { exact: true })).toHaveValue(/#view=1\./);
    const link = await dialog.getByLabel("Link", { exact: true }).inputValue();

    const other = await recipient(browser);
    const p = other.page;
    await openSample(p, "survey");
    await openForm(p);
    await form(p).addFormula("mine", "age * 2");
    await backOnDashboard(p, "mine");

    await p.goto(link);
    await expect(blockOn(p, "yearly")).toBeVisible();
    await expect(blockOn(p, "mine")).toHaveCount(0);
    expect(await savedNames(p)).toEqual(["mine"]);
    await p.getByRole("button", { name: "Open my own dashboard" }).click();
    await expect(blockOn(p, "mine")).toBeVisible();
    await expect(blockOn(p, "yearly")).toHaveCount(0);
    expect(await savedNames(p)).toEqual(["mine"]);

    // a column added in the shared view joins their own list, not the link's
    await p.goto(link);
    await expect(blockOn(p, "yearly")).toBeVisible();
    await openForm(p);
    await form(p).addFormula("third", "nps + 1");
    await backOnDashboard(p, "third");
    expect(await savedNames(p)).toEqual(["mine", "third"]);
    expect(p.url()).not.toContain("#view");

    await p.goto(link);
    await expect(blockOn(p, "yearly")).toBeVisible();
    await p.getByRole("button", { name: "Keep and replace my saved dashboard" }).click();
    await expect.poll(() => savedNames(p)).toEqual(["yearly"]);
    await p.reload();
    await openSample(p, "survey");
    await expect(blockOn(p, "yearly")).toBeVisible();
    expect([...errors, ...other.errors]).toEqual([]);
  });

  test("a join keeps the column, and so does Undo join", async ({ page }) => {
    const errors = collectErrors(page);
    await page.goto("/upload");
    await page.locator('input[type="file"]').setInputFiles(SURVEY);
    await page.getByRole("button", { name: "Add a calculated column", exact: true }).click();
    await form(page).addFormula("yearly", "monthly_spend * 12");
    await expect(removeButton(page, "yearly")).toBeVisible();

    await page.getByRole("button", { name: "Add columns from another file" }).click();
    const section = page.locator("section", { has: page.getByRole("heading", { name: "Add columns from another file" }) });
    await section.locator('input[type="file"]').setInputFiles(COUNTRIES);
    await expect(page.getByRole("radio").first()).toBeChecked();
    await page.getByRole("button", { name: "Add columns", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "Joined with" })).toBeVisible();
    // 11 columns of the survey, 4 of the lookup, 1 calculated
    await expect(page.locator("#profile-title + p")).toContainText("16 columns");
    await expect(removeButton(page, "yearly")).toBeVisible();
    await explore(page);
    await expect(blockOn(page, "yearly")).toBeVisible();

    await toColumns(page);
    await page.getByRole("button", { name: "Undo join" }).click();
    await expect(page.locator("#profile-title + p")).toContainText("12 columns");
    await expect(removeButton(page, "yearly")).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("an API without calculated columns: no button, no section", async ({ page }) => {
    const errors = collectErrors(page);
    // v0.14.0 is live for a while after the web app: its profile has no fingerprint
    await page.route("**/api/v1/datasets/profile", async (route) => {
      const response = await route.fetch();
      const body = (await response.json()) as Record<string, unknown>;
      delete body.fingerprint;
      await route.fulfill({ response, json: body });
    });
    await openSample(page, "sales");
    await expect(page.getByRole("button", { name: "Share", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Add column", exact: true })).toHaveCount(0);
    await page.keyboard.press("Control+k");
    await page.keyboard.type("calculated");
    await expect(page.getByRole("option", { name: "Add a calculated column…" })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await toColumns(page);
    await expect(page.getByRole("button", { name: "Explore", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Add a calculated column", exact: true })).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  for (const theme of ["light", "dark"] as const) {
    test(`Spanish, ${theme}: section, error and weekdays speak Spanish`, async ({ page }) => {
      const t = appEs as Copy;
      const c = t.calculated;
      await page.addInitScript((value) => {
        localStorage.setItem("nodux-locale", "es");
        localStorage.setItem("nodux-theme", value);
      }, theme);
      await openSample(page, "sales", t);
      await openForm(page, t);
      const f = form(page, t);
      await f.addFormula("ingresos", "quantity *");
      await expect(f.alert).toHaveText(new RegExp(`^${literal(c.reasons.syntax).replace("\\{value\\}", "\\d+")}$`));
      await expect(f.formula).toHaveValue("quantity *");
      await expectNoSeriousA11yViolations(page);
      await expectNoHorizontalScroll(page);
      const english = [appEn.calculated, appEs.calculated].map((d) =>
        [d.toggle, d.intro, d.insert, d.formulaHint.split("{")[0], d.blankHint, d.add, d.cancel, ...Object.values(d.types)],
      );
      const lines = (await f.box.innerText()).split("\n").map((line) => line.trim());
      // words that are the same in both languages would prove nothing
      expect(english[0].filter((line, i) => line !== english[1][i] && lines.some((l) => l === line || l.startsWith(`${line} `)))).toEqual([]);

      await f.addPart("weekday", c.parts.weekday.toLowerCase());
      await backOnDashboard(page, c.parts.weekday.toLowerCase(), t);
      const block = blockOn(page, c.parts.weekday.toLowerCase());
      await expect(block.getByRole("button", { name: /^lunes/ })).toBeVisible();
      await expect(block.getByRole("button", { name: /^Monday/ })).toHaveCount(0);
      await expectNoSeriousA11yViolations(page);
      await expectNoHorizontalScroll(page);
    });
  }
});

/** The person who gets a link: another browser with nothing saved in it. */
async function recipient(browser: Browser) {
  const { viewport, isMobile, hasTouch, userAgent } = test.info().project.use;
  const context = await browser.newContext({ viewport, isMobile, hasTouch, userAgent });
  const page = await context.newPage();
  return { page, errors: collectErrors(page) };
}
