/**
 * Mock read-only view (`mock://lab-sessions/{sessionId}/spectate/{linkId}`). For the student's own mock lab it
 * follows the real terminal (scrollback, then live output). The classmates in the mock batch have no lab, so
 * their view replays a short session on a fresh mock machine of their kind, typed out like a person would.
 *
 * Like every SpectateTransport it has no way to send anything: there is no send, no resize, no stdin (risk 3).
 */
import type { LabKind } from "../api/schemas";
import type { SpectateTransport, TransportStatus } from "../transport/types";
import { getPreset } from "./presets";
import { db, liveRows } from "./db";
import { MockMachine } from "./machine/machine";
import { TerminalSession } from "./machine/terminal";
import { watchShell } from "./transport";

const enc = new TextEncoder();

const SCRIPTS: Record<LabKind, string[]> = {
  linux: ["ls -la", "cat notes.md", "bash practice.sh", "ls backups", "sudo -l"],
  docker_k8s: ["docker build -t shop-app:1.0 shop-app", "kubectl apply -f k8s/", "kubectl get pods", "kubectl get svc"],
  ai_notebook: ["ls notebooks", "ls -l /datasets/sms-spam", "head -3 /datasets/sms-spam/train.csv"],
  cloud: ["cat notes.md", "ls site", "cat main.tf"],
};

class MockSpectate implements SpectateTransport {
  private dataCb: (d: Uint8Array) => void = () => {};
  private statusCb: (s: TransportStatus | "unavailable", info?: { reason?: string }) => void = () => {};
  private timers: ReturnType<typeof setTimeout>[] = [];
  private unwatch: (() => void) | null = null;
  private closed = false;

  connect(o: { wsUrl: string }): void {
    const m = /^mock:\/\/lab-sessions\/([^/]+)\/spectate\/([^/]+)$/.exec(o.wsUrl);
    this.statusCb("connecting");
    if (!m || !db.spectateLinks.has(m[2]) || getPreset() === "spectate-readonly-failed") {
      this.later(() => this.statusCb("unavailable", { reason: "read-only not confirmed" }), 200);
      return;
    }
    const sessionId = m[1];
    this.later(() => {
      if (this.closed) return;
      this.statusCb("open");
      this.unwatch = watchShell(sessionId, (s) => this.dataCb(enc.encode(s)));
      if (!this.unwatch) this.replay(sessionId);
    }, 150);
  }

  /** A classmate's lab: type the script on a fresh machine, one character at a time. */
  private replay(sessionId: string): void {
    const kind = liveRows().find((r) => r.sessionId === sessionId)?.kind ?? (db.sessions.get(sessionId)?.kind ?? "linux");
    const term = new TerminalSession(new MockMachine(kind));
    this.dataCb(enc.encode(term.banner()));
    let at = 600;
    for (const cmd of SCRIPTS[kind]) {
      for (const ch of cmd) { this.later(() => this.dataCb(enc.encode(term.input(ch))), at); at += 70; }
      this.later(() => this.dataCb(enc.encode(term.input("\r"))), at);
      at += 1500;
    }
  }

  close(): void {
    this.closed = true;
    this.timers.forEach(clearTimeout);
    this.unwatch?.();
    this.statusCb("closed");
  }
  onData(cb: (d: Uint8Array) => void): void { this.dataCb = cb; }
  onStatus(cb: (s: TransportStatus | "unavailable", info?: { reason?: string }) => void): void { this.statusCb = cb; }

  private later(fn: () => void, ms: number): void { this.timers.push(setTimeout(fn, ms)); }
}

export function createMockSpectate(): SpectateTransport {
  return new MockSpectate();
}
