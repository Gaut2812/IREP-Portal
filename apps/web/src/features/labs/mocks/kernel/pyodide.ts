/**
 * The browser's mock kernel executor: Python (Pyodide) in a Web Worker, started on the first cell.
 *
 * Interrupt: when the page is cross-origin isolated, a SharedArrayBuffer interrupt buffer raises KeyboardInterrupt
 * in the running cell, as in Jupyter. Without isolation a worker cannot be stopped mid-cell, so the kernel restarts
 * instead ("restart-needed"): the worker is ended and a fresh one starts on the next cell.
 */
import type { NotebookVariable } from "../../api/schemas";
import { type ExecEvent, keyboardInterrupt, type MockExecutor } from "./executor";
import { pyodideWorkerUrl } from "./pyodide.worker";
import type { KernelContext } from "./registry";

type Pending = { resolve(json: string): void; reject(e: Error): void; emit?: (e: ExecEvent) => void };
type FromWorker =
  | { type: "ready"; memMb?: number }
  | { type: "event"; id: number; event: ExecEvent }
  | { type: "done"; id: number; json: string; changed?: { path: string; data: Uint8Array | null }[]; memMb?: number }
  | { type: "failed"; id?: number; message: string };

type RunResult =
  | { status: "ok"; result?: Record<string, unknown> }
  | { status: "error"; ename: string; evalue: string; traceback: string[] };

/** A cell whose worker was ended to stop it. */
const STOPPED = new Error("The Python worker was stopped.");

export class PyodideExecutor implements MockExecutor {
  private worker?: Worker;
  private interruptBuffer?: Int32Array;
  private pending = new Map<number, Pending>();
  private nextId = 0;
  private running?: number;
  private count = 0;
  private memMb = 0;

  constructor(private ctx?: KernelContext) {}

  private start(): Worker {
    if (this.worker) return this.worker;
    const w = new Worker(pyodideWorkerUrl(), { type: "module", name: "irep-mock-kernel" });
    w.onmessage = (e: MessageEvent<FromWorker>) => this.receive(e.data);
    w.onerror = (e) => this.failAll(new Error(e.message || "The Python worker stopped."));
    if (typeof SharedArrayBuffer !== "undefined" && globalThis.crossOriginIsolated) {
      this.interruptBuffer = new Int32Array(new SharedArrayBuffer(4));
    } else {
      this.interruptBuffer = undefined;
    }
    // A fresh worker gets the lab machine's files as they are now (files written by earlier cells came back to it).
    const fs = this.ctx ? { files: this.ctx.files(), home: this.ctx.home, cwd: this.ctx.cwd } : undefined;
    w.postMessage({ type: "init", interruptBuffer: this.interruptBuffer, fs });
    this.worker = w;
    return w;
  }

  private receive(m: FromWorker): void {
    if (m.type === "ready") { this.memMb = m.memMb ?? this.memMb; return; }
    if (m.type === "event") { this.pending.get(m.id)?.emit?.(m.event); return; }
    if (m.type === "failed" && m.id === undefined) { this.failAll(new Error(m.message)); return; }
    const p = this.pending.get(m.id!);
    if (!p) return;
    this.pending.delete(m.id!);
    if (m.type === "done") {
      if (m.memMb !== undefined) this.memMb = m.memMb;
      if (m.changed?.length) this.ctx?.onChanged(m.changed);
      p.resolve(m.json);
    }
    else p.reject(new Error(m.message));
  }

  private call(msg: Record<string, unknown>, emit?: (e: ExecEvent) => void): { id: number; reply: Promise<string> } {
    const w = this.start();
    const id = ++this.nextId;
    const reply = new Promise<string>((resolve, reject) => this.pending.set(id, { resolve, reject, emit }));
    w.postMessage({ ...msg, id });
    return { id, reply };
  }

  private failAll(e: Error): void {
    for (const p of this.pending.values()) p.reject(e);
    this.pending.clear();
  }

  async run(code: string, emit: (e: ExecEvent) => void): Promise<"ok" | "error"> {
    if (this.interruptBuffer) Atomics.store(this.interruptBuffer, 0, 0);
    this.count += 1;
    const { id, reply } = this.call({ type: "run", code, count: this.count }, emit);
    this.running = id;
    try {
      const r = JSON.parse(await reply) as RunResult;
      if (r.status === "ok") {
        if (r.result) emit({ type: "result", data: r.result });
        return "ok";
      }
      emit({ type: "error", ename: r.ename, evalue: r.evalue, traceback: r.traceback });
      return "error";
    } catch (e) {
      if (e === STOPPED) { emit(keyboardInterrupt()); return "error"; }
      const text = e instanceof Error ? e.message : String(e);
      emit({ type: "error", ename: "RuntimeError", evalue: `Python could not start: ${text}`, traceback: [`RuntimeError: Python could not start: ${text}`] });
      return "error";
    } finally {
      if (this.running === id) this.running = undefined;
    }
  }

  interrupt(): "interrupted" | "restart-needed" {
    if (this.running === undefined) return "interrupted";
    if (!this.interruptBuffer) return "restart-needed";
    Atomics.store(this.interruptBuffer, 0, 2);   // SIGINT: Python raises KeyboardInterrupt at the next bytecode
    return "interrupted";
  }

  async restart(): Promise<void> {
    this.count = 0;
    if (!this.worker) return;
    if (this.running !== undefined) { this.stopWorker(); return; }   // stuck in a cell: a fresh worker is the only way
    try {
      await this.call({ type: "reset" }).reply;
    } catch {
      this.stopWorker();
    }
  }

  async complete(code: string, cursor: number) {
    if (!this.worker) return { matches: [], cursor_start: cursor, cursor_end: cursor };
    return JSON.parse(await this.call({ type: "complete", code, cursor }).reply) as { matches: string[]; cursor_start: number; cursor_end: number };
  }

  async inspect(code: string, cursor: number) {
    if (!this.worker) return { found: false, data: {} };
    return JSON.parse(await this.call({ type: "inspect", code, cursor }).reply) as { found: boolean; data: Record<string, unknown> };
  }

  async variables(): Promise<NotebookVariable[]> {
    if (!this.worker || this.running !== undefined) return [];   // nothing defined yet, or a cell is running
    return JSON.parse(await this.call({ type: "variables" }).reply) as NotebookVariable[];
  }

  /** The kernel's memory: Python's WebAssembly memory after the last cell (0 before Python starts). */
  memoryMb(): number { return this.worker ? this.memMb : 0; }

  private stopWorker(): void {
    this.worker?.terminate();
    this.worker = undefined;
    this.memMb = 0;
    this.running = undefined;
    this.failAll(STOPPED);
  }

  dispose(): void { this.stopWorker(); }
}
