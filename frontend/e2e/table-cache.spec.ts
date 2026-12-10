import { expect, test, type Page, type Request } from "@playwright/test";

const TABLE_CALLS = /\/api\/v1\/datasets\/(explore|dashboard|query)$/;
const SLOW_HINT = "Large Excel files can take up to ~20 s on the free server.";

/** The multipart body as text (the file part is plain CSV here). */
function body(request: Request): string {
  return request.postDataBuffer()?.toString("latin1") ?? "";
}

const sendsToken = (request: Request) => body(request).includes('name="table_token"');
const sendsFile = (request: Request) => body(request).includes('name="file"');

async function trySurvey(page: Page) {
  await page.goto("/upload");
  await page.getByRole("button", { name: "Try Customer survey" }).click();
  await expect(page.getByRole("button", { name: "Explore" })).toBeVisible();
}

test.describe("table cache", () => {
  test("later calls send the token, not the file", async ({ page }) => {
    const calls: Request[] = [];
    page.on("request", (request) => {
      if (TABLE_CALLS.test(new URL(request.url()).pathname)) calls.push(request);
    });
    await trySurvey(page);
    await page.getByRole("button", { name: "Explore" }).click();
    await expect(page.locator(".dv-headline")).toBeVisible();

    const nav = page.getByRole("navigation", { name: "Explorer pages" });
    await nav.getByRole("button", { name: "Columns" }).click();
    const filtered = page.waitForResponse((r) => r.url().endsWith("/datasets/explore") && r.ok());
    await page.getByRole("button", { name: "Filter country = Germany" }).click();
    await filtered;
    await expect(page.getByRole("button", { name: "Remove filter country = Germany" })).toBeVisible();

    expect(calls.length).toBeGreaterThanOrEqual(2);
    for (const request of calls) {
      expect(sendsToken(request), request.url()).toBe(true);
      expect(sendsFile(request), request.url()).toBe(false);
    }
  });

  test("an expired token is recovered silently", async ({ page }) => {
    let expired = 0;
    const retried: Request[] = [];
    await page.route("**/api/v1/datasets/dashboard", async (route) => {
      const request = route.request();
      if (expired === 0 && sendsToken(request)) {
        expired += 1;
        await route.fulfill({
          status: 410,
          contentType: "application/json",
          // Cross-origin (web :3100, API :8100): the browser needs CORS to read the 410.
          headers: { "access-control-allow-origin": "*" },
          body: JSON.stringify({ error: { code: "table_expired", message: "x", details: null } }),
        });
        return;
      }
      if (expired === 1) retried.push(request);
      await route.continue();
    });
    await trySurvey(page);
    await page.getByRole("button", { name: "Explore" }).click();
    await expect(page.locator(".dv-headline")).toBeVisible();
    // Next.js adds an empty role="alert" route announcer: only alerts with text are errors.
    await expect(page.getByRole("alert").filter({ hasText: /\S/ })).toHaveCount(0);
    expect(expired).toBe(1);
    expect(retried.length).toBeGreaterThanOrEqual(1);
    expect(sendsFile(retried[0])).toBe(true);
    expect(sendsToken(retried[0])).toBe(false);
  });

  test("slow first upload shows the honest hint", async ({ page }) => {
    await page.route("**/api/v1/datasets/profile", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 5000));
      await route.continue();
    });
    await page.goto("/upload");
    await page.getByRole("button", { name: "Try Customer survey" }).click();
    await expect(page.getByText(SLOW_HINT)).toBeVisible({ timeout: 9_000 });
    await expect(page.getByRole("button", { name: "Explore" })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(SLOW_HINT)).toHaveCount(0);
  });
});
