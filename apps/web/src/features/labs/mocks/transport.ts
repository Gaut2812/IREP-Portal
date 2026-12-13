/**
 * MockTransport: a TerminalTransport whose far end is the mock lab machine (step 6). The grant's wsUrl is
 * `mock://lab-sessions/{sessionId}/terminals/{terminalId}`. One shell per terminal lives for the session, so a
 * reconnect (or a tab switch that remounts xterm) finds the same shell, history and working directory, as with
 * a real lab. In bad-network mode the socket drops now and then, and latency moves around. The `terminal-drop`
 * preset drops each terminal once, 3 s after it opens, and comes back on the third try (UI reference p6).
 *
 * Never log what passes through here (plan v1.5 §7).
 */
import type { TerminalTransport, TransportStatus } from "../transport/types";
import { getChaos, mulberry32 } from "./chaos";
import { machineFor } from "./db";
import { getPreset } from "./presets";
import { TerminalSession } from "./machine/terminal";

interface Shell { term: TerminalSession; opened: boolean; scrollback: string; watchers: Set<(s: string) => void> }
const shells = new Map<string, Shell>();
const SCROLLBACK = 64 * 1024;

/** The trainer's read-only view of a mock student terminal: what it shows now, then everything it prints. */
export function watchShell(sessionId: string, cb: (s: string) => void): (() => void) | null {
  const entry = [...shells.entries()].find(([k]) => k.startsWith(`${sessionId}/`))?.[1];
  if (!entry) return null;
  cb(entry.scrollback);
  entry.watchers.add(cb);
  return () => entry.watchers.delete(cb);
}
const enc = new TextEncoder();
const dec = new TextDecoder();

export function resetMockShells(): void {
  shells.clear();
}

export class MockTransport implements TerminalTransport {
  private dataCb: (d: Uint8Array) => void = () => {};
  private statusCb: (s: TransportStatus, info?: { code?: number; reason?: string }) => void = () => {};
  private latencyCb: (ms: number) => void = () => {};
  private key = "";
  private timers: ReturnType<typeof setTimeout>[] = [];
  private pinger?: ReturnType<typeof setInterval>;
  private closed = false;
  private open = false;
  private tries = 0;
  private rand = mulberry32(getChaos().seed);
  private dropped = false;   // terminal-drop: only the first connection drops

  connect(o: { wsUrl: string; cols: number; rows: number }): void {
    const m = /^mock:\/\/lab-sessions\/([^/]+)\/terminals\/([^/]+)$/.exec(o.wsUrl);
    if (!m) { this.statusCb("failed", { reason: "bad terminal address" }); return; }
    this.key = `${m[1]}/${m[2]}`;
    this.statusCb("connecting");
    this.later(() => this.attach(m[1]), 120);
  }

  private attach(sessionId: string): void {
    if (this.closed) return;
    const machine = machineFor(sessionId);
    if (!machine) { this.statusCb("failed", { code: 4404, reason: "lab not found" }); return; }
    let entry = shells.get(this.key);
    if (!entry || entry.term.m !== machine) {          // a Reset machine gives a new shell
      entry = { term: new TerminalSession(machine), opened: false, scrollback: "", watchers: new Set() };
      shells.set(this.key, entry);
    }
    this.open = true;
    this.tries = 0;
    this.statusCb("open");
    this.emit(entry.opened ? `\r\n${entry.term.prompt()}` : entry.term.banner());
    entry.opened = true;
    this.ping();
    this.pinger = setInterval(() => this.ping(), 5000);
    this.maybeDrop(sessionId);
  }

  private ping(): void {
    const chaos = getChaos();
    this.latencyCb(chaos.enabled ? Math.round(60 + this.rand() * 340) : 38 + Math.round(this.rand() * 8));
  }

  /** Bad-network mode: drop the socket after 20–60 s, then reconnect with backoff (1, 2, 4 … s). */
  private maybeDrop(sessionId: string): void {
    if (getPreset() === "terminal-drop" && !this.dropped) {
      this.dropped = true;
      this.later(() => {
        if (this.closed || !this.open) return;
        this.open = false;
        clearInterval(this.pinger);
        this.reconnect(sessionId, 3);
      }, 3000);
      return;
    }
    if (!getChaos().enabled) return;
    this.later(() => {
      if (this.closed || !this.open) return;
      this.open = false;
      clearInterval(this.pinger);
      this.reconnect(sessionId);
    }, 20_000 + this.rand() * 40_000);
  }

  /** `succeedOn`: the try that gets through (terminal-drop); otherwise each try fails with chance 0.3. */
  private reconnect(sessionId: string, succeedOn?: number): void {
    this.tries += 1;
    this.statusCb("reconnecting", { code: this.tries });
    const wait = Math.min(30_000, 1000 * 2 ** (this.tries - 1));
    this.later(() => {
      if (this.closed) return;
      const fails = succeedOn ? this.tries < succeedOn : this.rand() < 0.3;
      if (fails && this.tries < 8) this.reconnect(sessionId, succeedOn);
      else this.attach(sessionId);
    }, wait);
  }

  send(data: Uint8Array | string): void {
    if (!this.open) return;
    const entry = shells.get(this.key);
    if (!entry) return;
    const out = entry.term.input(typeof data === "string" ? data : dec.decode(data));
    if (out) this.emit(out);
  }

  resize(): void { /* the mock shell does not wrap lines itself */ }

  close(): void {
    this.closed = true;
    this.open = false;
    clearInterval(this.pinger);
    this.timers.forEach(clearTimeout);
    this.statusCb("closed");
  }

  onData(cb: (d: Uint8Array) => void): void { this.dataCb = cb; }
  onStatus(cb: (s: TransportStatus, info?: { code?: number; reason?: string }) => void): void { this.statusCb = cb; }
  onLatency(cb: (ms: number) => void): void { this.latencyCb = cb; }

  private emit(s: string): void {
    const entry = shells.get(this.key);
    if (entry) {
      entry.scrollback = (entry.scrollback + s).slice(-SCROLLBACK);
      entry.watchers.forEach((w) => w(s));
    }
    this.dataCb(enc.encode(s));
  }

  private later(fn: () => void, ms: number): void {
    this.timers.push(setTimeout(fn, ms));
  }
}

export function createMockTransport(): TerminalTransport {
  return new MockTransport();
}
