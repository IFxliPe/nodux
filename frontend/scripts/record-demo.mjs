// Records the README demo: sample card -> Dashboard -> cross-filter -> Ask.
// Needs a local production build made with NEXT_PUBLIC_API_BASE_URL=http://127.0.0.1:8100,
// the backend on :8100 and `npm run start -- -p 3100` running (see docs/QA.md).
// Usage: node scripts/record-demo.mjs <output-folder>
// Writes demo.webm to the folder; docs/media/demo.gif is made from it with ffmpeg.
import { mkdirSync, renameSync } from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";

const out = process.argv[2];
if (!out) {
  console.error("usage: node scripts/record-demo.mjs <output-folder>");
  process.exit(1);
}
mkdirSync(out, { recursive: true });
const BASE = process.env.DEMO_BASE_URL ?? "http://127.0.0.1:3100";
const size = { width: 1280, height: 720 };

const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: size,
  recordVideo: { dir: out, size },
  colorScheme: "dark",
  locale: "en-US",
});
await context.addInitScript(() => {
  localStorage.setItem("nodux-theme", "dark");
  localStorage.setItem("nodux-locale", "en");
});
const page = await context.newPage();
const pause = (ms) => page.waitForTimeout(ms);

await page.goto(`${BASE}/upload`);
await page.getByRole("button", { name: "Try Customer survey" }).waitFor();
await pause(1500);
await page.getByRole("button", { name: "Try Customer survey" }).click();
await page.locator(".dv-headline").waitFor();
await pause(3000);

// Cross-filter: the top bar of the first block that has clickable bars.
const bar = page.locator(".dv-grid > [data-block]").locator(".dv-brow__btn").first();
await bar.scrollIntoViewIfNeeded();
await pause(600);
await bar.click();
await page.getByRole("button", { name: /^Remove filter / }).first().waitFor();
await pause(2500);

await page.evaluate(() => window.scrollTo(0, 0));
await pause(600);
const nav = page.getByRole("navigation", { name: "Explorer pages" });
await nav.getByRole("button", { name: "Ask" }).click();
const box = page.getByLabel("Ask a question about this file");
await box.click();
await box.pressSequentially("average satisfaction by country", { delay: 45 });
await page.getByRole("search").getByRole("button", { name: "Ask" }).click();
await page.locator("#ask-answer-title").waitFor();
await pause(3500);

const video = page.video();
await context.close();
await browser.close();
const file = await video.path();
renameSync(file, path.join(out, "demo.webm"));
console.log(path.join(out, "demo.webm"));
