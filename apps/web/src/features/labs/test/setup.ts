/** Vitest setup: every labs call is answered by the same MSW handlers the browser uses. */
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll } from "vitest";
import { resetChaos } from "../mocks/chaos";
import { resetMockClock } from "../mocks/clock";
import { resetDb } from "../mocks/db";
import { handlers } from "../mocks/handlers";
import { setPreset } from "../mocks/presets";
import { resetMockShells } from "../mocks/transport";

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
