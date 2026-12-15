/**
 * Mock kernels by id, and the in-memory socket the kernel client uses for `mock://…/kernels/{id}` grants.
 *
 * The browser's mock kernels run Python in Pyodide (`pyodide.ts`); tests choose an executor with
 * `setMockExecutorFactory`. Messages cross the wire as JSON, as they would over a real socket.
 */
import type { KernelGrant } from "../../api/schemas";
import type { KernelWire, WireHandlers } from "../../transport/kernel";
import type { OutgoingMessage } from "../../notebook/messages";
import { type MockExecutor, UnavailableExecutor } from "./executor";
import { MockKernel } from "./kernel";
import { PyodideExecutor } from "./pyodide";
import { getPreset } from "../presets";

/** What a mock kernel sees of its lab machine: its files at start, and where the files it writes go back. */
export interface KernelContext {
  /** Files copied into the kernel's file system when it starts (home folder and read-only datasets). */
  files(): { path: string; data: string; readOnly?: boolean }[];
  home: string;
  /** The notebook's folder, as Jupyter starts a kernel there. */
  cwd: string;
  /** Files a cell wrote or deleted under `home`, copied back to the lab machine after each cell. */
  onChanged(changes: { path: string; data: Uint8Array | null }[]): void;
  /**
   * The lab's memory, for the out-of-memory rule: the limit, and what the rest of the lab uses (the system and the
   * other kernels). A cell that takes the lab to its limit, or raises MemoryError, kills the kernel.
   */
  memory?: { limitMb(): number; otherMb(): number };
  /** The kernel died: the lab sends `kernel_died` on the session's events socket. */
  onDied?(reason: "oom" | "crash"): void;
}

type Factory = (ctx?: KernelContext) => MockExecutor;

const kernels = new Map<string, MockKernel>();
const wires = new Map<string, Set<MockKernelWire>>();

function browserFactory(): Factory {
  return (ctx) => {
    if (typeof window === "undefined" || typeof Worker === "undefined") return new UnavailableExecutor();
    return new PyodideExecutor(ctx);   // starts its Web Worker on the first cell
  };
}

let factory: Factory = browserFactory();

/** Tests: what runs cells in kernels started from now on. */
export function setMockExecutorFactory(f: Factory | null): void {
  factory = f ?? browserFactory();
}

/** A fresh executor, as a new kernel gets: the assessment checker runs saved notebooks in one (nbgrader style). */
export const newMockExecutor = (ctx?: KernelContext): MockExecutor => factory(ctx);

export function startMockKernel(kernelId: string, ctx?: KernelContext): MockKernel {
  const k = new MockKernel(kernelId, factory(ctx), ctx);
  kernels.set(kernelId, k);
  return k;
}

export const mockKernel = (kernelId: string): MockKernel | undefined => kernels.get(kernelId);

export function disposeMockKernel(kernelId: string): void {
  kernels.get(kernelId)?.dispose();
  kernels.delete(kernelId);
  for (const w of wires.get(kernelId) ?? []) w.drop(4404);
  wires.delete(kernelId);
}

export function resetMockKernels(): void {
  for (const id of [...kernels.keys()]) disposeMockKernel(id);
  drop = { done: false, refuse: 0 };
}

/**
 * notebook-connection-drop: the kernel socket drops 1.5 s after the first cell starts, and the next two connects
 * fail, so the reconnect strip shows for a few seconds; the cell keeps running and its output arrives after.
 */
let drop = { done: false, refuse: 0 };
export const DROP_AFTER_MS = 1500;

/** Tests and the dev panel: the socket of a kernel drops (the kernel keeps running). */
export function dropMockKernelSockets(kernelId: string, code = 1006): void {
  for (const w of [...(wires.get(kernelId) ?? [])]) w.drop(code);
}

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

export class MockKernelWire implements KernelWire {
  private handlers?: WireHandlers;
  private detach?: () => void;
  private readonly kernelId: string;

  constructor(grant: KernelGrant, private clientSession: string) {
    this.kernelId = /\/kernels\/([^/?#]+)/.exec(grant.wsUrl)?.[1] ?? "";
  }

  async open(h: WireHandlers): Promise<void> {
    const k = kernels.get(this.kernelId);
    if (!k) throw Object.assign(new Error("No such mock kernel."), { code: 4404 });
    if (drop.refuse > 0) { drop.refuse -= 1; throw Object.assign(new Error("mock: the lab is not answering"), { code: 1006 }); }
    this.handlers = h;
    let set = wires.get(this.kernelId);
    if (!set) { set = new Set(); wires.set(this.kernelId, set); }
    set.add(this);
    this.detach = k.attach(this.clientSession, (m) => {
      const copy = clone(m);
      queueMicrotask(() => { if (this.handlers === h) h.onMessage(copy); });
    });
  }

  send(msg: OutgoingMessage): void {
    const k = kernels.get(this.kernelId);
    if (!k || !this.handlers) return;
    if (msg.header.msg_type === "execute_request" && !drop.done && getPreset() === "notebook-connection-drop") {
      drop.done = true;
      setTimeout(() => { drop.refuse = 2; this.drop(1006); }, DROP_AFTER_MS);
    }
    const copy = clone(msg);
    queueMicrotask(() => k.receive(copy));
  }

  close(): void {
    this.detach?.();
    this.handlers = undefined;
    wires.get(this.kernelId)?.delete(this);
  }

  /** The socket drops: the client hears a close (it reconnects), the kernel keeps the session's messages. */
  drop(code: number): void {
    const h = this.handlers;
    this.close();
    if (h) queueMicrotask(() => h.onClose({ code, reason: "mock socket dropped" }));
  }
}

export function createMockKernelWire(grant: KernelGrant, clientSession: string): KernelWire {
  return new MockKernelWire(grant, clientSession);
}
