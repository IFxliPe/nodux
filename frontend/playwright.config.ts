import path from "node:path";
import { defineConfig, devices } from "@playwright/test";

/*
 * End-to-end tests run against a production build of the web app and the
 * real backend, on ports that do not clash with the usual dev servers.
 * The build must be made with NEXT_PUBLIC_API_BASE_URL=http://127.0.0.1:8100
 * (see docs/QA.md), because that value is inlined at build time.
 */
const WEB_PORT = 3100;
const API_PORT = 8100;
const backendDir = path.resolve(__dirname, "../backend");
const python =
  process.env.E2E_PYTHON ??
  (process.platform === "win32"
    ? path.join(backendDir, ".venv", "Scripts", "python.exe")
    : path.join(backendDir, ".venv", "bin", "python"));

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: `http://127.0.0.1:${WEB_PORT}`,
    trace: "retain-on-failure",
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } },
    { name: "mobile", use: { ...devices["Pixel 7"], viewport: { width: 390, height: 844 } } },
  ],
  webServer: [
    {
      command: `"${python}" -m uvicorn app.main:app --host 127.0.0.1 --port ${API_PORT}`,
      cwd: backendDir,
      url: `http://127.0.0.1:${API_PORT}/api/v1/health`,
      reuseExistingServer: !process.env.CI,
      env: {
        NODUX_CORS_ORIGINS: `http://127.0.0.1:${WEB_PORT}`,
        // Every test shares one client IP; the default limit (30/min) would trip.
        NODUX_RATE_LIMIT_PER_MINUTE: "0",
      },
    },
    {
      command: `npm run start -- -p ${WEB_PORT} -H 127.0.0.1`,
      url: `http://127.0.0.1:${WEB_PORT}`,
      reuseExistingServer: !process.env.CI,
    },
  ],
});
