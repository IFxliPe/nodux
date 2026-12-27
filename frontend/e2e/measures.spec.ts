import path from "node:path";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { appEn } from "../src/lib/i18n/app/en";
import { appEs } from "../src/lib/i18n/app/es";
import { collectErrors, expectNoHorizontalScroll, expectNoSeriousA11yViolations } from "./helpers";

const SURVEY = path.resolve(__dirname, "../public/samples/nodux-survey-sample-synthetic.csv");
const PICK = "Satisfaction (0-10)";
const LINE = "6 of 23 number columns are measured here.";

type Copy = typeof appEn;

const fill = (text: string, values: Record<string, string>) =>
  text.replace(/\{(\w+)\}/g, (_, key: string) => values[key] ?? "");

async function openSample(page: Page, sample: "messy" | "survey", t: Copy = appEn) {
  await page.goto("/upload");
  await page.getByRole("button", { name: fill(t.upload.trySample, { label: t.upload.samples[sample] }) }).click();
  await expect(page.locator(".dv-headline")).toBeVisible();
}

const measuresButton = (page: Page) => page.getByRole("button", { name: "Measures", exact: true });
const dialogOf = (page: Page) => page.getByRole("dialog", { name: "Choose measures" });
const box = (page: Page, name: string) => dialogOf(page).getByRole("checkbox", { name });
const kpis = (page: Page) => page.getByRole("region", { name: "Key figures" });
const rowCount = (page: Page) => kpis(page).locator(".dv-kpi__value").first();
const blocksWith = (page: Page, column: string) => page.locator(`.dv-grid > [data-block*="${column}"]`);
const chips = (page: Page) => page.locator(".dv-filters__chips");

/** Untick, tick, Apply; back when the dialog has closed. */
async function swap(page: Page, out: string, into: string) {
  await measuresButton(page).click();
  await box(page, out).uncheck();
  await box(page, into).check();
  await dialogOf(page).getByRole("button", { name: "Apply" }).click();
  await expect(dialogOf(page)).toHaveCount(0);
}

/** Text of this browser's saved dashboard ("" when none). */
const saved = (page: Page) =>
  page.evaluate(() => Object.entries(localStorage).find(([k]) => k.startsWith("nodux-dashboard:"))?.[1] ?? "");

/** One entry per /dashboard request: did it carry chosen measures? */
function watchPacks(page: Page): boolean[] {
  const sent: boolean[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/datasets/dashboard") && request.method() === "POST")
      sent.push(request.postData()?.includes('name="measures"') ?? false);
  });
  return sent;
}

async function recipient(browser: Browser) {
  const context = await browser.newContext();
  const page = await context.newPage();
  return { page, errors: collectErrors(page) };
}

test.describe("dashboard measures", () => {
  test("choose a measure under a filter, reopen it with one request, back to automatic", async ({ page }) => {
    test.setTimeout(60_000);
    const errors = collectErrors(page);
    const packs = watchPacks(page);
    const explored = page.waitForResponse((r) => r.url().endsWith("/datasets/explore") && r.ok());
    await openSample(page, "messy");
    const { profile } = (await (await explored).json()) as {
      profile: { columns: { name: string; numeric: { mean: number } | null; top_values: { value: string; count: number }[] }[] };
    };
    await expect(page.getByText(LINE)).toBeVisible();
    await expect(blocksWith(page, PICK)).toHaveCount(0);

    // the figure of the new KPI is the one the column profile gives
    await swap(page, "Achats / an", PICK);
    await expect(measuresButton(page)).toBeFocused();
    await expect(page.getByText(LINE)).toHaveCount(0);
    await expect(blocksWith(page, PICK).first()).toContainText(PICK);
    const mean = profile.columns.find((column) => column.name === PICK)!.numeric!.mean;
    await expect(kpis(page)).toContainText(`Average ${PICK}`);
    await expect(kpis(page)).toContainText(mean.toFixed(2));
    await expect(blocksWith(page, "Achats / an")).toHaveCount(0);

    // a filter stays on, with the same rows, when the measures change
    const top = profile.columns.find((column) => column.name === "Achats (tranche)")!.top_values[0];
    const rows = top.count.toLocaleString("en");
    const share = page.locator('.dv-grid [data-block^="share:-:Achats (tranche)"]');
    await share.getByRole("button", { name: new RegExp(`^${top.value}\\b`) }).click();
    await expect(chips(page).getByRole("listitem")).toHaveCount(1);
    await expect(rowCount(page)).toHaveText(rows);
    const chip = await chips(page).innerText();
    await swap(page, PICK, "Achats / an");
    await swap(page, "Achats / an", PICK);
    await expect(rowCount(page)).toHaveText(rows);
    expect(await chips(page).innerText()).toBe(chip);
    await expectNoHorizontalScroll(page);

    await expect.poll(() => saved(page)).toContain(PICK);
    packs.length = 0;
    await openSample(page, "messy");
    await expect(blocksWith(page, PICK).first()).toBeVisible();
    await expect(rowCount(page)).toHaveText(rows);
    await expect(page.getByRole("heading", { name: "About this data" })).toBeVisible();
    expect(packs).toEqual([true]);

    await measuresButton(page).click();
    await dialogOf(page).getByRole("button", { name: "Back to automatic" }).click();
    await expect(page.getByText(LINE)).toBeVisible();
    await expect(blocksWith(page, PICK)).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test("Ctrl+K uses a column as a measure", async ({ page }) => {
    await openSample(page, "messy");
    await page.keyboard.press("Control+k");
    await page.keyboard.type("use satisfaction (0-10) as a measure");
    const palette = page.getByRole("dialog", { name: "Command palette" });
    await expect(palette.getByRole("option").first()).toHaveText(new RegExp("Use Satisfaction \\(0-10\\) as a measure"));
    await page.keyboard.press("Enter");
    await expect(page.locator(".dv-toolbar__said")).toContainText(PICK);
    await expect(blocksWith(page, PICK).first()).toBeVisible();
  });

  test("the seventh is refused, Escape gives the focus back", async ({ page }) => {
    await openSample(page, "messy");
    await measuresButton(page).click();
    await expect(dialogOf(page).getByRole("checkbox")).toHaveCount(23);
    await expect(dialogOf(page).getByRole("checkbox", { checked: true })).toHaveCount(6);
    await expect(box(page, PICK)).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(dialogOf(page)).toHaveCount(0);
    await expect(measuresButton(page)).toBeFocused();
  });

  test("a measure whose type changed: said once, the dimensions stay", async ({ page }) => {
    await page.goto("/upload");
    await page.locator('input[type="file"]').setInputFiles(SURVEY);
    const explore = page.getByRole("button", { name: "Explore", exact: true });
    await explore.click();
    await expect(page.locator(".dv-headline")).toBeVisible();
    await page.getByRole("button", { name: "Dimensions", exact: true }).click();
    const dimensions = page.getByRole("dialog", { name: "Choose dimensions" });
    await dimensions.getByRole("checkbox", { name: /subscribed/ }).uncheck();
    await dimensions.getByRole("checkbox", { name: /channel/ }).check();
    await dimensions.getByRole("button", { name: "Apply" }).click();
    await expect(blocksWith(page, ":channel:").first()).toBeVisible();
    await measuresButton(page).click();
    await box(page, "age").uncheck();
    await dialogOf(page).getByRole("button", { name: "Apply" }).click();
    await expect(dialogOf(page)).toHaveCount(0);
    await expect.poll(() => saved(page)).toMatch(/"measures":\[[^\]]*"satisfaction"/);

    await page.getByRole("button", { name: appEn.upload.back }).click();
    await page.getByLabel("Type of satisfaction").selectOption("category");
    await page.getByRole("button", { name: "Apply types" }).click();
    await expect(page.getByLabel("Type of satisfaction")).toHaveValue("category");
    await explore.click();
    await expect(
      page.getByText("No longer available: satisfaction. The automatic choice is used instead."),
    ).toBeVisible();
    await expect(blocksWith(page, ":channel:").first()).toBeVisible();
    await expect(blocksWith(page, ":subscribed:")).toHaveCount(0);
    await page.getByRole("button", { name: appEn.upload.back }).click();
    await explore.click();
    await expect(page.locator(".dv-headline")).toBeVisible();
    await expect(page.getByText("No longer available")).toHaveCount(0);
  });

  test("six chosen measures and a new formula: it has a block, the chosen one stays", async ({ page }) => {
    await openSample(page, "messy");
    await swap(page, "Achats / an", PICK);
    await page.getByRole("button", { name: appEn.calculated.button, exact: true }).click();
    const form = page.locator("form", { has: page.getByRole("heading", { name: appEn.calculated.toggle }) });
    await form.getByRole("textbox", { name: appEn.calculated.formula, exact: true }).fill(`[${PICK}] * 10`);
    await form.getByRole("textbox", { name: appEn.calculated.name, exact: true }).fill("tenfold");
    await form.getByRole("button", { name: appEn.calculated.add, exact: true }).click();
    await expect(page.getByText(fill(appEn.calculated.added, { name: "tenfold" }))).toBeVisible();
    await expect(blocksWith(page, ":tenfold:").first()).toBeVisible();
    await measuresButton(page).click();
    await expect(box(page, "tenfold")).toBeChecked();
    await expect(box(page, PICK)).toBeChecked();
    await expect(dialogOf(page).getByRole("checkbox", { checked: true })).toHaveCount(6);
  });

  test("a shared link carries the measures and stores nothing", async ({ page, browser }) => {
    test.setTimeout(60_000);
    const errors = collectErrors(page);
    await openSample(page, "messy");
    await swap(page, "Achats / an", PICK);
    await page.getByRole("button", { name: "Share", exact: true }).click();
    const input = page.getByRole("dialog", { name: "Share this view" }).getByLabel("Link", { exact: true });
    await expect(input).toHaveValue(/#view=1\./);

    const other = await recipient(browser);
    const packs = watchPacks(other.page);
    await other.page.goto(await input.inputValue());
    await expect(blocksWith(other.page, PICK).first()).toBeVisible();
    await expect(other.page.getByText(LINE)).toHaveCount(0);
    expect(packs).toEqual([true]);
    await measuresButton(other.page).click();
    await expect(box(other.page, PICK)).toBeChecked();
    await expect(box(other.page, "Achats / an")).not.toBeChecked();
    expect(await saved(other.page)).toBe("");
    expect([...errors, ...other.errors]).toEqual([]);
  });

  test("a failed Dashboard: Columns works, Try again brings the chosen measures", async ({ page }) => {
    await openSample(page, "messy");
    await swap(page, "Achats / an", PICK);
    await expect.poll(() => saved(page)).toContain(PICK);
    await page.route(
      "**/datasets/dashboard",
      (route) => route.fulfill({ status: 500, json: { error: { code: "internal_error", message: "x", details: [] } } }),
      { times: 2 }, // on opening, and again when coming back from Columns
    );
    await page.goto("/upload");
    await page.getByRole("button", { name: "Try Messy Excel" }).click();
    const again = page.getByRole("button", { name: "Try again" });
    await expect(again).toBeVisible();
    await page.getByRole("button", { name: "Columns", exact: true }).click();
    await expect(page.locator(".ex-page").getByText(PICK).first()).toBeVisible();
    await page.getByRole("button", { name: "Dashboard", exact: true }).click();
    await expect(again).toBeVisible();
    await again.click();
    await expect(blocksWith(page, PICK).first()).toBeVisible();
  });

  test("es: the line and the dialog speak Spanish", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("nodux-locale", "es"));
    await openSample(page, "messy", appEs as unknown as Copy);
    await expect(page.getByText("Aquí se miden 6 de 23 columnas numéricas.")).toBeVisible();
    await page.getByRole("button", { name: "Medidas", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Elegir medidas" });
    await expect(dialog.getByRole("button", { name: "Aplicar" })).toBeDisabled();
    await dialog.getByRole("button", { name: "Cancelar" }).click();
    await expect(dialog).toHaveCount(0);
  });

  for (const theme of ["light", "dark"] as const) {
    test(`axe: line and dialog, ${theme}`, async ({ page }) => {
      await page.addInitScript((t) => localStorage.setItem("nodux-theme", t), theme);
      await openSample(page, "messy");
      await expect(page.getByText(LINE)).toBeVisible();
      await expectNoSeriousA11yViolations(page);
      await measuresButton(page).click();
      await expect(dialogOf(page)).toBeVisible();
      await expectNoSeriousA11yViolations(page);
      await expectNoHorizontalScroll(page);
    });
  }
});
