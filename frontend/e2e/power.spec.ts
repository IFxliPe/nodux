import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { collectErrors, expectNoHorizontalScroll, expectNoSeriousA11yViolations } from "./helpers";

const SURVEY = path.resolve(__dirname, "../public/samples/nodux-survey-sample-synthetic.csv");
const RETAIL = path.resolve(__dirname, "../public/samples/nodux-retail-sample-synthetic.csv");

function column(file: string, name: string): string[] {
  const [header, ...rows] = readFileSync(file, "utf8").trim().split(/\r?\n/);
  const index = header.split(",").indexOf(name);
  return rows.map((r) => r.split(",")[index]);
}

/** Mean of a numeric CSV column, to 2 places, computed here, not by the app. */
function meanOf(file: string, name: string): string {
  const values = column(file, name).filter((v) => v !== "").map(Number);
  // exact in cents: the samples have at most 2 decimals
  const cents = values.reduce((sum, v) => sum + Math.round(v * 100), 0);
  return (Math.round(cents / values.length) / 100).toFixed(2);
}

async function openSample(page: Page, sample: "Customer survey" | "Retail sales") {
  await page.goto("/upload");
  await page.getByRole("button", { name: `Try ${sample}` }).click();
  await expect(page.locator(".dv-headline")).toBeVisible();
}

const blocks = (page: Page) => page.locator(".dv-grid > [data-block]");
const kpiRows = (page: Page) => page.getByRole("region", { name: "Key figures" }).locator(".dv-kpi__value").first();
const blockMenu = async (page: Page, id: string) =>
  page.locator(`[data-block="${id}"]`).getByRole("button", { name: /^Options for “/ }).click();

test.describe("dashboard power tools", () => {
  test("Ctrl+K filters, adds and removes a block", async ({ page }) => {
    const errors = collectErrors(page);
    await openSample(page, "Customer survey");
    const opener = page.getByRole("button", { name: /^Search and commands/ });
    await opener.focus();
    await page.keyboard.press("Control+k");
    const palette = page.getByRole("dialog", { name: "Command palette" });
    await expect(palette).toBeVisible();
    await expectNoSeriousA11yViolations(page);
    await page.keyboard.type("germany");
    await expect(palette.getByRole("option").first()).toHaveText(/Filter: country = Germany/);
    await page.keyboard.press("Enter");
    await expect(palette).toHaveCount(0);
    await expect(opener).toBeFocused();
    const germany = column(SURVEY, "country").filter((c) => c === "Germany").length;
    await expect(kpiRows(page)).toHaveText(String(germany));

    await page.keyboard.press("Control+k");
    await page.keyboard.type("rows over time");
    await page.keyboard.press("Enter");
    await expect(blocks(page).first()).toHaveAttribute("data-block", "trend:-:-:-");
    await expect(blocks(page)).toHaveCount(7);
    await blockMenu(page, "trend:-:-:-");
    await page.getByRole("menuitem", { name: "Remove this block" }).click();
    await expect(blocks(page)).toHaveCount(6);
    await page.keyboard.press("Control+z");
    await expect(page.getByText("Undone: removed block")).toBeVisible();

    await page.keyboard.press("Control+k");
    await page.keyboard.press("Escape");
    await expect(palette).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test("notes on a bar survive a reload", async ({ page }) => {
    await openSample(page, "Customer survey");
    const share = page.locator('[data-block="share:-:country:-"]');
    await share.getByRole("button", { name: /^Germany/ }).focus();
    await page.keyboard.press("m");
    await page.getByRole("menuitem", { name: "Add note" }).click();
    const note = share.getByRole("textbox", { name: "Note" });
    await expect(note).toBeFocused();
    await note.fill("Check the German panel");
    await share.getByRole("button", { name: "Save note" }).click();
    await expect(share.getByText("country = Germany:")).toBeVisible();
    await expect(share.getByRole("img", { name: "Germany has a note" })).toBeVisible();
    await expectNoSeriousA11yViolations(page);

    await page.waitForTimeout(600);
    await page.reload();
    await page.locator('input[type="file"]').setInputFiles(SURVEY);
    await page.getByRole("button", { name: "Explore" }).click();
    await expect(share.getByText("Check the German panel")).toBeVisible();
    await share.getByRole("button", { name: /^Delete note/ }).click();
    await expect(share.getByText("Check the German panel")).toHaveCount(0);
  });

  test("zoom, PNG and print sheet", async ({ page }) => {
    await openSample(page, "Customer survey");
    const id = (await blocks(page).first().getAttribute("data-block"))!;
    await blockMenu(page, id);
    await page.getByRole("menuitem", { name: "Zoom" }).click();
    const zoomed = page.getByRole("dialog");
    await expect(zoomed).toHaveAttribute("data-block", id);
    await expect(page.getByRole("button", { name: "Close zoom" })).toBeFocused();
    await expectNoSeriousA11yViolations(page);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);

    await blockMenu(page, id);
    const download = page.waitForEvent("download");
    await page.getByRole("menuitem", { name: "Download PNG" }).click();
    expect((await download).suggestedFilename()).toMatch(/^nodux-survey-sample-synthetic-[a-z0-9-]+\.png$/);

    await page.emulateMedia({ media: "print" });
    await expect(page.locator(".dv-print-only")).toBeVisible();
    await expect(page.locator(".site-header")).toBeHidden();
    await expect(page.getByRole("region", { name: "Ask this dashboard" })).toBeHidden();
    await expect(blocks(page).first()).toBeVisible();
  });

  test("simulator says would, from exact figures", async ({ page }) => {
    await openSample(page, "Retail sales");
    const id = "rank_bars:unit_cost:category:-";
    await blockMenu(page, id);
    await page.getByRole("menuitem", { name: "Simulate…" }).click();
    const block = page.locator(`[data-block="${id}"]`);
    const result = block.locator(".dv-sim__result");
    const now = meanOf(RETAIL, "unit_cost");
    await expect(result).toContainText("would be");
    await expect(result).toContainText(`(now ${Number(now).toLocaleString("en-US", { minimumFractionDigits: 2 })})`);
    await expect(block.getByText("Simulation", { exact: true })).toBeVisible();
    const before = await result.textContent();
    await block.getByRole("slider").focus();
    for (let i = 0; i < 20; i++) await page.keyboard.press("ArrowRight");
    await expect(result).not.toHaveText(before!);
    await expect(block.locator(".dv-brow__ghost")).toHaveCount(1);
    await block.getByRole("button", { name: "Its size" }).click();
    await expect(block.locator(".dv-brow__ghost")).toHaveCount(0);
    await block.getByRole("button", { name: "Close simulation" }).click();
    await expect(block.locator(".dv-sim")).toHaveCount(0);
  });

  test("Ask dock pins answers", async ({ page }) => {
    await openSample(page, "Customer survey");
    const dock = page.getByRole("region", { name: "Ask this dashboard" });
    const input = dock.getByRole("textbox", { name: "Ask this dashboard" });
    await input.fill("count by gender");
    await dock.getByRole("button", { name: "Ask", exact: true }).click();
    await dock.getByRole("button", { name: "Pin to dashboard" }).click();
    await expect(page.getByText("Pinned as a block that follows the filters.")).toBeVisible();
    await expect(blocks(page).first()).toHaveAttribute("data-block", "share:-:gender:-");

    await input.fill("median age by country");
    await dock.getByRole("button", { name: "Ask", exact: true }).click();
    await dock.getByRole("button", { name: "Pin to dashboard" }).click();
    await expect(page.getByText("Pinned. It keeps the filters it was asked under.")).toBeVisible();
    const pin = blocks(page).first();
    await expect(pin).toHaveAttribute("data-block", /^pin:/);
    await expect(pin.getByRole("heading", { name: "median age by country" })).toBeVisible();
    await expect(pin.locator("table, [data-testid=ask-number], .ex-bars, svg").first()).toBeVisible();
    await expectNoSeriousA11yViolations(page);
    await pin.getByRole("button", { name: /^Options for “/ }).click();
    await page.getByRole("menuitem", { name: "Remove this block" }).click();
    await expect(page.locator('[data-block^="pin:"]')).toHaveCount(0);
  });

  test("Ask dock offers the total and pins it", async ({ page }) => {
    await openSample(page, "Customer survey");
    const dock = page.getByRole("region", { name: "Ask this dashboard" });
    await dock.getByRole("textbox", { name: "Ask this dashboard" }).fill("age by country where nps over 5");
    await dock.getByRole("button", { name: "Ask", exact: true }).click();
    await expect(dock.getByRole("heading", { level: 4 })).toHaveText("Average of age by country where nps > 5, top 10");
    await expect(dock.getByTestId("read-as")).toContainText("average used.");
    await dock.getByRole("button", { name: "Show the total" }).click();
    await expect(dock.getByRole("heading", { level: 4 })).toHaveText("Sum of age by country where nps > 5, top 10");
    await expect(dock.getByTestId("read-as")).toHaveCount(0);
    await dock.getByRole("button", { name: "Pin to dashboard" }).click();
    const pin = blocks(page).first();
    await expect(pin).toHaveAttribute("data-block", /^pin:/);
    await expect(pin.getByRole("heading", { name: "age by country where nps over 5" })).toBeVisible();
    await expect(pin.getByRole("heading", { name: "Sum of age by country where nps > 5, top 10" })).toBeVisible();
    await expect(pin.getByRole("button", { name: /^Show the/ })).toHaveCount(0);
  });

  test("presentation", async ({ page }) => {
    await openSample(page, "Customer survey");
    const present = page.getByRole("button", { name: "Present", exact: true });
    await present.click();
    const deck = page.getByRole("dialog", { name: "Presentation" });
    await expect(deck).toBeVisible();
    await expect(deck.getByText("Slide 1 of 7")).toBeVisible();
    await expectNoHorizontalScroll(page);
    await page.keyboard.press("ArrowRight");
    await expect(deck.getByText("Slide 2 of 7")).toBeVisible();
    await page.keyboard.press("End");
    await expect(deck.getByText("Slide 7 of 7")).toBeVisible();
    await expectNoSeriousA11yViolations(page);
    await page.keyboard.press("Escape");
    await expect(deck).toHaveCount(0);
  });

  test("Spanish tools", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("nodux-locale", "es"));
    await page.goto("/upload");
    await page.getByRole("button", { name: /Probar .*encuesta/i }).click();
    await expect(page.getByRole("button", { name: /^Buscar y comandos/ })).toBeVisible();
    await page.keyboard.press("Control+k");
    await expect(page.getByRole("dialog", { name: "Paleta de comandos" })).toBeVisible();
    await page.keyboard.type("presentar");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog", { name: "Presentación" })).toBeVisible();
  });
});
