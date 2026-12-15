import type { NotebookVariable } from "../../api/schemas";

/**
 * What runs a cell in the mock kernel. The browser uses Pyodide in a Web Worker (`pyodide.ts`): real Python with
 * pandas, scikit-learn and matplotlib. Unit tests use `ScriptedExecutor`, where each test says what a cell does.
 */

export type ExecEvent =
  | { type: "stream"; name: "stdout" | "stderr"; text: string }
  | { type: "display"; data: Record<string, unknown>; metadata?: Record<string, unknown> }
  | { type: "result"; data: Record<string, unknown>; metadata?: Record<string, unknown> }
  | { type: "error"; ename: string; evalue: string; traceback: string[] };

export interface MockExecutor {
  /** Runs one cell. Emits outputs while it runs; resolves "error" after emitting an `error` event. */
  run(code: string, emit: (e: ExecEvent) => void): Promise<"ok" | "error">;
  /**
   * Stops the running cell. "interrupted": the run ends with a KeyboardInterrupt error. "restart-needed": this
   * executor cannot stop a cell, so the kernel restarts to stop it (Pyodide without cross-origin isolation).
   */
  interrupt(): "interrupted" | "restart-needed";
  /** Fresh variables. Also stops a running cell. */
  restart(): Promise<void>;
  complete?(code: string, cursor: number): Promise<{ matches: string[]; cursor_start: number; cursor_end: number }>;
  inspect?(code: string, cursor: number): Promise<{ found: boolean; data: Record<string, unknown> }>;
  /** The Variables panel (a fixed inspector; nothing from the client runs). */
  variables?(): Promise<NotebookVariable[]>;
  /** Memory the kernel uses now, in MB (the RAM bar and the out-of-memory rule). */
  memoryMb?(): number;
  dispose(): void;
}

export const keyboardInterrupt = (): ExecEvent => ({
  type: "error", ename: "KeyboardInterrupt", evalue: "", traceback: ["\u001b[0;31mKeyboardInterrupt\u001b[0m: "],
});

/** A cell's behaviour in a test: emit outputs, and return "error" (after emitting one) or "ok". */
export type Script = (code: string, emit: (e: ExecEvent) => void, signal: AbortSignal, vars: Map<string, unknown>) => Promise<"ok" | "error"> | "ok" | "error";

/**
 * Test executor: `script` decides what each cell does. Interrupts abort the signal; restarts clear `vars`.
 * Variables are the entries of `vars` (names starting with "_" are hidden); `vars.get("_memMb")` is the memory.
 */
export class ScriptedExecutor implements MockExecutor {
  readonly vars = new Map<string, unknown>();
  private abort?: AbortController;
  restarts = 0;

  constructor(private script: Script, private o: { canInterrupt?: boolean } = {}) {}

  async run(code: string, emit: (e: ExecEvent) => void): Promise<"ok" | "error"> {
    const abort = new AbortController();
    this.abort = abort;
    try {
      const status = await this.script(code, emit, abort.signal, this.vars);
      if (abort.signal.aborted) { emit(keyboardInterrupt()); return "error"; }
      return status;
    } catch (e) {
      if (abort.signal.aborted) { emit(keyboardInterrupt()); return "error"; }
      emit({ type: "error", ename: "Exception", evalue: String(e), traceback: [String(e)] });
      return "error";
    } finally {
      if (this.abort === abort) this.abort = undefined;
    }
  }

  interrupt(): "interrupted" | "restart-needed" {
    if (this.o.canInterrupt === false) return "restart-needed";
    this.abort?.abort();
    return "interrupted";
  }

  async restart(): Promise<void> {
    this.restarts += 1;
    this.abort?.abort();
    this.vars.clear();
  }

  async complete(code: string, cursor: number) {
    const token = /[A-Za-z_]\w*$/.exec(code.slice(0, cursor))?.[0] ?? "";
    const matches = token ? [...this.vars.keys()].filter((k) => k.startsWith(token)).sort() : [];
    return { matches, cursor_start: cursor - token.length, cursor_end: cursor };
  }

  async variables(): Promise<NotebookVariable[]> {
    return [...this.vars].filter(([k]) => !k.startsWith("_")).sort(([a], [b]) => a.localeCompare(b))
      .map(([name, v]) => ({ name, type: Array.isArray(v) ? "list" : typeof v === "object" && v ? v.constructor.name : typeof v, preview: JSON.stringify(v) ?? String(v) }));
  }

  memoryMb(): number { return Number(this.vars.get("_memMb") ?? 0); }

  dispose(): void { this.abort?.abort(); }
}

/** Waits `ms`, or rejects when the signal aborts (an interrupted long-running cell). */
export function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(new Error("aborted")); return; }
    const t = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => { clearTimeout(t); reject(new Error("aborted")); }, { once: true });
  });
}

/** Where no Python can run (a test that did not choose an executor): every cell says so. */
export class UnavailableExecutor implements MockExecutor {
  async run(_code: string, emit: (e: ExecEvent) => void): Promise<"error"> {
    emit({ type: "error", ename: "RuntimeError", evalue: "Python is not available in this mock kernel.", traceback: ["RuntimeError: Python is not available in this mock kernel."] });
    return "error";
  }
  interrupt(): "interrupted" { return "interrupted"; }
  async restart(): Promise<void> {}
  dispose(): void {}
}
