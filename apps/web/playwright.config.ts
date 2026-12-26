import { defineConfig, devices } from "@playwright/test";

// Local Windows dev uses the API venv; CI (Linux) sets API_PYTHON or falls back to `python`.
const apiPython =
  process.env.API_PYTHON ?? (process.platform === "win32" ? "../api/venv/Scripts/python.exe" : "python");
const webUrl = new URL(process.env.PLAYWRIGHT_TEST_BASE_URL || "http://localhost:3000");
const apiUrl = new URL(process.env.PLAYWRIGHT_API_URL || "http://localhost:8000/api/v1");
const isolatedServers = !!process.env.CI || process.env.PLAYWRIGHT_ISOLATED_SERVERS === "1";
const apiApp = isolatedServers ? "tests.playwright_app" : "main";

export default defineConfig({
  testDir: "./e2e",
  // labs-visual needs a mocks-on build (playwright.labs.config.ts); labs-v15-api needs the v1.5 screens on (playwright.labs-api.config.ts)
  testIgnore: ["**/labs-visual.spec.ts", "**/labs-notebook.spec.ts", "**/labs-cloud.spec.ts", "**/labs-v15-api.spec.ts"],   // mocks or labs-api configs
  globalSetup: "./playwright.global-setup.ts",
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: 0,
  workers: 1,
  reporter: "line",
  use: {
    baseURL: webUrl.origin,
    trace: "on",
    headless: true,
    launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE },
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: [
    {
      command: `"${apiPython}" -m uvicorn ${apiApp}:app --port ${apiUrl.port || "8000"}`,
      cwd: "../api",
      url: `${apiUrl.origin}/health`,
      reuseExistingServer: !isolatedServers,
      timeout: 60000,
      // every spec signs parents in from 127.0.0.1 and audit rows outlive a run: lift the per-IP OTP
      // limits for this test server only (they are covered by apps/api/tests/test_security_review.py)
      env: { IREP_PLAYWRIGHT: "1", OTP_IP_REQUESTS_PER_WINDOW: "100000", OTP_IP_VERIFY_FAILS_PER_WINDOW: "100000", LOGIN_IP_FAILS_PER_WINDOW: "100000" },
    },
    {
      command: `node node_modules/next/dist/bin/next start --port ${webUrl.port || "3000"}`,
      url: webUrl.origin,
      reuseExistingServer: !isolatedServers,
      timeout: 60000,
    },
  ],
});
