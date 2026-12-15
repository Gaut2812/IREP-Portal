/**
 * The notebook kernel client (contracts/labs.ws.md §5; AI Notebook and Cloud plan, step N2).
 *
 * `KernelClient` speaks the Jupyter messaging protocol over a `KernelWire`:
 * - `JupyterKernelWire`: the Jupyter Server kernel channel on the lab's hub (pilot);
 * - `AgentKernelWire`: the lab agent's socket, after a `hello` with the grant's ticket;
 * - the mock kernel (`mock://` grants), only in a mocks build.
 *
 * It tracks each execution from request to `execute_reply` plus the kernel going idle, so every output of a cell
 * has arrived when its promise settles. On a dropped socket it reconnects with a fresh grant and the same client
 * session id: Jupyter Server keeps the session's messages while it is away, so cells that were running keep
 * running and their outputs still arrive. Restart and interrupt are REST calls, so they work while the socket is
 * down. Never log code or outputs.
 */
import type { KernelGrant } from "../api/schemas";
import { USE_MOCKS } from "../lib/env";
import { appendOutput, type NbOutput } from "../notebook/nbformat";
import {
  type KernelContents, type KernelMessage, makeMessage, messageToOutput, newMsgId, type OutgoingMessage, parseKernelMessage,
} from "../notebook/messages";

// ---------------------------------------------------------------- wires

export interface WireHandlers {
  onMessage(raw: unknown): void;
  onClose(info: { code: number; reason?: string }): void;
}

/** One socket to one kernel. `open` resolves once messages can be sent. */
export interface KernelWire {
  open(h: WireHandlers): Promise<void>;
  send(msg: OutgoingMessage): void;
  close(): void;
}

/** Close codes after which reconnecting cannot help (bad ticket, no such kernel). */
export const PERMANENT_CLOSE = new Set([4401, 4403, 4404]);

abstract class SocketWire implements KernelWire {
  protected ws?: WebSocket;
  private closedByUs = false;

  constructor(protected grant: KernelGrant, protected clientSession: string) {}

  protected abstract url(): string;
  /** Called when the socket opens; resolve `ready` when the channel can carry messages. */
  protected abstract opened(ready: () => void): void;
  /** A text frame that is not a kernel message (agent control frames). Return true if it was handled. */
  protected control(msg: unknown, ready: () => void): boolean {
    void msg; void ready;
    return false;
  }

  open(h: WireHandlers): Promise<void> {
    return new Promise((resolve, reject) => {
      let isReady = false;
      const ready = () => { if (!isReady) { isReady = true; resolve(); } };
      const ws = new WebSocket(this.url());
      this.ws = ws;
      ws.onopen = () => this.opened(ready);
      ws.onmessage = (e) => {
        if (typeof e.data !== "string") return;   // binary buffers (widgets, comms) are not used
        let msg: unknown;
        try { msg = JSON.parse(e.data); } catch { return; }
        if (this.control(msg, ready)) return;
        h.onMessage(msg);
      };
      ws.onclose = (e) => {
        if (!isReady) { reject(Object.assign(new Error("The kernel socket closed before it was ready."), { code: e.code })); return; }
        if (!this.closedByUs) h.onClose({ code: e.code, reason: e.reason });
      };
    });
  }

  send(msg: OutgoingMessage): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  close(): void {
    this.closedByUs = true;
    this.ws?.close(1000);
  }
}

/** Jupyter Server: `…/api/kernels/<id>/channels?session_id=…`, JSON messages with a `channel` field, no hello. */
export class JupyterKernelWire extends SocketWire {
  protected url(): string {
    const sep = this.grant.wsUrl.includes("?") ? "&" : "?";
    const token = this.grant.token ? `&token=${encodeURIComponent(this.grant.token)}` : "";
    return `${this.grant.wsUrl}${sep}session_id=${encodeURIComponent(this.clientSession)}${token}`;
  }
  protected opened(ready: () => void): void { ready(); }
}

/** The lab agent: `{"t":"hello","ticket","session"}` first; Jupyter messages after its `{"t":"ready"}`. */
export class AgentKernelWire extends SocketWire {
  protected url(): string { return this.grant.wsUrl; }
  protected opened(): void {
    this.ws?.send(JSON.stringify({ t: "hello", ticket: this.grant.ticket, session: this.clientSession }));
  }
  protected control(msg: unknown, ready: () => void): boolean {
    if (typeof msg !== "object" || msg === null || !("t" in msg)) return false;
    if ((msg as { t: unknown }).t === "ready") ready();
    return true;   // other control frames (notice, pong) are not kernel messages
  }
}

/** Picks the wire for a grant. `mock://` goes to the mock kernel, which exists only in a mocks build. */
export async function createKernelWire(grant: KernelGrant, clientSession: string): Promise<KernelWire> {
  if (grant.wsUrl.startsWith("mock://")) {
    if (!USE_MOCKS) throw new Error("A mock kernel address reached a build without mocks.");
    const { createMockKernelWire } = await import("@irep/labs-mock-layer");
    return createMockKernelWire(grant, clientSession);
  }
  return grant.adapter === "jupyterhub" ? new JupyterKernelWire(grant, clientSession) : new AgentKernelWire(grant, clientSession);
}

// ---------------------------------------------------------------- client

/** What the toolbar and status bar show. */
export type KernelState =
  | "connecting" | "starting" | "idle" | "busy" | "restarting" | "reconnecting" | "dead" | "failed" | "closed";

export interface ExecuteHandlers {
  /** The kernel took the cell: it now has this execution count ([*] becomes [n] when it ends). */
  onStart?(executionCount: number | null): void;
  /** Outputs in arrival order (use `appendOutput` to join stream text). */
  onOutput?(output: NbOutput): void;
  /** `clear_output`: with `wait`, clear just before the next output arrives. */
  onClear?(wait: boolean): void;
}

export interface ExecuteResult {
  /** `aborted`: the cell did not run, or stopped without a reply (restart, kernel died, gave up reconnecting). */
  status: "ok" | "error" | "aborted";
  executionCount: number | null;
  /** Every output of the cell, joined as Jupyter shows them. */
  outputs: NbOutput[];
}

export interface KernelClientOptions {
  grant: KernelGrant;
  /** A fresh grant for the same kernel, after the socket dropped (`labsApi.openKernel(sessionId, { kernelId })`). */
  regrant(): Promise<KernelGrant>;
  /** REST, so they work while the socket is down (`labsApi.interruptKernel`, `restartKernel`). */
  interrupt(): Promise<void>;
  restart(): Promise<void>;
  createWire?(grant: KernelGrant, clientSession: string): Promise<KernelWire>;
  maxTries?: number;
  /** Delay before reconnect try n (1-based). Default 1, 2, 4 … 30 s with jitter. */
  backoffMs?(n: number): number;
}

type Pending = {
  handlers: ExecuteHandlers;
  outputs: NbOutput[];
  clearOnNext: boolean;
  reply?: KernelContents["execute_reply"];
  idle: boolean;
  resolve(r: ExecuteResult): void;
};
type Request = { type: string; resolve(m: KernelMessage): void; reject(e: Error): void };

export class KernelRequestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "KernelRequestError";
  }
}

export const KERNEL_MAX_TRIES = 8;

export class KernelClient {
  /** One id for the life of this editor: Jupyter Server buffers messages for it across reconnects. */
  readonly clientSession = newMsgId();
  private wire?: KernelWire;
  private grant: KernelGrant;
  private state: KernelState = "connecting";
  private stateCbs = new Set<(s: KernelState, info?: { try?: number }) => void>();
  private noticeCbs = new Set<(text: string) => void>();
  private pending = new Map<string, Pending>();
  private requests = new Map<string, Request>();
  private outbox: OutgoingMessage[] = [];
  private open = false;
  private closed = false;
  private tries = 0;
  private retry?: ReturnType<typeof setTimeout>;
  private language?: { name: string; version?: string };

  constructor(private o: KernelClientOptions) {
    this.grant = o.grant;
  }

  get kernelId(): string { return this.grant.kernelId; }
  get status(): KernelState { return this.state; }
  get languageInfo() { return this.language; }

  onState(cb: (s: KernelState, info?: { try?: number }) => void): () => void {
    this.stateCbs.add(cb);
    return () => this.stateCbs.delete(cb);
  }

  /** Things the student should know that are not outputs ("input() is not available"). */
  onNotice(cb: (text: string) => void): () => void {
    this.noticeCbs.add(cb);
    return () => this.noticeCbs.delete(cb);
  }

  /** Opens the socket and asks the kernel for its info; resolves when the kernel answered. */
  async connect(): Promise<void> {
    await this.dial();
    const info = await this.request("kernel_info_request", {});
    const c = info.content as KernelContents["kernel_info_reply"];
    if (c.language_info) this.language = { name: c.language_info.name, version: c.language_info.version };
    if (this.state === "connecting" || this.state === "starting") this.setState("idle");
  }

  /** Runs a cell. The kernel queues cells itself; send them in order and they run in order. */
  execute(code: string, handlers: ExecuteHandlers = {}): { msgId: string; done: Promise<ExecuteResult> } {
    const msg = makeMessage("execute_request", {
      code, silent: false, store_history: true, user_expressions: {}, allow_stdin: true, stop_on_error: true,
    }, { channel: "shell", session: this.clientSession });
    const done = new Promise<ExecuteResult>((resolve) => {
      this.pending.set(msg.header.msg_id, { handlers, outputs: [], clearOnNext: false, idle: false, resolve });
    });
    this.send(msg);
    return { msgId: msg.header.msg_id, done };
  }

  async complete(code: string, cursorPos: number): Promise<{ matches: string[]; cursorStart: number; cursorEnd: number }> {
    const m = await this.request("complete_request", { code, cursor_pos: cursorPos });
    const c = m.content as KernelContents["complete_reply"];
    return { matches: c.status === "ok" ? c.matches : [], cursorStart: c.cursor_start, cursorEnd: c.cursor_end };
  }

  /** Help for the name at the cursor (Shift+Tab), as plain text; null when the kernel found nothing. */
  async inspect(code: string, cursorPos: number): Promise<string | null> {
    const m = await this.request("inspect_request", { code, cursor_pos: cursorPos, detail_level: 0 });
    const c = m.content as KernelContents["inspect_reply"];
    const text = c.data["text/plain"];
    return c.status === "ok" && c.found && typeof text === "string" ? text : null;
  }

  /** Stops the running cell (KeyboardInterrupt). The cells queued after it are not run. */
  interrupt(): Promise<void> {
    return this.o.interrupt();
  }

  /** Restarts the kernel: variables are lost, files are kept. Running and queued cells end as `aborted`. */
  async restart(): Promise<void> {
    this.abortAll();
    this.setState("restarting");
    await this.o.restart();
  }

  /** The lab said the kernel died (`kernel_died` session event, for example out of memory). */
  markDead(): void {
    this.abortAll();
    this.setState("dead");
  }

  close(): void {
    this.closed = true;
    clearTimeout(this.retry);
    this.abortAll();
    this.wire?.close();
    this.setState("closed");
  }

  // ---------------------------------------------------------------- internals

  private setState(s: KernelState, info?: { try?: number }): void {
    if (this.state === s && !info) return;
    this.state = s;
    for (const cb of this.stateCbs) cb(s, info);
  }

  private async dial(): Promise<void> {
    const make = this.o.createWire ?? createKernelWire;
    const wire = await make(this.grant, this.clientSession);
    this.wire = wire;
    await wire.open({
      onMessage: (raw) => { if (this.wire === wire) this.receive(raw); },
      onClose: (info) => { if (this.wire === wire) this.dropped(info); },
    });
    this.open = true;
    this.tries = 0;
    const queued = this.outbox;
    this.outbox = [];
    for (const m of queued) wire.send(m);
  }

  private send(msg: OutgoingMessage): void {
    if (this.open && this.wire) this.wire.send(msg);
    else this.outbox.push(msg);
  }

  private request(type: string, content: Record<string, unknown>): Promise<KernelMessage> {
    const msg = makeMessage(type, content, { channel: "shell", session: this.clientSession });
    return new Promise((resolve, reject) => {
      this.requests.set(msg.header.msg_id, { type, resolve, reject });
      this.send(msg);
    });
  }

  private dropped(info: { code: number; reason?: string }): void {
    this.open = false;
    if (this.closed) return;
    if (PERMANENT_CLOSE.has(info.code) || this.tries >= (this.o.maxTries ?? KERNEL_MAX_TRIES)) {
      this.abortAll();
      this.setState("failed");
      return;
    }
    this.tries += 1;
    this.setState("reconnecting", { try: this.tries });
    const n = this.tries;
    const wait = this.o.backoffMs ? this.o.backoffMs(n) : (() => { const base = Math.min(30_000, 1000 * 2 ** (n - 1)); return base / 2 + Math.random() * base / 2; })();
    this.retry = setTimeout(() => { void this.reconnect(); }, wait);
  }

  private async reconnect(): Promise<void> {
    if (this.closed) return;
    try {
      this.grant = await this.o.regrant();
      await this.dial();
      // Ask for the status, which a kernel_info request returns around itself (busy, then idle or still busy).
      this.setState(this.pending.size ? "busy" : "idle");
      void this.request("kernel_info_request", {}).catch(() => {});
    } catch (e) {
      this.dropped({ code: (e as { code?: number }).code ?? 1006 });
    }
  }

  private abortAll(): void {
    for (const [id, p] of this.pending) {
      this.pending.delete(id);
      p.resolve({ status: "aborted", executionCount: p.reply?.execution_count ?? null, outputs: p.outputs });
    }
    for (const [id, r] of this.requests) {
      this.requests.delete(id);
      r.reject(new KernelRequestError("The kernel restarted or stopped before it answered."));
    }
  }

  private finish(id: string, p: Pending): void {
    if (!p.reply || !p.idle) return;
    this.pending.delete(id);
    p.resolve({ status: p.reply.status, executionCount: p.reply.execution_count ?? null, outputs: p.outputs });
  }

  private receive(raw: unknown): void {
    const m = parseKernelMessage(raw);
    if (!m) return;
    const parentId = m.parent_header.msg_id;
    const p = parentId ? this.pending.get(parentId) : undefined;

    switch (m.header.msg_type) {
      case "status": {
        const s = (m.content as KernelContents["status"]).execution_state;
        if (s === "restarting" || s === "dead") this.abortAll();
        this.setState(s);   // the kernel's status is global: busy while any request runs, idle when none does
        if (p && s === "idle") { p.idle = true; this.finish(parentId!, p); }
        return;
      }
      case "execute_input":
        p?.handlers.onStart?.((m.content as KernelContents["execute_input"]).execution_count ?? null);
        return;
      case "clear_output":
        if (!p) return;
        if ((m.content as KernelContents["clear_output"]).wait) p.clearOnNext = true;
        else { p.outputs = []; p.handlers.onClear?.(false); }
        return;
      case "execute_reply":
        if (p) { p.reply = m.content as KernelContents["execute_reply"]; this.finish(parentId!, p); }
        return;
      case "input_request": {
        // v1: no stdin box. Answer with an empty string so the cell does not hang, and tell the student why.
        const parent = parentId ? { msg_id: parentId, msg_type: "execute_request" } : undefined;
        this.send(makeMessage("input_reply", { value: "" }, { channel: "stdin", session: this.clientSession, parent }));
        for (const cb of this.noticeCbs) cb("input() is not available in the lab notebook: it got an empty answer.");
        return;
      }
      default: {
        const out = messageToOutput(m);
        if (out && p) {
          if (p.clearOnNext) { p.outputs = []; p.clearOnNext = false; p.handlers.onClear?.(true); }
          p.outputs = appendOutput(p.outputs, out);
          p.handlers.onOutput?.(out);
          return;
        }
        const r = parentId ? this.requests.get(parentId) : undefined;
        if (r && m.header.msg_type === r.type.replace(/_request$/, "_reply")) {
          this.requests.delete(parentId!);
          r.resolve(m);
        }
      }
    }
  }
}
