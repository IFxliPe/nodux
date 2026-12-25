import { expect, test, type Page } from "@playwright/test";
import { collectErrors, expectNoSeriousA11yViolations } from "./helpers";

async function openSurvey(page: Page) {
  await page.goto("/upload");
  await page.getByRole("button", { name: "Try Customer survey" }).click();
  await expect(page.locator(".dv-headline")).toBeVisible();
}

const kpiRows = (page: Page) => page.getByRole("region", { name: "Key figures" }).locator(".dv-kpi__value").first();
const countryBar = '.dv-grid [data-block*=":country:"] [data-bar]';

/** The filters in this browser's saved dashboard, or null when none is saved. */
const storedWhere = (page: Page) =>
  page.evaluate(() => {
    const entry = Object.entries(localStorage).find(([k]) => k.startsWith("nodux-dashboard:"));
    return entry ? (JSON.parse(entry[1]) as { where: Record<string, number[]> }).where : null;
  });

/** Click a bar, wait one frame, then click a page button, all inside the 300 ms save delay. */
const filterThenOpen = (page: Page, button: string) =>
  page.evaluate(
    async ([bar, name]) => {
      document.querySelector<HTMLElement>(bar)!.click();
      await new Promise((done) => requestAnimationFrame(done));
      [...document.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent?.trim() === name)!.click();
    },
    [countryBar, button],
  );

test.describe("leaving the Dashboard", () => {
  test("an edit just before leaving the Dashboard is saved", async ({ page }) => {
    await openSurvey(page);
    await filterThenOpen(page, "Columns");
    await expect(page.locator(".dv-headline")).toHaveCount(0);
    expect(await storedWhere(page)).toEqual({ country: [expect.any(Number)] });
  });

  test("an edit just before a reload is saved", async ({ page }) => {
    await openSurvey(page);
    const reloaded = page.waitForEvent("load");
    await page.evaluate(async (bar) => {
      document.querySelector<HTMLElement>(bar)!.click();
      await new Promise((done) => requestAnimationFrame(done));
      // after this evaluation has answered, still inside the save delay
      setTimeout(() => location.reload(), 0);
    }, countryBar);
    await reloaded;
    await openSurvey(page);
    await expect(kpiRows(page)).not.toHaveText("600");
    expect(await storedWhere(page)).toEqual({ country: [expect.any(Number)] });
  });

  test("an undone edit does not come back", async ({ page }) => {
    await openSurvey(page);
    // undone before it was saved: leaving must not save the undone filter
    await filterThenOpen(page, "Undo");
    await page.getByRole("button", { name: "Columns", exact: true }).click();
    await expect(page.locator(".dv-headline")).toHaveCount(0);
    expect((await storedWhere(page)) ?? {}).toEqual({});

    // undone after it was saved: the undo is saved too
    await page.getByRole("button", { name: "Dashboard", exact: true }).click();
    await page.locator(countryBar).first().click();
    await expect.poll(async () => Object.keys((await storedWhere(page)) ?? {})).toEqual(["country"]);
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await expect.poll(() => storedWhere(page)).toEqual({});
  });
});

test.describe("dialogs", () => {
  /** True when the element, or something around it, is inert. */
  const isInert = (page: Page, selector: string) =>
    page.evaluate((s) => document.querySelector(s)!.closest("[inert]") !== null, selector);

  async function expectPageInert(page: Page, dialog: string) {
    for (const selector of [".dv-grid", ".dv-toolbar", "header"])
      await expect.poll(() => isInert(page, selector), { message: selector }).toBe(true);
    expect(await isInert(page, dialog)).toBe(false);
  }

  test("the page behind a dialog is inert", async ({ page }) => {
    const errors = collectErrors(page);
    await openSurvey(page);
    const before = await page.locator("[inert]").count();

    const dims = page.getByRole("button", { name: "Dimensions", exact: true });
    await dims.click();
    await expect(page.getByRole("dialog", { name: "Choose dimensions" })).toBeVisible();
    await expectPageInert(page, ".dv-dims");
    await expectNoSeriousA11yViolations(page);
    // one dialog at a time: the palette stays closed
    await page.keyboard.press("Control+k");
    await expect(page.getByRole("dialog")).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(page.locator("[inert]")).toHaveCount(before);
    await expect(dims).toBeFocused();

    const search = page.getByRole("button", { name: /^Search and commands/ });
    await search.click();
    await expect(page.getByRole("dialog", { name: "Command palette" })).toBeVisible();
    await expectPageInert(page, ".dv-palette");
    await page.keyboard.press("Escape");
    await expect(page.locator("[inert]")).toHaveCount(before);
    await expect(search).toBeFocused();

    const present = page.getByRole("button", { name: "Present", exact: true });
    await present.click();
    await expect(page.getByRole("dialog", { name: "Presentation" })).toBeVisible();
    await expectPageInert(page, ".dv-present");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.locator("[inert]")).toHaveCount(before);
    await expect(present).toBeFocused();
    expect(errors.filter((e) => !e.includes("status of 410"))).toEqual([]);
  });

  test("a dialog opened from the palette gives the focus back", async ({ page }) => {
    await openSurvey(page);
    await page.getByRole("button", { name: /^Search and commands/ }).click();
    await page.keyboard.type("choose dimensions");
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name: "Choose dimensions" });
    await expect(dialog.getByRole("checkbox").first()).toBeFocused();
    await expectPageInert(page, ".dv-dims");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("button", { name: "Dimensions", exact: true })).toBeFocused();

    await page.keyboard.press("Control+k");
    await page.keyboard.type("use channel");
    await page.keyboard.press("Enter");
    await expect(page.getByText("Now comparing: subscribed, gender, channel.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Dimensions", exact: true })).toBeFocused();
    await expect(page.locator(".dv-grid")).toBeVisible();
    expect(await isInert(page, ".dv-grid")).toBe(false);
  });
});
