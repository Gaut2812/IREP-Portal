import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Unit and component tests (labs module first). Playwright stays in e2e/.
export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      "@irep/labs-mock-layer": fileURLToPath(new URL("./src/features/labs/mocks/entry.ts", import.meta.url)),
    },
  },
  test: {
    include: ["src/**/*.test.{ts,tsx}"],
    environment: "node",
    // Tests run against the mock layer, as a mocks build does (terminals and session events included).
    env: { NEXT_PUBLIC_USE_MOCKS: "true" },
    setupFiles: ["src/features/labs/test/setup.ts"],
  },
});
