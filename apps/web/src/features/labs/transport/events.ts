/**
 * The session events channel (contracts/labs.ws.md §1): `{wsBase}/lab-sessions/{id}/events`, hello frame with the
 * session's `eventsTicket`, then JSON events from the server. Each message is parsed with zod; anything malformed
 * becomes a `notice`, never an exception. Reconnects with backoff and a fresh ticket; after MAX_TRIES it reports
 * "failed" and the screen falls back to polling every 5 s.
 */
import { SessionEvent } from "../api/schemas";
import { LABS_WS_BASE, USE_MOCKS } from "../lib/env";
import { MAX_TRIES } from "./sockets";

export type SessionEventMsg = import("zod").infer<typeof SessionEvent>;
export type EventsStatus = "connecting" | "open" | "reconnecting" | "failed" | "closed";

export interface SessionEvents {
  /** Connects. Call after onEvent and onStatus, so no event is missed. */
  start(): void;
  onEvent(cb: (e: SessionEventMsg) => void): void;
  onStatus(cb: (s: EventsStatus) => void): void;
  close(): void;
}

/** Parses one frame. Unknown or malformed frames become a warning notice (the contract's rule). */
export function parseEvent(raw: unknown): SessionEventMsg {
  let data: unknown = raw;
  if (typeof raw === "string") {
    try { data = JSON.parse(raw); } catch { data = undefined; }
  }
  const r = SessionEvent.safeParse(data);
  return r.success ? r.data : { t: "notice", level: "warn", message: "An update from the lab could not be read." };
}

class SocketEvents implements SessionEvents {
  private ws?: WebSocket;
  private eventCb: (e: SessionEventMsg) => void = () => {};
  private statusCb: (s: EventsStatus) => void = () => {};
  private tries = 0;
  private closed = false;
  private retry?: ReturnType<typeof setTimeout>;

  constructor(private sessionId: string, private ticket: () => Promise<string | undefined>) {}

  start(): void {
    this.statusCb("connecting");
    this.dial();
  }

  private async dial(): Promise<void> {
    if (this.closed) return;
    const ticket = await this.ticket().catch(() => undefined);
    if (this.closed) return;
    const ws = new WebSocket(`${LABS_WS_BASE}/lab-sessions/${encodeURIComponent(this.sessionId)}/events`);
    this.ws = ws;
    ws.onopen = () => { this.tries = 0; ws.send(JSON.stringify({ t: "hello", ticket })); this.statusCb("open"); };
    ws.onmessage = (e) => { if (typeof e.data === "string") this.eventCb(parseEvent(e.data)); };
    ws.onclose = (e) => {
      if (this.closed) return;
      if (e.code === 4401 || e.code === 4403 || e.code === 4404 || this.tries >= MAX_TRIES) { this.statusCb("failed"); return; }
      this.tries += 1;
      this.statusCb("reconnecting");
      const base = Math.min(30_000, 1000 * 2 ** (this.tries - 1));
      this.retry = setTimeout(() => this.dial(), base / 2 + Math.random() * base / 2);
    };
  }

  onEvent(cb: (e: SessionEventMsg) => void): void { this.eventCb = cb; }
  onStatus(cb: (s: EventsStatus) => void): void { this.statusCb = cb; }
  close(): void {
    this.closed = true;
    clearTimeout(this.retry);
    this.ws?.close(1000);
  }
}

/** `ticket` is called on every (re)connect, so an expired ticket is replaced by a fresh one from the session. */
export async function connectSessionEvents(sessionId: string, ticket: () => Promise<string | undefined>): Promise<SessionEvents> {
  if (USE_MOCKS) {
    const { createMockEvents } = await import("@irep/labs-mock-layer");
    return createMockEvents(sessionId);
  }
  return new SocketEvents(sessionId, ticket);
}
