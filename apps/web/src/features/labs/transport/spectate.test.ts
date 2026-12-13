/** Risk 3: the trainer's live view never sends input, and fails closed when read-only is not confirmed. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { AgentSpectate, JupyterSpectate } from "./spectate";

class FakeSocket {
  static last: FakeSocket;
  sent: string[] = [];
  binaryType = "";
  closed = false;
  onopen?: () => void;
  onmessage?: (e: { data: unknown }) => void;
  onclose?: () => void;
  constructor(public url: string) { FakeSocket.last = this; }
  send(d: string) { this.sent.push(d); }
  close() { this.closed = true; this.onclose?.(); }
}

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("AgentSpectate", () => {
  it("sends only the hello and shows output after a read-only ready", () => {
    vi.stubGlobal("WebSocket", FakeSocket);
    const t = new AgentSpectate();
    const statuses: string[] = [];
    const out: number[] = [];
    t.onStatus((s) => statuses.push(s));
    t.onData((d) => out.push(d.length));
    t.connect({ wsUrl: "wss://agent/spectate", ticket: "tk" });
    const ws = FakeSocket.last;
    ws.onopen!();
    ws.onmessage!({ data: JSON.stringify({ t: "ready", readOnly: true }) });
    ws.onmessage!({ data: new Uint8Array([104, 105]).buffer });
    expect(ws.sent).toEqual([JSON.stringify({ t: "hello", ticket: "tk" })]);
    expect(statuses).toContain("open");
    expect(out).toEqual([2]);
    expect("send" in t).toBe(false);
  });

  it("is unavailable and drops output when the server does not confirm read-only", () => {
    vi.stubGlobal("WebSocket", FakeSocket);
    const t = new AgentSpectate();
    const statuses: string[] = [];
    const out: number[] = [];
    t.onStatus((s) => statuses.push(s));
    t.onData((d) => out.push(d.length));
    t.connect({ wsUrl: "wss://agent/spectate" });
    const ws = FakeSocket.last;
    ws.onopen!();
    ws.onmessage!({ data: JSON.stringify({ t: "ready", readOnly: false }) });
    ws.onmessage!({ data: new Uint8Array([1]).buffer });
    expect(statuses.at(-1)).toBe("unavailable");
    expect(statuses).not.toContain("open");
    expect(ws.closed).toBe(true);
    expect(out).toEqual([]);
  });
});

describe("JupyterSpectate", () => {
  it("sends nothing and is unavailable when no output arrives 10 s after setup", () => {
    vi.useFakeTimers();
    vi.stubGlobal("WebSocket", FakeSocket);
    const t = new JupyterSpectate();
    const statuses: string[] = [];
    t.onStatus((s) => statuses.push(s));
    t.connect({ wsUrl: "wss://hub/terminals/websocket/1", token: "x" });
    const ws = FakeSocket.last;
    ws.onmessage!({ data: JSON.stringify(["setup", {}]) });
    vi.advanceTimersByTime(10_001);
    expect(ws.sent).toEqual([]);
    expect(statuses.at(-1)).toBe("unavailable");
    expect("send" in t).toBe(false);
  });
});
