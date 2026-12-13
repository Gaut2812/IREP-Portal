/**
 * Picks the terminal transport for a grant. `mock://` addresses go to the mock machine, which is loaded only in a
 * mocks build (through `@irep/labs-mock-layer`); other builds never contain it.
 */
import type { TerminalGrant } from "../api/schemas";
import { USE_MOCKS } from "../lib/env";
import { AgentTerminalTransport, JupyterTerminalTransport } from "./sockets";
import type { TerminalTransport } from "./types";

export { MAX_TRIES } from "./sockets";
export type { TerminalTransport, TransportStatus } from "./types";

export async function createTerminalTransport(grant: TerminalGrant): Promise<TerminalTransport> {
  if (grant.wsUrl.startsWith("mock://")) {
    if (!USE_MOCKS) throw new Error("A mock terminal address reached a build without mocks.");
    const { createMockTransport } = await import("@irep/labs-mock-layer");
    return createMockTransport();
  }
  return grant.adapter === "jupyterhub" ? new JupyterTerminalTransport() : new AgentTerminalTransport();
}
