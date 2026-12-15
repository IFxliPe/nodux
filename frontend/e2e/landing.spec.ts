import { expect, test } from "@playwright/test";
import { collectErrors, expectNoHorizontalScroll, expectNoSeriousA11yViolations } from "./helpers";

test.describe("landing", () => {
  test("renders every act without errors or sideways scroll", async ({ page }) => {
    const errors = collectErrors(page);
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1, name: "NODUX" })).toBeVisible();
    await expectNoHorizontalScroll(page);

    // Scroll through the acts to the last one; its call to action must be reachable.
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const upload = page.locator("#act-start").getByRole("link", { name: "Try a sample" });
    await expect(upload).toBeVisible();
    await expect(upload).toHaveAttribute("href", "/upload?sample=survey");
    await expectNoHorizontalScroll(page);
    expect(errors).toEqual([]);
  });

  test("touch devices get the static landing (no scroll engine)", async ({ page, hasTouch }) => {
    await page.goto("/");
    const landing = page.locator(".landing");
    if (hasTouch) await expect(landing).toHaveAttribute("data-static", "");
    else await expect(landing).not.toHaveAttribute("data-static");
  });

  test("act 3 shows the glass slabs (WebGL scene or its poster)", async ({ page, hasTouch }) => {
    test.skip(hasTouch, "touch devices use the static landing: the scroll engine never loads the slabs");
    const errors = collectErrors(page);
    await page.goto("/");
    // Nothing of the slabs is fetched on the first screen.
    await expect(page.locator(".ld-slabs-poster")).toBeHidden();
    // Scroll to the middle of act 3.
    await page.evaluate(() => window.scrollTo(0, (document.documentElement.scrollHeight - window.innerHeight) * 0.75));
    const canvas = page.locator(".ld-slabs-canvas");
    const poster = page.locator(".ld-slabs-poster");
    await expect(poster).toBeAttached();
    await expect
      .poll(async () => (await canvas.getAttribute("data-ready")) !== null || (await poster.isVisible()), { timeout: 10_000 })
      .toBe(true);
    expect(errors).toEqual([]);
  });

  test("theme toggle switches and persists the theme", async ({ page }) => {
    await page.goto("/");
    const html = page.locator("html");
    const before = await html.getAttribute("data-theme");
    const after = before === "dark" ? "light" : "dark";

    await page.getByRole("button", { name: /^Switch to (light|dark) theme$/ }).first().click();
    await expect(html).toHaveAttribute("data-theme", after);

    await page.reload();
    await expect(html).toHaveAttribute("data-theme", after);
  });

  test("language menu changes the page language", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { expanded: false, name: /language|EN/i }).first().click();
    await expect(page.getByRole("menuitemradio")).toHaveCount(3);
    await expect(page.getByRole("menuitemradio", { name: "Deutsch" })).toHaveCount(0);
    await page.getByRole("menuitemradio", { name: "Español" }).click();
    await expect(page.locator("html")).toHaveAttribute("lang", "es");
    await expect(page.locator("#act-start").getByRole("link", { name: "Probar un ejemplo" })).toBeAttached();
  });

  test("reduced motion shows the acts as static sections", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    await expect(page.locator(".landing")).toHaveAttribute("data-static", "");
    await expect(page.getByRole("heading", { name: "NODUX", level: 1 })).toBeVisible();
    // No WebGL in static mode: the slabs poster stands in.
    await page.locator(".ld-slabs-poster").scrollIntoViewIfNeeded();
    await expect(page.locator(".ld-slabs-poster")).toBeVisible();
    await expect(page.locator(".ld-slabs-canvas")).not.toHaveAttribute("data-ready", "");
    await expectNoHorizontalScroll(page);
  });

  for (const theme of ["dark", "light"] as const) {
    test(`has no serious accessibility violations (${theme}, static)`, async ({ page }) => {
      await page.addInitScript((t) => localStorage.setItem("nodux-theme", t), theme);
      // Static mode: axe checks the final layout, not frames mid-animation.
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.goto("/");
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await expectNoSeriousA11yViolations(page);
    });
  }
});
