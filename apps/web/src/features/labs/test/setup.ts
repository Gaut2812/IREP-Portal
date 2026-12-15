/** Vitest setup: every labs call is answered by the same MSW handlers the browser uses. */
import { configure } from "@testing-library/dom";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll } from "vitest";
import { resetChaos } from "../mocks/chaos";
import { resetMockClock } from "../mocks/clock";
import { resetDb } from "../mocks/db";
import { handlers } from "../mocks/handlers";
import { setPreset } from "../mocks/presets";
import { resetMockShells } from "../mocks/transport";

// waitFor/findBy wait up to 5 s (default 1 s): with every core busy, a parallel run renders up to 15x slower than one
// file alone (the T2 builder flow: 0.3 s alone, 5.2 s in a loaded full run). A passing wait still returns at once.
configure({ asyncUtilTimeout: 5000 });

export const server = setupServer(...handlers);

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => {
  server.resetHandlers();
  setPreset("happy");
  resetDb();
  resetMockClock();
  resetChaos();
  resetMockShells();
});
afterAll(() => server.close());
