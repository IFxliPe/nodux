import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { collectErrors, expectNoHorizontalScroll, expectNoSeriousA11yViolations } from "./helpers";

const SURVEY = path.resolve(__dirname, "../public/samples/nodux-survey-sample-synthetic.csv");

/** Survey rows with this channel, counted here, not by the app. */
function channelCount(channel: string): number {
  const [header, ...rows] = readFileSync(SURVEY, "utf8").trim().split(/\r?\n/);
  const index = header.split(",").indexOf("channel");
  return rows.filter((row) => row.split(",")[index] === channel).length;
}

async function openSurvey(page: Page) {
  await page.goto("/upload");
  await page.getByRole("button", { name: "Try Customer survey" }).click();
  await expect(page.locator(".dv-headline")).toBeVisible();
}

const blockOn = (page: Page, column: string) => page.locator(`.dv-grid > [data-block*=":${column}:"]`);
const kpiRows = (page: Page) => page.getByRole("region", { name: "Key figures" }).locator(".dv-kpi__value").first();
const dialogOf = (page: Page) => page.getByRole("dialog", { name: "Choose dimensions" });
const openDialog = (page: Page) => page.getByRole("button", { name: "Dimensions", exact: true }).click();

/** A 410 is the planned recovery path: parallel workers share the 8-entry
 * table cache, and an evicted token is resent as the sample. */
const unplanned = (errors: string[]) => errors.filter((e) => !e.includes("status of 410"));

test.describe("dashboard dimensions", () => {
  test("choose a column, keep it after a reload, go back to automatic", async ({ page }) => {
    const errors = collectErrors(page);
    await openSurvey(page);
    await expect(blockOn(page, "subscribed")).not.toHaveCount(0);
    await openDialog(page);
    const dialog = dialogOf(page);
    await expect(dialog.getByRole("checkbox", { name: /subscribed/ })).toBeFocused();
    // the three slots are taken: free one first
    await expect(dialog.getByRole("checkbox", { name: /channel/ })).toBeDisabled();
    await expect(dialog.getByRole("button", { name: "Apply" })).toBeDisabled();
    await dialog.getByRole("checkbox", { name: /subscribed/ }).uncheck();
    await dialog.getByRole("checkbox", { name: /channel/ }).check();
    await dialog.getByRole("button", { name: "Apply" }).click();

    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Dimensions", exact: true })).toBeFocused();
    await expect(blockOn(page, "channel").first()).toBeVisible();
    await expect(blockOn(page, "subscribed")).toHaveCount(0);
    await expect(kpiRows(page)).toHaveText("600");
    await expectNoHorizontalScroll(page);

    // the new dimension filters like any other
    await blockOn(page, "channel").first().getByRole("button", { name: /^web/ }).click();
    await expect(kpiRows(page)).toHaveText(String(channelCount("web")));

    // edits are saved 300 ms after the last one
    await expect
      .poll(() => page.evaluate(() => Object.entries(localStorage).find(([k]) => k.startsWith("nodux-dashboard:"))?.[1] ?? ""))
      .toContain('"channel":[');
    await page.reload();
    await openSurvey(page);
    await expect(blockOn(page, "channel").first()).toBeVisible();
    await expect(kpiRows(page)).toHaveText(String(channelCount("web")));

    await openDialog(page);
    await dialog.getByRole("button", { name: "Back to automatic" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(blockOn(page, "subscribed").first()).toBeVisible();
    await expect(blockOn(page, "channel")).toHaveCount(0);
    await expect(kpiRows(page)).toHaveText("600");
    expect(unplanned(errors)).toEqual([]);
  });

  test("Ctrl+K uses a column as a dimension", async ({ page }) => {
    await openSurvey(page);
    await page.keyboard.press("Control+k");
    await page.keyboard.type("use channel");
    const palette = page.getByRole("dialog", { name: "Command palette" });
    await expect(palette.getByRole("option").first()).toHaveText(/Use channel as a dimension/);
    await page.keyboard.press("Enter");
    // it takes the place of the last key, country
    await expect(page.getByText("Now comparing: subscribed, gender, channel.")).toBeVisible();
    await expect(blockOn(page, "channel").first()).toBeVisible();
    await expect(kpiRows(page)).toHaveText("600");
  });

  test("the dialog keeps the focus and Escape gives it back", async ({ page }) => {
    await openSurvey(page);
    await openDialog(page);
    const dialog = dialogOf(page);
    await expect(dialog.getByRole("checkbox").first()).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(dialog.getByRole("checkbox").first()).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Dimensions", exact: true })).toBeFocused();
  });

  test("a remembered column that is gone: automatic, said once", async ({ page }) => {
    const errors = collectErrors(page);
    await openSurvey(page);
    await openDialog(page);
    await dialogOf(page).getByRole("checkbox", { name: /subscribed/ }).uncheck();
    await dialogOf(page).getByRole("button", { name: "Apply" }).click();
    await expect(dialogOf(page)).toHaveCount(0);
    const stored = () =>
      page.evaluate(() => Object.entries(localStorage).find(([k]) => k.startsWith("nodux-dashboard:")) ?? null);
    await expect.poll(async () => (await stored())?.[1] ?? "").toContain('"keys":["gender","country"]');
    await page.evaluate(([key, value]) => {
      localStorage.setItem(key, JSON.stringify({ ...JSON.parse(value), keys: ["ghost", "country"] }));
    }, (await stored())!);
    await page.reload();
    await openSurvey(page);
    await expect(page.getByText("Dimensions are back to automatic. No longer available: ghost.")).toBeVisible();
    await expect(blockOn(page, "subscribed").first()).toBeVisible();
    await page.reload();
    await openSurvey(page);
    await expect(page.getByText("No longer available")).toHaveCount(0);
    expect(unplanned(errors)).toEqual([]);
  });

  test("es: the dialog speaks Spanish", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("nodux-locale", "es"));
    await page.goto("/upload");
    await page.getByRole("button", { name: "Probar Encuesta de clientes" }).click();
    await page.getByRole("button", { name: "Dimensiones", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Elegir dimensiones" });
    await expect(dialog).toContainText("Elige hasta 3 columnas para comparar.");
    await expect(dialog).toContainText("Quita una para elegir otra.");
    await expect(dialog.getByRole("button", { name: "Aplicar" })).toBeDisabled();
    await dialog.getByRole("button", { name: "Cancelar" }).click();
    await expect(dialog).toHaveCount(0);
  });

  for (const theme of ["light", "dark"] as const) {
    test(`axe: dialog, ${theme}`, async ({ page }) => {
      await page.addInitScript((t) => localStorage.setItem("nodux-theme", t), theme);
      await openSurvey(page);
      await openDialog(page);
      await expect(dialogOf(page)).toBeVisible();
      await expectNoSeriousA11yViolations(page);
      await expectNoHorizontalScroll(page);
    });
  }
});
