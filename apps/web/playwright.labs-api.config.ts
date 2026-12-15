import { defineConfig, devices } from "@playwright/test";

/**
 * The v1.5 lab screens against the real API (mocks off, NEXT_PUBLIC_LABS_V15=true): the Lab board (screen 50) and the
 * student workspace, tagged with links L40–L43.
 *
 *   pnpm exec playwright test -c playwright.labs-api.config.ts
 *
 * The main config runs the default build, where the v1.5 screens are off; this one starts its own `next dev` on :3104
 * with them on (it overrides NEXT_PUBLIC_USE_MOCKS from .env.local). Re-seed the API first: the specs change demo rows
 * that `seed/run_seed.py` restores. To use a server you already have, set PLAYWRIGHT_TEST_BASE_URL.
 */
const apiPython =
  process.env.API_PYTHON ?? (process.platform === "win32" ? "../api/venv/Scripts/python.exe" : "python");
const base = process.env.PLAYWRIGHT_TEST_BASE_URL || "http://localhost:3104";

export default defineConfig({
  testDir: "./e2e",
  testMatch: "labs-v15-api.spec.ts",
  globalSetup: "./playwright.global-setup.ts",
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: 0,
  workers: 1,
  reporter: "line",
  timeout: 120_000,
  expect: { timeout: 20_000 },                     // next dev compiles each route on first visit
  use: {
    baseURL: base,
    viewport: { width: 1440, height: 900 },
    trace: "retain-on-failure",
    headless: true,
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } }],
  webServer: [
    {
      command: `"${apiPython}" "../api/start_api.py"`,
      url: "http://localhost:8000/health",
      reuseExistingServer: true,
      timeout: 60_000,
      env: { OTP_IP_REQUESTS_PER_WINDOW: "100000", OTP_IP_VERIFY_FAILS_PER_WINDOW: "100000", LOGIN_IP_FAILS_PER_WINDOW: "100000" },
    },
    ...(process.env.PLAYWRIGHT_TEST_BASE_URL ? [] : [{
      command: "pnpm exec next dev -p 3104",
      url: "http://localhost:3104",
      reuseExistingServer: true,
      timeout: 180_000,
      env: { NEXT_PUBLIC_USE_MOCKS: "false", NEXT_PUBLIC_LABS_V15: "true" },
    }]),
  ],
});
