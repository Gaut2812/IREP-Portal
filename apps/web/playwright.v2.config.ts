import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  testMatch: "v2-*.spec.ts",
  workers: 1,
  reporter: "line",
  use: {
    launchOptions: process.env.IREP_V2_E2E_CHROMIUM
      ? { executablePath: process.env.IREP_V2_E2E_CHROMIUM }
      : undefined,
  },
});
