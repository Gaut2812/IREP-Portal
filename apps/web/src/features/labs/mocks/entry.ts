/**
 * The mock layer's only entry point, imported as `@irep/labs-mock-layer`. next.config.ts points that name here
 * only when NEXT_PUBLIC_USE_MOCKS=true; otherwise it points to entry.off.ts, so no mock code reaches a
 * production build (checked by scripts/labs-bundle-check.mjs).
 */
export { startLabMocks } from "./browser";
export { default as MockDevPanel } from "../components/dev/MockDevPanel";
export { createMockTransport } from "./transport";
export { createMockEvents } from "./events";
export { createMockSpectate } from "./spectate";
export { createMockKernelWire } from "./kernel/registry";
