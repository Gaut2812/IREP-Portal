/**
 * The mock notebook kernel: the kernel side of the Jupyter messaging protocol, as ipykernel behaves, over an
 * in-memory wire. Requests run one at a time in arrival order; each is wrapped in iopub `busy` and `idle` with the
 * request as parent. An error in a cell aborts the cells queued behind it (`stop_on_error`), as in Jupyter.
 *
 * While no client is attached (a dropped socket), messages for the client's session are kept and delivered when
 * it attaches again with the same session id, as Jupyter Server does.
 *
 * Out of memory: when a cell raises MemoryError, or leaves the lab at its memory limit, the kernel is killed as the
 * lab's cgroup would kill it: no reply, status `dead`, and the lab's `kernel_died` event. Restart brings it back.
 */
import type { NotebookVariable } from "../../api/schemas";
import { keyboardInterrupt, type ExecEvent, type MockExecutor } from "./executor";
import type { KernelContext } from "./registry";

type Msg = {
  channel: "shell" | "iopub" | "stdin" | "control";
  header: { msg_id: string; msg_type: string; session: string; username?: string; date?: string; version?: string };
  parent_header: Record<string, unknown>;
  metadata?: Record<string, unknown>;
  content: Record<string, unknown>;
};

let seq = 0;
const id = () => `mock-kernel-msg-${++seq}`;

export class MockKernel {
  readonly session = id();
  private queue: Msg[] = [];
  private working = false;
  private count = 0;
  private client?: { session: string; deliver(m: Msg): void };
  private buffered: Msg[] = [];
  private bufferedFor?: string;
  private current?: Msg;
  private generation = 0;   // bumps on restart: work from before it is dropped
  dead = false;

  constructor(readonly kernelId: string, private executor: MockExecutor, private ctx?: Pick<KernelContext, "memory" | "onDied">) {}

  /** The kernel's memory in MB (0 while dead or before Python starts). */
  memoryMb(): number { return this.dead ? 0 : this.executor.memoryMb?.() ?? 0; }

  /** True while a request runs (the lab counts a running cell as activity). */
  get busy(): boolean { return !!this.current; }

  /** The Variables panel. Empty while a cell runs: the panel asks again when it ends. */
  async variables(): Promise<NotebookVariable[]> {
    if (this.dead || this.current || !this.executor.variables) return [];
    return this.executor.variables();
  }

  /** A client socket attaches. Messages kept for its session while it was away are delivered first. */
  attach(session: string, deliver: (m: Msg) => void): () => void {
    const client = { session, deliver };
    this.client = client;
    if (this.bufferedFor === session) {
      const kept = this.buffered;
      this.buffered = [];
      for (const m of kept) deliver(m);
    }
    this.buffered = [];
    this.bufferedFor = undefined;
    return () => {
      if (this.client !== client) return;
      this.client = undefined;
      this.bufferedFor = session;
    };
  }

  receive(m: Msg): void {
    if (this.dead) return;
    if (m.channel === "stdin") return;   // input replies: the mock executors never ask for input
    this.queue.push(m);
    void this.work();
  }

  /** REST interrupt: stops the running cell; the queued ones are aborted with it. */
  interrupt(): void {
    if (!this.current) return;
    if (this.executor.interrupt() === "restart-needed") {
      // This executor cannot stop a cell: end it as Jupyter would end an interrupted one, then restart.
      this.publish(this.current, "error", errorContent(keyboardInterrupt(), "The practice kernel was restarted to stop this cell. Variables are gone."));
      void this.restart();
    }
  }

  /** REST restart: queued work is dropped; the client sees `restarting`, `starting`, then `idle`. */
  async restart(): Promise<void> {
    this.dead = false;
    this.generation += 1;
    this.queue = [];
    this.current = undefined;
    this.working = false;
    this.count = 0;
    this.status("restarting");
    await this.executor.restart();
    this.status("starting");
    this.status("idle");
  }

  /** The lab killed the kernel (out of memory). Running and queued cells get no reply; the client sees `dead`. */
  kill(reason: "oom" | "crash" = "oom"): void {
    this.generation += 1;
    this.queue = [];
    this.current = undefined;
    this.dead = true;
    this.status("dead");
    this.executor.dispose();
    this.ctx?.onDied?.(reason);
  }

  dispose(): void {
    this.generation += 1;
    this.queue = [];
    this.executor.dispose();
  }

  private send(m: Msg): void {
    if (this.client) this.client.deliver(m);
    else if (this.bufferedFor) this.buffered.push(m);
  }

  private message(channel: Msg["channel"], type: string, content: Record<string, unknown>, parent?: Msg): Msg {
    return {
      channel,
      header: { msg_id: id(), msg_type: type, session: this.session, username: "kernel", date: new Date().toISOString(), version: "5.3" },
      parent_header: parent ? { ...parent.header } : {},
      metadata: {},
      content,
    };
  }

  private publish(parent: Msg, type: string, content: Record<string, unknown>): void {
    this.send(this.message("iopub", type, content, parent));
  }

  private status(state: string, parent?: Msg): void {
    this.send(this.message("iopub", "status", { execution_state: state }, parent));
  }

  private async work(): Promise<void> {
    if (this.working) return;
    this.working = true;
    const gen = this.generation;
    while (this.queue.length && gen === this.generation) {
      const req = this.queue.shift()!;
      this.current = req;
      this.status("busy", req);
      const failed = await this.handle(req);
      if (gen !== this.generation) return;   // restarted while it ran: the restart already told the client
      this.status("idle", req);
      this.current = undefined;
      if (failed) this.abortQueuedExecutes();
    }
    if (gen === this.generation) this.working = false;
  }

  /** Handles one request; true when it was an execute that failed with stop_on_error. */
  private async handle(req: Msg): Promise<boolean> {
    const c = req.content;
    switch (req.header.msg_type) {
      case "kernel_info_request":
        this.send(this.message("shell", "kernel_info_reply", {
          status: "ok", protocol_version: "5.3", implementation: "irep-mock-kernel", implementation_version: "1",
          language_info: { name: "python", version: "3.12", mimetype: "text/x-python", file_extension: ".py" }, banner: "IREP lab (mock)",
        }, req));
        return false;
      case "execute_request": {
        const code = String(c.code ?? "");
        const silent = c.silent === true;
        if (!silent && c.store_history !== false) this.count += 1;
        const count = this.count;
        if (!silent) this.publish(req, "execute_input", { code, execution_count: count });
        const gen = this.generation;
        let memoryError = false;
        const status = await this.executor.run(code, (e) => {
          if (e.type === "error" && e.ename === "MemoryError" && this.ctx?.memory) { memoryError = true; return; }   // the lab kills it instead
          if (gen === this.generation && !silent) this.emit(req, e, count);
        });
        if (gen !== this.generation) return false;
        const mem = this.ctx?.memory;
        if (memoryError || (mem && mem.otherMb() + this.memoryMb() >= mem.limitMb())) { this.kill("oom"); return false; }
        this.send(this.message("shell", "execute_reply", { status, execution_count: count, ...(status === "ok" ? { user_expressions: {}, payload: [] } : {}) }, req));
        return status === "error" && c.stop_on_error !== false;
      }
      case "complete_request": {
        const r = this.executor.complete ? await this.executor.complete(String(c.code ?? ""), Number(c.cursor_pos ?? 0)) : { matches: [], cursor_start: 0, cursor_end: 0 };
        this.send(this.message("shell", "complete_reply", { status: "ok", ...r, metadata: {} }, req));
        return false;
      }
      case "inspect_request": {
        const r = this.executor.inspect ? await this.executor.inspect(String(c.code ?? ""), Number(c.cursor_pos ?? 0)) : { found: false, data: {} };
        this.send(this.message("shell", "inspect_reply", { status: "ok", ...r, metadata: {} }, req));
        return false;
      }
      default:
        return false;   // unknown requests are ignored, as ipykernel logs and drops them
    }
  }

  private emit(req: Msg, e: ExecEvent, count: number): void {
    switch (e.type) {
      case "stream": this.publish(req, "stream", { name: e.name, text: e.text }); break;
      case "display": this.publish(req, "display_data", { data: e.data, metadata: e.metadata ?? {}, transient: {} }); break;
      case "result": this.publish(req, "execute_result", { data: e.data, metadata: e.metadata ?? {}, execution_count: count }); break;
      case "error": this.publish(req, "error", errorContent(e)); break;
    }
  }

  private abortQueuedExecutes(): void {
    const rest: Msg[] = [];
    for (const m of this.queue) {
      if (m.header.msg_type !== "execute_request") { rest.push(m); continue; }
      this.status("busy", m);
      this.send(this.message("shell", "execute_reply", { status: "aborted", execution_count: null }, m));
      this.status("idle", m);
    }
    this.queue = rest;
  }
}

function errorContent(e: ExecEvent, evalue?: string): Record<string, unknown> {
  if (e.type !== "error") return {};
  return { ename: e.ename, evalue: evalue ?? e.evalue, traceback: evalue ? [`${e.traceback[0]}${evalue}`] : e.traceback };
}
