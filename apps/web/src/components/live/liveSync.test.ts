import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pollInterval, reconnectDelay, refetchDelay, shouldReconnect, startLiveSync } from "./liveSync";

class FakeSocket {
  static all: FakeSocket[] = [];
  readyState = 0;
  sent: string[] = [];
  closed = false;
  onopen: ((ev: unknown) => void) | null = null;
  onmessage: ((ev: unknown) => void) | null = null;
  onclose: ((ev: { code: number }) => void) | null = null;
  constructor(public url: string) { FakeSocket.all.push(this); }
  send(d: string) { this.sent.push(d); }
  close() { this.closed = true; }
  open() { this.readyState = 1; this.onopen?.({}); }
  message() { this.onmessage?.({ data: "{}" }); }
  drop(code = 1006) { this.readyState = 3; this.onclose?.({ code }); }
}

const half = () => 0.5;

function start(load: () => void, url: string | null = "ws://api/ws/live/s1") {
  return startLiveSync({ url, load, makeSocket: (u) => new FakeSocket(u), rand: half, now: () => Date.now() });
}

beforeEach(() => { vi.useFakeTimers(); FakeSocket.all = []; });
afterEach(() => { vi.useRealTimers(); });

describe("timing helpers", () => {
  it("spreads refetches over 300–800 ms", () => {
    expect(refetchDelay(() => 0)).toBe(300);
    expect(refetchDelay(() => 0.999)).toBeLessThan(800);
  });
  it("polls slowly while the socket is open", () => {
    expect(pollInterval(true)).toBe(20_000);
    expect(pollInterval(false)).toBe(5_000);
  });
  it("backs off up to 30 s with jitter", () => {
    expect(reconnectDelay(0, () => 1)).toBe(1000);
    expect(reconnectDelay(3, () => 1)).toBe(8000);
    expect(reconnectDelay(10, () => 1)).toBe(30_000);
    expect(reconnectDelay(10, () => 0)).toBe(15_000);
  });
  it("does not reconnect after a refused token or a class that is not yours", () => {
    expect(shouldReconnect(4401)).toBe(false);
    expect(shouldReconnect(4404)).toBe(false);
    expect(shouldReconnect(1006)).toBe(true);
  });
});

describe("startLiveSync", () => {
  it("turns a burst of messages into one refetch after the delay", () => {
    const load = vi.fn();
    const stop = start(load);
    const ws = FakeSocket.all[0];
    ws.open();
    ws.message(); ws.message(); ws.message();
    vi.advanceTimersByTime(549);
    expect(load).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);                    // 300 + 0.5 × 500
    expect(load).toHaveBeenCalledTimes(1);
    ws.message();
    vi.advanceTimersByTime(550);
    expect(load).toHaveBeenCalledTimes(2);
    stop();
  });

  it("polls every 20 s while open and every 5 s while closed", () => {
    const load = vi.fn();
    const stop = start(load);
    const ws = FakeSocket.all[0];
    ws.open();
    vi.advanceTimersByTime(19_000);
    expect(load).toHaveBeenCalledTimes(0);
    vi.advanceTimersByTime(1_000);
    expect(load).toHaveBeenCalledTimes(1);
    ws.drop();                                    // closed: back to 5 s
    load.mockClear();
    vi.advanceTimersByTime(5_000);
    expect(load).toHaveBeenCalledTimes(1);
    stop();
  });

  it("reconnects with backoff and refetches once back", () => {
    const load = vi.fn();
    const stop = start(load);
    FakeSocket.all[0].open();
    FakeSocket.all[0].drop();
    vi.advanceTimersByTime(749);                  // attempt 0: 1000 × 0.75
    expect(FakeSocket.all).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(FakeSocket.all).toHaveLength(2);
    FakeSocket.all[1].drop();
    vi.advanceTimersByTime(1499);                 // attempt 1: 2000 × 0.75
    expect(FakeSocket.all).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(FakeSocket.all).toHaveLength(3);
    load.mockClear();
    FakeSocket.all[2].open();
    vi.advanceTimersByTime(550);
    expect(load).toHaveBeenCalledTimes(1);        // catch up on what was missed
    FakeSocket.all[2].drop();
    vi.advanceTimersByTime(750);                  // attempt reset after a good connection
    expect(FakeSocket.all).toHaveLength(4);
    stop();
  });

  it("stops reconnecting after 4401 but keeps polling", () => {
    const load = vi.fn();
    const stop = start(load);
    FakeSocket.all[0].drop(4401);
    vi.advanceTimersByTime(60_000);
    expect(FakeSocket.all).toHaveLength(1);
    expect(load).toHaveBeenCalledTimes(12);
    stop();
  });

  it("pings the open socket and cleans up on stop", () => {
    const load = vi.fn();
    const stop = start(load);
    const ws = FakeSocket.all[0];
    ws.open();
    vi.advanceTimersByTime(25_000);
    expect(ws.sent).toEqual(["ping"]);
    ws.message();
    stop();
    expect(ws.closed).toBe(true);
    ws.drop();
    vi.advanceTimersByTime(60_000);
    expect(load).toHaveBeenCalledTimes(1);        // the 20 s poll before stop; nothing after
    expect(FakeSocket.all).toHaveLength(1);
  });

  it("polls only when there is no socket address", () => {
    const load = vi.fn();
    const stop = start(load, null);
    expect(FakeSocket.all).toHaveLength(0);
    vi.advanceTimersByTime(10_000);
    expect(load).toHaveBeenCalledTimes(2);
    stop();
  });
});
