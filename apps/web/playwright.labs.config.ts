import { defineConfig, devices } from "@playwright/test";

/**
 * Labs visual pass (docs/labs/LABS_UI_IMPLEMENTATION_PLAN.md §7): the v1.5 lab screens on the mock layer, screenshotted
 * next to the UI reference (docs/labs/reference/pNN.png) and checked for the reference's text.
 *
 *   pnpm exec playwright test -c playwright.labs.config.ts
 *
 * Starts the API and a mocks-on `next dev` on :3101 unless they already run. To use a dev server you already have
 * with NEXT_PUBLIC_USE_MOCKS=true, set PLAYWRIGHT_TEST_BASE_URL=http://localhost:3000. Then open
 * docs/labs/reference/compare.html to compare the pages side by side.
 */
const apiPython =
  process.env.API_PYTHON ?? (process.platform === "win32" ? "../api/venv/Scripts/python.exe" : "python");
const base = process.env.PLAYWRIGHT_TEST_BASE_URL || "http://localhost:3101";

export default defineConfig({
  testDir: "./e2e",
  testMatch: ["labs-visual.spec.ts", "labs-notebook.spec.ts", "labs-cloud.spec.ts"],
  globalSetup: "./playwright.global-setup.ts",
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: 0,
  workers: 1,
  reporter: "line",
  timeout: 90_000,
  use: {
    baseURL: base,
    viewport: { width: 1389, height: 868 },   // the reference screens are 1200 × 750 pt, rendered at 1389 px wide
    trace: "retain-on-failure",
    headless: true,
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1389, height: 868 } } }],
  webServer: [
    {
      command: `"${apiPython}" "../api/start_api.py"`,
      url: "http://localhost:8000/health",
      reuseExistingServer: true,
      timeout: 60_000,
      env: { OTP_IP_REQUESTS_PER_WINDOW: "100000", OTP_IP_VERIFY_FAILS_PER_WINDOW: "100000", LOGIN_IP_FAILS_PER_WINDOW: "100000" },
    },
    ...(process.env.PLAYWRIGHT_TEST_BASE_URL ? [] : [{
      command: "pnpm exec next dev -p 3101",
      url: "http://localhost:3101",
      reuseExistingServer: true,
      timeout: 180_000,
      env: { NEXT_PUBLIC_USE_MOCKS: "true" },
    }]),
  ],
});
