import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";

/** Fails on axe violations of WCAG 2.x A/AA rules with serious or critical impact. */
export async function expectNoSeriousA11yViolations(page: Page) {
  // Let finite animations (page enter, fades) end: mid-fade colours are not the real contrast.
  // Polled, because an animation can start a frame after the click that caused it.
  await expect
    .poll(
      () =>
        page.evaluate(async () => {
          await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
          return document
              .getAnimations()
              .filter(
                (a) =>
                  a.playState === "running" &&
                  Number.isFinite(a.effect?.getComputedTiming().endTime ?? Infinity),
              ).length;
        }),
      { timeout: 3000 },
    )
    .toBe(0);
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  const serious = results.violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => `${v.id}: ${v.nodes.map((n) => `${n.target.join(" ")} (${n.any[0]?.message ?? ""})`).join("; ")}`);
  expect(serious).toEqual([]);
}

/** The page must not scroll sideways at the current viewport width. */
export async function expectNoHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

/** Collects console errors and uncaught page errors while a test runs. A 410 is
 * left out: it is the planned recovery path. Parallel workers share the 8-entry
 * table cache, and a request whose token was evicted is sent again with the file. */
export function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error" && !msg.text().includes("status of 410")) errors.push(msg.text());
  });
  page.on("pageerror", (err) => errors.push(err.message));
  return errors;
}
