/**
 * The trainer's read-only view (contracts/labs.ws.md §4, risk 3). These classes have no send path: the only frame
 * the agent view ever sends is the hello, and the Jupyter view sends nothing. If the server cannot confirm a
 * read-only view the status is "unavailable" and the screen says "Live view unavailable"; it never falls back to
 * a normal terminal.
 */
import type { SpectateLink } from "../api/schemas";
import { USE_MOCKS } from "../lib/env";
import type { SpectateTransport, TransportStatus } from "./types";

type Status = TransportStatus | "unavailable";
type StatusCb = (s: Status, info?: { reason?: string }) => void;
const enc = new TextEncoder();

/** Agent: hello with the ticket; the server's `ready` must say readOnly true, or the view closes. */
export class AgentSpectate implements SpectateTransport {
  private ws?: WebSocket;
  private dataCb: (d: Uint8Array) => void = () => {};
  private statusCb: StatusCb = () => {};
  private confirmed = false;

  connect(o: { wsUrl: string; ticket?: string }): void {
    this.statusCb("connecting");
    const ws = new WebSocket(o.wsUrl);
    ws.binaryType = "arraybuffer";
    this.ws = ws;
    ws.onopen = () => ws.send(JSON.stringify({ t: "hello", ticket: o.ticket }));
    ws.onmessage = (e) => {
      if (typeof e.data === "string") {
        let msg: { t?: string; readOnly?: boolean } = {};
        try { msg = JSON.parse(e.data); } catch { /* ignored */ }
        if (msg.t === "ready") {
          if (msg.readOnly !== true) { this.fail("server did not confirm read-only"); return; }
          this.confirmed = true;
          this.statusCb("open");
        }
        return;
      }
      if (this.confirmed && e.data instanceof ArrayBuffer) this.dataCb(new Uint8Array(e.data));
    };
    ws.onclose = () => { if (this.ws === ws) this.statusCb(this.confirmed ? "closed" : "unavailable"); };
  }

  private fail(reason: string): void {
    const ws = this.ws;
    this.ws = undefined;
    ws?.close(1000);
    this.statusCb("unavailable", { reason });
  }

  close(): void { const ws = this.ws; this.ws = undefined; ws?.close(1000); this.statusCb("closed"); }
  onData(cb: (d: Uint8Array) => void): void { this.dataCb = cb; }
  onStatus(cb: StatusCb): void { this.statusCb = cb; }
}

/** Jupyter: the server attaches `tmux attach -r`; after `setup`, output must arrive within 10 s. */
export class JupyterSpectate implements SpectateTransport {
  private ws?: WebSocket;
  private dataCb: (d: Uint8Array) => void = () => {};
  private statusCb: StatusCb = () => {};
  private watchdog?: ReturnType<typeof setTimeout>;
  private live = false;

  connect(o: { wsUrl: string; token?: string }): void {
    this.statusCb("connecting");
    const url = o.token ? `${o.wsUrl}${o.wsUrl.includes("?") ? "&" : "?"}token=${encodeURIComponent(o.token)}` : o.wsUrl;
    const ws = new WebSocket(url);
    this.ws = ws;
    ws.onmessage = (e) => {
      if (typeof e.data !== "string") return;
      let msg: unknown;
      try { msg = JSON.parse(e.data); } catch { return; }
      if (!Array.isArray(msg)) return;
      if (msg[0] === "setup") {
        this.watchdog = setTimeout(() => { if (!this.live) this.fail(); }, 10_000);
      } else if (msg[0] === "stdout" && typeof msg[1] === "string") {
        if (!this.live) { this.live = true; clearTimeout(this.watchdog); this.statusCb("open"); }
        this.dataCb(enc.encode(msg[1]));
      }
    };
    ws.onclose = () => { clearTimeout(this.watchdog); if (this.ws === ws) this.statusCb(this.live ? "closed" : "unavailable"); };
  }

  private fail(): void { const ws = this.ws; this.ws = undefined; ws?.close(1000); this.statusCb("unavailable", { reason: "no read-only output" }); }
  close(): void { clearTimeout(this.watchdog); const ws = this.ws; this.ws = undefined; ws?.close(1000); this.statusCb("closed"); }
  onData(cb: (d: Uint8Array) => void): void { this.dataCb = cb; }
  onStatus(cb: StatusCb): void { this.statusCb = cb; }
}

export async function createSpectateTransport(link: SpectateLink): Promise<SpectateTransport> {
  if (link.wsUrl.startsWith("mock://")) {
    if (!USE_MOCKS) throw new Error("A mock view address reached a build without mocks.");
    const { createMockSpectate } = await import("@irep/labs-mock-layer");
    return createMockSpectate();
  }
  return link.adapter === "jupyterhub" ? new JupyterSpectate() : new AgentSpectate();
}
