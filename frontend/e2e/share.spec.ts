import { readFileSync } from "node:fs";
import path from "node:path";
import { inflateRawSync } from "node:zlib";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { collectErrors, expectNoHorizontalScroll, expectNoSeriousA11yViolations } from "./helpers";

const SURVEY = path.resolve(__dirname, "../public/samples/nodux-survey-sample-synthetic.csv");
const SURVEY_XLSX = path.resolve(__dirname, "../public/samples/nodux-survey-sample-synthetic.xlsx");
const WEAK = path.resolve(__dirname, "fixtures/weak-file.csv");
/** Two sheets of 40 rows, North (the default) and South, with other cities in each. */
const TWO_SHEETS = path.resolve(__dirname, "fixtures/two-sheets.xlsx");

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
    expect(errors).toEqual([]);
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

test.describe("shared links", () => {
  const NOTE = "Look <b>here</b> first";

  /** Survey rows with this value, counted here, not by the app. */
  function countWhere(column: string, value: string): number {
    const [header, ...rows] = readFileSync(SURVEY, "utf8").trim().split(/\r?\n/);
    const index = header.split(",").indexOf(column);
    return rows.filter((row) => row.split(",")[index] === value).length;
  }
  const countryCount = (country: string) => countWhere("country", country);

  /** The person who gets the link: another browser, nothing saved in it. */
  async function recipient(browser: Browser) {
    const { viewport, isMobile, hasTouch, userAgent } = test.info().project.use;
    const context = await browser.newContext({ viewport, isMobile, hasTouch, userAgent });
    const page = await context.newPage();
    return { page, errors: collectErrors(page) };
  }

  const banner = (page: Page) => page.getByText(/^Shared view of /);
  const blockOn = (page: Page, column: string) => page.locator(`.dv-grid > [data-block*=":${column}:"]`);
  const share = (page: Page) => page.getByRole("dialog", { name: "Share this view" });
  const linkField = (page: Page) => share(page).getByLabel("Link", { exact: true });
  const saved = (page: Page) =>
    page.evaluate(() => JSON.stringify(Object.entries(localStorage).filter(([k]) => k.startsWith("nodux-dashboard:"))));
  const pathOf = (page: Page) => page.url().replace(/^https?:\/\/[^/]+/, "");

  async function openShare(page: Page) {
    await page.getByRole("button", { name: "Share", exact: true }).click();
    await expect(share(page)).toBeVisible();
  }

  /** The link in the dialog, which is then closed. */
  async function makeLink(page: Page): Promise<string> {
    await openShare(page);
    await expect(linkField(page)).toHaveValue(/#view=1\./);
    const link = await linkField(page).inputValue();
    await page.keyboard.press("Escape");
    await expect(share(page)).toHaveCount(0);
    return link;
  }

  const filterBy = (page: Page, country: string) =>
    blockOn(page, "country").first().getByRole("button", { name: new RegExp(`^${country}`) }).click();

  async function addNote(page: Page, column: string, value: string) {
    const block = blockOn(page, column).first();
    await block.getByRole("button", { name: new RegExp(`^${value}`) }).focus();
    await page.keyboard.press("m");
    await page.getByRole("menuitem", { name: "Add note" }).click();
    await block.getByRole("textbox", { name: "Note" }).fill(NOTE);
    await block.getByRole("button", { name: "Save note" }).click();
    await expect(page.getByText(NOTE)).toBeVisible();
  }

  /** What a link holds, read without the app. */
  const payload = (link: string) =>
    JSON.parse(inflateRawSync(Buffer.from(link.split("#view=1.")[1], "base64url")).toString()) as {
      d: { notes: unknown[]; where: Record<string, number[]> };
    };

  test("a sample view opens in another browser: filter, dimension, note", async ({ page, browser }) => {
    test.slow(); // two browsers, three loads and two axe runs
    await openSurvey(page);
    await filterBy(page, "Germany");
    await page.getByRole("button", { name: "Dimensions", exact: true }).click();
    const dims = page.getByRole("dialog", { name: "Choose dimensions" });
    await dims.getByRole("checkbox", { name: /subscribed/ }).uncheck();
    await dims.getByRole("checkbox", { name: /channel/ }).check();
    await dims.getByRole("button", { name: "Apply" }).click();
    await expect(blockOn(page, "channel").first()).toBeVisible();
    await addNote(page, "channel", "web");
    const link = await makeLink(page);
    expect(link).toContain("/upload?sample=survey#view=1.");

    const other = await recipient(browser);
    const token = link.split("#view=")[1];
    const leaked: string[] = [];
    other.page.on("request", (r) => {
      if (r.url().includes(token) || (r.postData() ?? "").includes(token)) leaked.push(r.url());
    });
    await other.page.goto(link);
    const seesTheView = async () => {
      await expect(banner(other.page)).toBeVisible();
      await expect(kpiRows(other.page)).toHaveText(String(countryCount("Germany")));
      await expect(blockOn(other.page, "channel").first()).toBeVisible();
      await expect(blockOn(other.page, "subscribed")).toHaveCount(0);
      await expect(other.page.getByRole("button", { name: /country.*Germany/ }).first()).toBeVisible();
      await expect(other.page.getByText(NOTE)).toBeVisible();
      expect(other.page.url()).toBe(link);
    };
    await seesTheView();
    await expectNoHorizontalScroll(other.page);
    for (const theme of ["dark", "light"]) {
      await other.page.evaluate((value) => localStorage.setItem("nodux-theme", value), theme);
      await other.page.reload();
      await seesTheView();
      await expectNoSeriousA11yViolations(other.page);
    }
    expect(await saved(other.page)).toBe("[]");
    expect(leaked).toEqual([]);
    expect(other.errors).toEqual([]);
  });

  test("a pinned percentage stays one after a reload and through a link", async ({ page, browser }) => {
    await openSurvey(page);
    const dock = page.getByRole("region", { name: "Ask this dashboard" });
    await dock.getByRole("textbox", { name: "Ask this dashboard" }).fill("percentage of women in Germany");
    await dock.getByRole("button", { name: "Ask", exact: true }).click();
    await dock.getByRole("button", { name: "Pin to dashboard" }).click();

    const [header, ...lines] = readFileSync(SURVEY, "utf8").trim().split(/\r?\n/);
    const names = header.split(",");
    const german = lines.map((l) => l.split(",")).filter((c) => c[names.indexOf("country")] === "Germany");
    const women = german.filter((c) => c[names.indexOf("gender")] === "female");
    const seesThePin = async (p: Page) => {
      const pin = p.locator('.dv-grid > [data-block^="pin:"]');
      await expect(pin.getByTestId("ask-number")).toHaveText(`${((100 * women.length) / german.length).toFixed(1)}%`);
      await expect(pin.getByTestId("ask-share")).toHaveText(`${women.length} of the ${german.length} rows`);
    };
    await seesThePin(page);
    await expect.poll(() => saved(page)).toContain('\\"share\\"');
    await page.reload();
    await openSurvey(page);
    await seesThePin(page);

    const link = await makeLink(page);
    const other = await recipient(browser);
    await other.page.goto(link);
    await expect(banner(other.page)).toBeVisible();
    await seesThePin(other.page);
    expect(other.errors).toEqual([]);
  });

  test("a file of one's own: another file is refused, the changed type comes along", async ({ page, browser }) => {
    await page.goto("/upload");
    await page.locator('input[type="file"]').setInputFiles(SURVEY_XLSX);
    const type = page.getByRole("combobox", { name: "Type of satisfaction" });
    const before = await type.inputValue();
    await type.selectOption("category");
    expect(before).not.toBe("category");
    await page.getByRole("button", { name: "Apply types" }).click();
    await expect(page.getByRole("button", { name: "Explore", exact: true })).toBeEnabled();
    await page.getByRole("button", { name: "Explore", exact: true }).click();
    // a number is no dimension: this filter exists only with the changed type
    await blockOn(page, "satisfaction").first().getByRole("button", { name: /^4 / }).click();
    const link = await makeLink(page);
    expect(link).toContain("/upload#view=1.");

    const other = await recipient(browser);
    const sent: string[] = [];
    other.page.on("request", (r) => {
      if (r.url().includes("/datasets/")) sent.push(r.url());
    });
    await other.page.goto(link);
    await expect(
      other.page.getByRole("heading", { name: "Someone shared a view of nodux-survey-sample-synthetic.xlsx" }),
    ).toBeVisible();
    await expectNoSeriousA11yViolations(other.page);
    await expectNoHorizontalScroll(other.page);
    await other.page.getByLabel("Choose a file").first().setInputFiles(WEAK);
    await expect(other.page.getByText("weak-file.csv is not the file this view was made from.")).toBeVisible();
    expect(sent).toEqual([]);

    await other.page.getByLabel("Choose a file").first().setInputFiles(SURVEY_XLSX);
    await expect(banner(other.page)).toBeVisible();
    await expect(kpiRows(other.page)).toHaveText(String(countWhere("satisfaction", "4")));
    await other.page.getByRole("button", { name: "← Back to columns" }).click();
    await expect(other.page.getByRole("combobox", { name: "Type of satisfaction" })).toHaveValue("category");
    expect(other.errors).toEqual([]);
  });

  test("a view of the second sheet opens on that sheet", async ({ page, browser }) => {
    await page.goto("/upload");
    await page.locator('input[type="file"]').setInputFiles(TWO_SHEETS);
    const sheet = page.getByRole("combobox", { name: "Sheet" });
    await expect(sheet).toHaveValue("North");
    await sheet.selectOption("South");
    await expect(sheet).toHaveValue("South");
    await expect(page.getByRole("button", { name: "Explore", exact: true })).toBeEnabled();
    await page.getByRole("button", { name: "Explore", exact: true }).click();
    await blockOn(page, "city").first().getByRole("button", { name: /^Nice/ }).click();
    const link = await makeLink(page);

    const other = await recipient(browser);
    await other.page.goto(link);
    await expect(other.page.getByText("Sheet: South")).toBeVisible();
    await other.page.getByLabel("Choose a file").first().setInputFiles(TWO_SHEETS);
    await expect(banner(other.page)).toBeVisible();
    await expect(kpiRows(other.page)).toHaveText("12"); // Nice, in the fixture
    await expect(blockOn(other.page, "city").first().getByRole("button", { name: /^Toulon/ })).toBeVisible();
    expect(other.errors).toEqual([]);
  });

  test("the recipient's own dashboard is untouched until Keep", async ({ page, browser }) => {
    await openSurvey(page);
    await addNote(page, "country", "Germany");
    await filterBy(page, "Germany");
    const link = await makeLink(page);

    const other = await recipient(browser);
    const p = other.page;
    await openSurvey(p);
    await filterBy(p, "Colombia");
    await expect.poll(() => saved(p)).toContain('\\"country\\"');
    const mine = await saved(p);

    await p.goto(link);
    await expect(p.getByText(NOTE)).toBeVisible();
    await p.getByRole("button", { name: /^Delete note/ }).first().click();
    await p.getByRole("button", { name: "Columns", exact: true }).click();
    await expect(p.locator(".dv-headline")).toHaveCount(0);
    expect(await saved(p)).toBe(mine);
    await p.getByRole("button", { name: "Dashboard", exact: true }).click();
    await expect(kpiRows(p)).toHaveText(String(countryCount("Germany")));
    await expect(p.getByText(NOTE)).toHaveCount(0);
    await p.waitForTimeout(500); // longer than the save delay
    expect(await saved(p)).toBe(mine);

    await p.getByRole("button", { name: "Open my own dashboard" }).click();
    await expect(kpiRows(p)).toHaveText(String(countryCount("Colombia")));
    await expect(banner(p)).toHaveCount(0);
    expect(pathOf(p)).toBe("/upload");
    await p.waitForTimeout(500);
    expect(await saved(p)).toBe(mine);

    await p.goto(link);
    await p.getByRole("button", { name: "Keep and replace my saved dashboard" }).click();
    await expect(p.getByText("Saved in this browser.")).toBeVisible();
    await expect(banner(p)).toHaveCount(0);
    expect(pathOf(p)).toBe("/upload");
    await p.reload();
    await openSurvey(p);
    await expect(kpiRows(p)).toHaveText(String(countryCount("Germany")));
    await expect(p.getByText(NOTE)).toBeVisible();
    expect(other.errors).toEqual([]);
  });

  test("a link cut short gives a notice", async ({ page, browser }) => {
    await openSurvey(page);
    await filterBy(page, "Germany");
    const link = await makeLink(page);
    const [address, token] = link.split("#view=");
    const cut = `#view=${token.slice(0, token.length / 2)}`;
    const notice = "This shared link can't be read. It may have been cut off.";

    const other = await recipient(browser);
    await other.page.goto(address + cut);
    await expect(other.page.getByText(notice)).toBeVisible();
    await expect(kpiRows(other.page)).toHaveText("600");
    await expect(banner(other.page)).toHaveCount(0);

    const plain = await recipient(browser);
    await plain.page.goto(address.replace("?sample=survey", "") + cut);
    await expect(plain.page.getByText(notice)).toBeVisible();
    await expect(plain.page.getByRole("button", { name: "Try Customer survey" })).toBeVisible();
    expect([...other.errors, ...plain.errors]).toEqual([]);
  });

  test("a second link in the same tab opens its view", async ({ page, browser }) => {
    await openSurvey(page);
    await filterBy(page, "Germany");
    const first = await makeLink(page);
    await filterBy(page, "Germany");
    await expect(kpiRows(page)).toHaveText("600");
    await filterBy(page, "Colombia");
    const second = await makeLink(page);
    expect(second).not.toBe(first);

    const other = await recipient(browser);
    await other.page.goto(first);
    await expect(kpiRows(other.page)).toHaveText(String(countryCount("Germany")));
    await other.page.evaluate((hash) => {
      location.hash = hash;
    }, second.split("#")[1]);
    await expect(kpiRows(other.page)).toHaveText(String(countryCount("Colombia")));
    await expect(banner(other.page)).toBeVisible();
    expect(other.errors).toEqual([]);
  });

  test("notes can be left out, and Escape gives the focus back", async ({ page }) => {
    await openSurvey(page);
    await addNote(page, "country", "Germany");
    await openShare(page);
    await expect(linkField(page)).toHaveValue(/#view=1\./);
    const whole = await linkField(page).inputValue();
    expect(payload(whole).d.notes).toHaveLength(1);
    await expectNoSeriousA11yViolations(page);
    await share(page).getByRole("checkbox", { name: "Include my notes (1)" }).uncheck();
    await expect(linkField(page)).not.toHaveValue(whole);
    await expect(linkField(page)).toHaveValue(/#view=1\./);
    const bare = payload(await linkField(page).inputValue());
    expect(bare.d.notes).toEqual([]);
    expect(JSON.stringify(bare)).not.toContain("<b>");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("button", { name: "Share", exact: true })).toBeFocused();
  });

  test("Copy puts the link on the clipboard, or selects it when it can't", async ({ page }) => {
    await page.addInitScript(() => {
      const w = window as unknown as { copied: string | null };
      w.copied = null;
      navigator.clipboard.writeText = (text) => {
        if (w.copied !== null) return Promise.reject(new Error("refused"));
        w.copied = text;
        return Promise.resolve();
      };
    });
    await openSurvey(page);
    await openShare(page);
    const copy = share(page).getByRole("button", { name: "Copy link" });
    await copy.click();
    await expect(share(page).getByText("Link copied.")).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { copied: string }).copied)).toBe(
      await linkField(page).inputValue(),
    );
    await copy.click();
    await expect(share(page).getByText("Copy the selected link by hand.")).toBeVisible();
    await expect(linkField(page)).toBeFocused();
  });

  test("a joined table has no link", async ({ page }) => {
    await openSurvey(page);
    await page.getByRole("button", { name: "← Back to columns" }).click();
    await page.getByRole("button", { name: "Add columns from another file" }).click();
    await page.getByRole("button", { name: "Use the sample countries list" }).click();
    await page.getByRole("button", { name: "Add columns", exact: true }).click();
    await expect(page.getByRole("button", { name: /^Undo join/ })).toBeVisible();
    await page.getByRole("button", { name: "Explore", exact: true }).click();
    await openShare(page);
    await expect(share(page).getByText("A joined table can't be shared by link yet.")).toBeVisible();
    await expect(linkField(page)).toHaveCount(0);
    await expect(share(page).getByRole("button", { name: "Copy link" })).toHaveCount(0);
  });
});
