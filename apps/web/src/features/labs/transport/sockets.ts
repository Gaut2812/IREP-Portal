/**
 * Real terminal sockets (contracts/labs.ws.md §2 and §3). Both reconnect on their own with jittered backoff and
 * report "reconnecting" with the try number in `info.code`, so the reconnect strip can say "Try 3 of 8".
 *
 * Never log terminal data (plan v1.5 §7).
 */
import type { TerminalTransport, TransportStatus } from "./types";

export const MAX_TRIES = 8;
type StatusCb = (s: TransportStatus, info?: { code?: number; reason?: string }) => void;
type Opts = { wsUrl: string; ticket?: string; token?: string; terminalName?: string; cols: number; rows: number };

abstract class ReconnectingSocket implements TerminalTransport {
  protected ws?: WebSocket;
  protected opts?: Opts;
  protected dataCb: (d: Uint8Array) => void = () => {};
  protected statusCb: StatusCb = () => {};
  protected latencyCb: (ms: number) => void = () => {};
  private tries = 0;
  private closed = false;
  private retry?: ReturnType<typeof setTimeout>;
  private pinger?: ReturnType<typeof setInterval>;

  connect(o: Opts): void {
    this.opts = o;
    this.statusCb("connecting");
    this.dial();
  }

  private dial(): void {
    if (this.closed || !this.opts) return;
    const ws = new WebSocket(this.url(this.opts));
    ws.binaryType = "arraybuffer";
    this.ws = ws;
    ws.onopen = () => {
      this.tries = 0;
      this.hello(ws);
      this.statusCb("open");
      this.pinger = setInterval(() => this.ping(), 20_000);
      this.ping();
    };
    ws.onmessage = (e) => this.message(e.data);
    ws.onclose = (e) => {
      clearInterval(this.pinger);
      if (this.closed) return;
      if (e.code === 4401 || e.code === 4403 || e.code === 4404 || this.tries >= MAX_TRIES) {
        this.statusCb("failed", { code: e.code, reason: e.reason });
        return;
      }
      this.tries += 1;
      this.statusCb("reconnecting", { code: this.tries });
      const base = Math.min(30_000, 1000 * 2 ** (this.tries - 1));
      this.retry = setTimeout(() => this.dial(), base / 2 + Math.random() * base / 2);
    };
  }

  protected sendText(s: string): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(s);
  }

  abstract send(data: Uint8Array | string): void;
  abstract resize(cols: number, rows: number): void;
  protected abstract url(o: Opts): string;
  protected abstract hello(ws: WebSocket): void;
  protected abstract message(data: unknown): void;
  protected abstract ping(): void;

  close(): void {
    this.closed = true;
    clearTimeout(this.retry);
    clearInterval(this.pinger);
    this.ws?.close(1000);
    this.statusCb("closed");
  }

  onData(cb: (d: Uint8Array) => void): void { this.dataCb = cb; }
  onStatus(cb: StatusCb): void { this.statusCb = cb; }
  onLatency(cb: (ms: number) => void): void { this.latencyCb = cb; }
}

const enc = new TextEncoder();
const dec = new TextDecoder();

/** JupyterHub terminado: JSON arrays `["stdin", s]`, `["set_size", rows, cols]`, `["stdout", s]`. */
export class JupyterTerminalTransport extends ReconnectingSocket {
  protected url(o: Opts): string {
    return o.token ? `${o.wsUrl}${o.wsUrl.includes("?") ? "&" : "?"}token=${encodeURIComponent(o.token)}` : o.wsUrl;
  }
  protected hello(): void {
    if (this.opts) this.sendText(JSON.stringify(["set_size", this.opts.rows, this.opts.cols]));
  }
  protected message(data: unknown): void {
    if (typeof data !== "string") return;
    let msg: unknown;
    try { msg = JSON.parse(data); } catch { return; }
    if (!Array.isArray(msg)) return;
    if (msg[0] === "stdout" && typeof msg[1] === "string") {
      this.dataCb(enc.encode(msg[1]));
    } else if (msg[0] === "disconnect") {
      this.ws?.close(4000, "disconnect");
    }
  }
  /** Terminado has no ping: time `GET /user/<name>/api/status` instead (labs.ws.md §3). */
  protected ping(): void {
    if (!this.opts) return;
    const status = this.opts.wsUrl.replace(/^ws/, "http").replace(/\/terminals\/websocket\/.*$/, "/api/status");
    const t0 = performance.now();
    fetch(status, { headers: this.opts.token ? { Authorization: `token ${this.opts.token}` } : {}, credentials: "include" })
      .then((r) => { if (r.ok) this.latencyCb(Math.round(performance.now() - t0)); })
      .catch(() => { /* the socket's own close handles a dead link */ });
  }
  send(data: Uint8Array | string): void {
    this.sendText(JSON.stringify(["stdin", typeof data === "string" ? data : dec.decode(data)]));
  }
  resize(cols: number, rows: number): void {
    if (this.opts) this.opts = { ...this.opts, cols, rows };
    this.sendText(JSON.stringify(["set_size", rows, cols]));
  }
}

/** The lab agent: binary terminal data; JSON control frames (hello, resize, ping/pong, ack). */
export class AgentTerminalTransport extends ReconnectingSocket {
  private received = 0;

  protected url(o: Opts): string { return o.wsUrl; }
  protected hello(): void {
    if (this.opts) this.sendText(JSON.stringify({ t: "hello", ticket: this.opts.ticket, cols: this.opts.cols, rows: this.opts.rows }));
  }
  protected message(data: unknown): void {
    if (data instanceof ArrayBuffer) {
      this.received += data.byteLength;
      if (this.received >= 65_536) { this.sendText(JSON.stringify({ t: "ack", bytes: this.received })); this.received = 0; }
      this.dataCb(new Uint8Array(data));
      return;
    }
    if (typeof data !== "string") return;
    let msg: { t?: string; ts?: number; code?: number; reason?: string };
    try { msg = JSON.parse(data); } catch { return; }
    if (msg.t === "pong" && typeof msg.ts === "number") this.latencyCb(Math.round(performance.now() - msg.ts));
    if (msg.t === "exit") this.statusCb("closed", { code: msg.code, reason: msg.reason });
  }
  protected ping(): void { this.sendText(JSON.stringify({ t: "ping", ts: performance.now() })); }
  send(data: Uint8Array | string): void {
    if (this.ws?.readyState !== WebSocket.OPEN) return;
    this.ws.send(typeof data === "string" ? enc.encode(data) : data);
  }
  resize(cols: number, rows: number): void {
    if (this.opts) this.opts = { ...this.opts, cols, rows };
    this.sendText(JSON.stringify({ t: "resize", cols, rows }));
  }
}
