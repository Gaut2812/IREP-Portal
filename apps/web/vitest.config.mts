import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Unit and component tests (labs module first). Playwright stays in e2e/.
export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      "@irep/labs-mock-layer": fileURLToPath(new URL("./src/features/labs/mocks/entry.ts", import.meta.url)),
      // next/font only works inside a Next build; components that load a font get a stub
      "next/font/google": fileURLToPath(new URL("./src/test/next-font-google.ts", import.meta.url)),
    },
  },
  test: {
    include: ["src/**/*.test.{ts,tsx}"],
    environment: "node",
    // Tests run against the mock layer, as a mocks build does (terminals and session events included).
    env: { NEXT_PUBLIC_USE_MOCKS: "true" },
    setupFiles: ["src/features/labs/test/setup.ts"],
    // Component tests (jsdom) slow down about 3x when every core runs one: half the cores keeps them inside their timeouts.
    maxWorkers: "50%",
    // A few component tests walk a whole flow (the T2 builder: fill, publish, confirm). Alone they take about 0.3 s;
    // in a full parallel run on a busy machine they took up to 5.2 s and hit the 5 s default. 20 s only matters when
    // a test is really stuck.
    testTimeout: 20_000,
  },
});
