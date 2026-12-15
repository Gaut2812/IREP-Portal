/**
 * The notebook kernel client against the mock kernel (the kernel side of Jupyter messaging, as ipykernel behaves),
 * and the two real wires against a fake WebSocket. Plan step N2: messages in order, interrupt, restart, reconnect.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { KernelGrant } from "../api/schemas";
import { type ExecEvent, ScriptedExecutor, sleep } from "../mocks/kernel/executor";
import { createMockKernelWire, dropMockKernelSockets, mockKernel, resetMockKernels, setMockExecutorFactory, startMockKernel } from "../mocks/kernel/registry";
import { makeMessage, type OutgoingMessage } from "../notebook/messages";
import { outputText } from "../notebook/nbformat";
import { AgentKernelWire, JupyterKernelWire, KernelClient, type KernelState, type KernelWire, type WireHandlers } from "./kernel";

/**
 * A tiny cell language for tests, one command per line:
 * `out:x` / `err:x` print, `show:x` returns x as the result, `html:x` displays HTML, `sleep:ms` waits (interruptible),
 * `set:name` defines a variable, `fail:msg` raises ValueError.
 */
async function script(code: string, emit: (e: ExecEvent) => void, signal: AbortSignal, vars: Map<string, unknown>): Promise<"ok" | "error"> {
  for (const line of code.split("\n")) {
    const at = line.indexOf(":");
    const cmd = at < 0 ? line : line.slice(0, at);
    const arg = at < 0 ? "" : line.slice(at + 1);
    if (cmd === "out") emit({ type: "stream", name: "stdout", text: `${arg}\n` });
    else if (cmd === "err") emit({ type: "stream", name: "stderr", text: `${arg}\n` });
    else if (cmd === "show") emit({ type: "result", data: { "text/plain": arg } });
    else if (cmd === "html") emit({ type: "display", data: { "text/html": arg, "text/plain": "<HTML>" } });
    else if (cmd === "sleep") await sleep(Number(arg), signal);
    else if (cmd === "set") vars.set(arg, 1);
    else if (cmd === "has") emit({ type: "result", data: { "text/plain": String(vars.has(arg)) } });
    else if (cmd === "fail") {
      emit({ type: "error", ename: "ValueError", evalue: arg, traceback: [`ValueError: ${arg}`] });
      return "error";
    }
  }
  return "ok";
}

let executor: ScriptedExecutor;
let canInterrupt = true;
let n = 0;

const grantFor = (kernelId: string): KernelGrant => ({
  kernelId, adapter: "agent", wsUrl: `mock://lab-sessions/s1/kernels/${kernelId}`, ticket: "t", expiresIn: 60,
});

/** A connected client on a fresh mock kernel; `seen` records every message type the client received, in order. */
async function setup(o: { maxTries?: number } = {}) {
  const kernelId = `k${++n}`;
  startMockKernel(kernelId);
  const seen: string[] = [];
  const regrant = vi.fn(async () => grantFor(kernelId));
  const client = new KernelClient({
    grant: grantFor(kernelId),
    regrant,
    interrupt: async () => mockKernel(kernelId)!.interrupt(),
    restart: async () => mockKernel(kernelId)!.restart(),
    backoffMs: () => 0,
    maxTries: o.maxTries,
    createWire: async (g, session) => {
      const inner = createMockKernelWire(g, session);
      return {
        open: (h: WireHandlers) => inner.open({
          onMessage: (raw) => { seen.push((raw as { header: { msg_type: string } }).header.msg_type); h.onMessage(raw); },
          onClose: h.onClose,
        }),
        send: (m) => inner.send(m),
        close: () => inner.close(),
      };
    },
  });
  const states: KernelState[] = [];
  client.onState((s) => states.push(s));
  await client.connect();
  seen.length = 0;
  states.length = 0;
  return { client, kernelId, seen, states, regrant };
}

beforeEach(() => {
  canInterrupt = true;
  setMockExecutorFactory(() => (executor = new ScriptedExecutor(script, { canInterrupt })));
});
afterEach(() => {
  resetMockKernels();
  setMockExecutorFactory(null);
});

describe("KernelClient on the mock kernel", () => {
  it("connects with kernel_info and learns the language", async () => {
    const { client } = await setup();
    expect(client.status).toBe("idle");
    expect(client.languageInfo).toEqual({ name: "python", version: "3.12" });
  });

  it("receives a cell's messages in the Jupyter order and settles after both the reply and idle", async () => {
    const { client, seen } = await setup();
    const started = vi.fn();
    const { done } = client.execute("out:hello\nerr:careful\nhtml:<b>hi</b>\nshow:42", { onStart: started });
    const r = await done;
    expect(seen).toEqual(["status", "execute_input", "stream", "stream", "display_data", "execute_result", "execute_reply", "status"]);
    expect(started).toHaveBeenCalledWith(1);
    expect(r.status).toBe("ok");
    expect(r.executionCount).toBe(1);
    expect(r.outputs.map((o) => o.output_type)).toEqual(["stream", "stream", "display_data", "execute_result"]);
    expect(outputText(r.outputs[0])).toBe("hello\n");
    expect(client.status).toBe("idle");
  });

  it("joins consecutive prints of the same stream into one output, as Jupyter shows them", async () => {
    const { client } = await setup();
    const r = await client.execute("out:a\nout:b\nerr:c").done;
    expect(r.outputs).toHaveLength(2);
    expect(outputText(r.outputs[0])).toBe("a\nb\n");
  });

  it("runs cells one at a time in the order sent, numbering them", async () => {
    const { client } = await setup();
    const order: string[] = [];
    const a = client.execute("sleep:30\nout:a", { onOutput: () => order.push("a") });
    const b = client.execute("out:b", { onStart: () => order.push("b-start"), onOutput: () => order.push("b") });
    const [ra, rb] = await Promise.all([a.done, b.done]);
    expect(order).toEqual(["a", "b-start", "b"]);
    expect([ra.executionCount, rb.executionCount]).toEqual([1, 2]);
  });

  it("an error aborts the cells queued behind it (stop_on_error), then the kernel carries on", async () => {
    const { client } = await setup();
    const a = client.execute("fail:bad value");
    const b = client.execute("out:never");
    const [ra, rb] = await Promise.all([a.done, b.done]);
    expect(ra.status).toBe("error");
    expect(ra.outputs[0]).toMatchObject({ output_type: "error", ename: "ValueError", evalue: "bad value" });
    expect(rb).toEqual({ status: "aborted", executionCount: null, outputs: [] });
    const rc = await client.execute("show:ok").done;
    expect(rc).toMatchObject({ status: "ok", executionCount: 2 });
  });

  it("interrupt stops the running cell with KeyboardInterrupt and drops the queue; variables stay", async () => {
    const { client } = await setup();
    await client.execute("set:x").done;
    const a = client.execute("out:working\nsleep:10000");
    const b = client.execute("out:never");
    await vi.waitFor(() => expect(client.status).toBe("busy"));
    await vi.waitFor(() => expect(executor.vars.size).toBe(1));
    await new Promise((r) => setTimeout(r, 5));
    await client.interrupt();
    const [ra, rb] = await Promise.all([a.done, b.done]);
    expect(ra.status).toBe("error");
    expect(ra.outputs.map((o) => o.output_type)).toEqual(["stream", "error"]);
    expect(ra.outputs[1]).toMatchObject({ ename: "KeyboardInterrupt" });
    expect(rb.status).toBe("aborted");
    expect((await client.execute("has:x").done).outputs[0]).toMatchObject({ data: { "text/plain": "true" } });
  });

  it("where a cell cannot be stopped (Pyodide without isolation) interrupt restarts the kernel and says so", async () => {
    canInterrupt = false;
    const { client, states } = await setup();
    await client.execute("set:x").done;
    const a = client.execute("sleep:10000");
    await vi.waitFor(() => expect(client.status).toBe("busy"));
    await client.interrupt();
    const ra = await a.done;
    expect(ra.status).toBe("aborted");
    expect(ra.outputs[0]).toMatchObject({ output_type: "error", ename: "KeyboardInterrupt" });
    expect((ra.outputs[0] as { traceback: string[] }).traceback.join("")).toContain("Variables are gone");
    await vi.waitFor(() => expect(client.status).toBe("idle"));
    expect(states).toEqual(expect.arrayContaining(["restarting", "starting", "idle"]));
    expect(executor.restarts).toBe(1);
    const rb = await client.execute("has:x").done;
    expect(rb.executionCount).toBe(1);
    expect(rb.outputs[0]).toMatchObject({ data: { "text/plain": "false" } });
  });

  it("restart clears variables, resets the count and ends running and queued cells as aborted", async () => {
    const { client, states } = await setup();
    await client.execute("set:x").done;
    const a = client.execute("sleep:10000");
    const b = client.execute("out:never");
    await vi.waitFor(() => expect(client.status).toBe("busy"));
    await client.restart();
    const [ra, rb] = await Promise.all([a.done, b.done]);
    expect(ra.status).toBe("aborted");
    expect(rb.status).toBe("aborted");
    await vi.waitFor(() => expect(client.status).toBe("idle"));
    expect(states.slice(states.indexOf("restarting"))).toEqual(["restarting", "starting", "idle"]);
    const rc = await client.execute("has:x").done;
    expect(rc.executionCount).toBe(1);
    expect(rc.outputs[0]).toMatchObject({ data: { "text/plain": "false" } });
  });

  it("a dropped socket reconnects with a fresh grant and the same session; the running cell's outputs still arrive", async () => {
    const { client, kernelId, states, regrant } = await setup();
    let printed!: () => void;
    const before = new Promise<void>((r) => { printed = r; });
    const a = client.execute("out:before\nsleep:60\nout:after\nshow:done", { onOutput: () => printed() });
    await before;
    dropMockKernelSockets(kernelId);
    const ra = await a.done;
    expect(states).toContain("reconnecting");
    expect(regrant).toHaveBeenCalledTimes(1);
    expect(ra.status).toBe("ok");
    expect(ra.outputs.map((o) => o.output_type)).toEqual(["stream", "execute_result"]);
    expect(outputText(ra.outputs[0])).toBe("before\nafter\n");
    await vi.waitFor(() => expect(client.status).toBe("idle"));
  });

  it("cells sent while the socket is down are sent after it reconnects", async () => {
    const { client, kernelId, states } = await setup();
    dropMockKernelSockets(kernelId);
    await vi.waitFor(() => expect(states).toContain("reconnecting"));
    const r = await client.execute("show:later").done;
    expect(r).toMatchObject({ status: "ok", executionCount: 1 });
  });

  it("a close that reconnecting cannot fix (no such kernel) fails at once and aborts the running cell", async () => {
    const { client, kernelId, regrant } = await setup();
    const a = client.execute("sleep:10000");
    await vi.waitFor(() => expect(client.status).toBe("busy"));
    dropMockKernelSockets(kernelId, 4404);
    expect((await a.done).status).toBe("aborted");
    expect(client.status).toBe("failed");
    expect(regrant).not.toHaveBeenCalled();
  });

  it("gives up after maxTries failed reconnects", async () => {
    const { client, kernelId, regrant } = await setup({ maxTries: 2 });
    regrant.mockRejectedValue(Object.assign(new Error("down"), { code: 1006 }));
    dropMockKernelSockets(kernelId);
    await vi.waitFor(() => expect(client.status).toBe("failed"));
    expect(regrant).toHaveBeenCalledTimes(2);
  });

  it("a kernel that dies (out of memory) ends the running cell", async () => {
    const { client, kernelId } = await setup();
    const a = client.execute("sleep:10000");
    await vi.waitFor(() => expect(client.status).toBe("busy"));
    mockKernel(kernelId)!.kill();
    expect((await a.done).status).toBe("aborted");
    expect(client.status).toBe("dead");
  });

  it("completes names and inspects them", async () => {
    const { client } = await setup();
    await client.execute("set:spam_rate\nset:spam_count\nset:ham").done;
    expect(await client.complete("x = spa", 7)).toEqual({ matches: ["spam_count", "spam_rate"], cursorStart: 4, cursorEnd: 7 });
    expect(await client.inspect("spam_rate", 3)).toBeNull();   // ScriptedExecutor has no inspect
  });

  it("close aborts what is pending and stops reconnecting", async () => {
    const { client, kernelId, regrant } = await setup();
    const a = client.execute("sleep:10000");
    client.close();
    expect((await a.done).status).toBe("aborted");
    dropMockKernelSockets(kernelId);
    await new Promise((r) => setTimeout(r, 5));
    expect(regrant).not.toHaveBeenCalled();
    expect(client.status).toBe("closed");
  });
});

// ---------------------------------------------------------------- client against a hand-driven wire

class HandWire implements KernelWire {
  h?: WireHandlers;
  sent: OutgoingMessage[] = [];
  async open(h: WireHandlers) { this.h = h; }
  send(m: OutgoingMessage) { this.sent.push(m); }
  close() {}
  /** A kernel message with the given parent. */
  push(type: string, content: Record<string, unknown>, parent?: OutgoingMessage, channel: "iopub" | "shell" | "stdin" = "iopub") {
    const m = makeMessage(type, content, { channel, session: "kernel", parent: parent?.header });
    this.h!.onMessage(JSON.parse(JSON.stringify(m)));
  }
}

function handClient() {
  const wire = new HandWire();
  const client = new KernelClient({
    grant: grantFor("hand"), regrant: async () => grantFor("hand"), interrupt: async () => {}, restart: async () => {},
    createWire: async () => wire,
  });
  return { wire, client };
}

describe("KernelClient protocol edges", () => {
  it("drops malformed and unknown messages without losing the cell", async () => {
    const { wire, client } = handClient();
    const connected = client.connect();
    await vi.waitFor(() => expect(wire.sent).toHaveLength(1));
    wire.push("kernel_info_reply", { status: "ok", protocol_version: "5.3", language_info: { name: "python" } }, wire.sent[0], "shell");
    await connected;

    const { done } = client.execute("x");
    const req = wire.sent[1];
    wire.h!.onMessage("not json at all");
    wire.h!.onMessage({ header: { msg_type: "stream" } });   // no channel, no content
    wire.push("comm_open", { comm_id: "w" }, req);           // widgets: not supported, ignored
    wire.push("stream", { name: "stdout", text: 42 }, req); // wrong content type
    wire.push("stream", { name: "stdout", text: "fine\n" }, req);
    wire.push("execute_reply", { status: "ok", execution_count: 1 }, req, "shell");
    wire.push("status", { execution_state: "idle" }, req);
    const r = await done;
    expect(r.outputs).toHaveLength(1);
    expect(outputText(r.outputs[0])).toBe("fine\n");
  });

  it("answers input() with an empty string and tells the student why", async () => {
    const { wire, client } = handClient();
    void client.connect();
    await vi.waitFor(() => expect(wire.sent).toHaveLength(1));
    const notices: string[] = [];
    client.onNotice((t) => notices.push(t));
    client.execute("name = input()");
    const req = wire.sent[1];
    wire.push("input_request", { prompt: "Name? ", password: false }, req, "stdin");
    const reply = wire.sent[2];
    expect(reply.channel).toBe("stdin");
    expect(reply.header.msg_type).toBe("input_reply");
    expect(reply.content).toEqual({ value: "" });
    expect(reply.parent_header.msg_id).toBe(req.header.msg_id);
    expect(notices[0]).toMatch(/input\(\) is not available/);
  });

  it("clear_output(wait=True) clears just before the next output", async () => {
    const { wire, client } = handClient();
    void client.connect();
    await vi.waitFor(() => expect(wire.sent).toHaveLength(1));
    const clears: boolean[] = [];
    const { done } = client.execute("progress", { onClear: (w) => clears.push(w) });
    const req = wire.sent[1];
    wire.push("stream", { name: "stdout", text: "10%\n" }, req);
    wire.push("clear_output", { wait: true }, req);
    expect(clears).toEqual([]);
    wire.push("stream", { name: "stdout", text: "100%\n" }, req);
    wire.push("clear_output", { wait: false }, req);
    wire.push("display_data", { data: { "text/plain": "done" }, metadata: {} }, req);
    wire.push("status", { execution_state: "idle" }, req);
    wire.push("execute_reply", { status: "ok", execution_count: 3 }, req, "shell");
    const r = await done;
    expect(clears).toEqual([true, false]);
    expect(r).toMatchObject({ status: "ok", executionCount: 3 });
    expect(r.outputs.map((o) => o.output_type)).toEqual(["display_data"]);
  });
});

// ---------------------------------------------------------------- the real wires

class FakeSocket {
  static last?: FakeSocket;
  static readonly OPEN = 1;
  readyState = 0;
  sent: string[] = [];
  onopen?: () => void;
  onmessage?: (e: { data: unknown }) => void;
  onclose?: (e: { code: number; reason: string }) => void;
  constructor(readonly url: string) { FakeSocket.last = this; }
  send(s: string) { this.sent.push(s); }
  close(code = 1000) { this.readyState = 3; this.onclose?.({ code, reason: "" }); }
  serverOpen() { this.readyState = 1; this.onopen?.(); }
  serverSend(v: unknown) { this.onmessage?.({ data: typeof v === "string" ? v : JSON.stringify(v) }); }
  serverClose(code: number) { this.readyState = 3; this.onclose?.({ code, reason: "" }); }
}

describe("kernel wires", () => {
  beforeEach(() => { vi.stubGlobal("WebSocket", FakeSocket); });
  afterEach(() => { vi.unstubAllGlobals(); });
  const handlers = () => ({ onMessage: vi.fn(), onClose: vi.fn() });

  it("Jupyter Server: session id and token in the URL, ready on open, JSON messages both ways", async () => {
    const wire = new JupyterKernelWire({ kernelId: "k", adapter: "jupyterhub", wsUrl: "wss://hub/user/a/api/kernels/k/channels", token: "t/1", expiresIn: 60 }, "sess");
    const h = handlers();
    const opened = wire.open(h);
    const ws = FakeSocket.last!;
    expect(ws.url).toBe("wss://hub/user/a/api/kernels/k/channels?session_id=sess&token=t%2F1");
    ws.serverOpen();
    await opened;
    const msg = makeMessage("kernel_info_request", {}, { channel: "shell", session: "sess" });
    wire.send(msg);
    expect(JSON.parse(ws.sent[0])).toEqual(msg);
    ws.serverSend({ hello: 1 });
    ws.serverSend("{broken");
    expect(h.onMessage).toHaveBeenCalledTimes(1);
    ws.serverClose(1006);
    expect(h.onClose).toHaveBeenCalledWith({ code: 1006, reason: "" });
  });

  it("lab agent: hello with the ticket first, ready only after the agent says so, control frames kept out", async () => {
    const wire = new AgentKernelWire({ kernelId: "k", adapter: "agent", wsUrl: "wss://agent/kernels/k", ticket: "tk", expiresIn: 60 }, "sess");
    const h = handlers();
    let ready = false;
    const opened = wire.open(h).then(() => { ready = true; });
    const ws = FakeSocket.last!;
    ws.serverOpen();
    expect(JSON.parse(ws.sent[0])).toEqual({ t: "hello", ticket: "tk", session: "sess" });
    await Promise.resolve();
    expect(ready).toBe(false);
    ws.serverSend({ t: "ready" });
    await opened;
    ws.serverSend({ t: "pong" });
    expect(h.onMessage).not.toHaveBeenCalled();
  });

  it("a socket that closes before it is ready rejects with the close code; our own close is silent", async () => {
    const wire = new AgentKernelWire({ kernelId: "k", adapter: "agent", wsUrl: "wss://agent/kernels/k", ticket: "bad", expiresIn: 60 }, "sess");
    const opened = wire.open(handlers());
    FakeSocket.last!.serverOpen();
    FakeSocket.last!.serverClose(4401);
    await expect(opened).rejects.toMatchObject({ code: 4401 });

    const w2 = new JupyterKernelWire({ kernelId: "k", adapter: "jupyterhub", wsUrl: "wss://hub/k", expiresIn: 60 }, "s");
    const h = handlers();
    const o2 = w2.open(h);
    FakeSocket.last!.serverOpen();
    await o2;
    w2.close();
    expect(h.onClose).not.toHaveBeenCalled();
  });
});
