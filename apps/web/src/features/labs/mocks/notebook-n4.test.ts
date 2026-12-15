/**
 * AI Notebook step N4 on the mock server (docs/labs/AI_NOTEBOOK_AND_CLOUD_LABS_PLAN.md §5.3, §6): variables, kernel
 * memory and the out-of-memory kill, the notebook presets, "Open in JupyterLab", and pip in the lab's terminal.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { LabsApiError } from "../api/client";
import { labsApi } from "../api/endpoints";
import type { LabKind } from "../api/schemas";
import { type SessionEventMsg } from "../transport/events";
import { KernelClient } from "../transport/kernel";
import { advanceMockClock } from "./clock";
import { machineFor } from "./db";
import { createMockEvents, IDLE_WARNING_AFTER_MS } from "./events";
import { ScriptedExecutor, sleep } from "./kernel/executor";
import { mockKernel, setMockExecutorFactory } from "./kernel/registry";
import { PIP_NOTE } from "./machine/commands-extra";
import { setPreset } from "./presets";

const key = () => crypto.randomUUID();
const codeOf = async (p: Promise<unknown>) => p.then(() => undefined, (e: LabsApiError) => e.code);
const NB = "notebooks/getting-started.ipynb";
const sha256 = async (text: string) =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)))].map((b) => b.toString(16).padStart(2, "0")).join("");

async function running(kind: LabKind = "ai_notebook") {
  const s = await labsApi.startPractice({ kind, stopActive: true }, key());
  advanceMockClock(3000);
  return labsApi.session(s.sessionId);
}

/** A kernel from the mock API with a Jupyter client on it. Cells: `x = <json>` sets x; `mem <n>` uses n MB; `boom` raises MemoryError; `wait` runs until interrupted. */
async function kernel(sessionId: string, backoff = 10) {
  const grant = await labsApi.openKernel(sessionId, { notebookPath: NB });
  const client = new KernelClient({
    grant,
    regrant: () => labsApi.openKernel(sessionId, { kernelId: grant.kernelId }),
    interrupt: () => labsApi.interruptKernel(sessionId, grant.kernelId),
    restart: () => labsApi.restartKernel(sessionId, grant.kernelId),
    backoffMs: () => backoff,
  });
  await client.connect();
  return { client, kernelId: grant.kernelId };
}

function scripted() {
  setMockExecutorFactory(() => new ScriptedExecutor(async (code, emit, signal, vars) => {
    const set = /^(\w+) = (.+)$/.exec(code);
    if (set) { vars.set(set[1], JSON.parse(set[2])); return "ok"; }
    const mem = /^mem (\d+)$/.exec(code);
    if (mem) { vars.set("_memMb", Number(mem[1])); return "ok"; }
    if (code === "boom") { emit({ type: "error", ename: "MemoryError", evalue: "", traceback: ["MemoryError"] }); return "error"; }
    if (code === "wait") { await sleep(60_000, signal); return "ok"; }
    emit({ type: "stream", name: "stdout", text: `ran ${code}\n` });
    return "ok";
  }));
}

function listen(sessionId: string) {
  const got: SessionEventMsg[] = [];
  const ev = createMockEvents(sessionId);
  ev.onEvent((e) => got.push(e));
  ev.start();
  const tick = () => (ev as unknown as { tick(): void }).tick();
  return { got, tick, close: () => ev.close() };
}

afterEach(() => setMockExecutorFactory(null));

describe("Variables panel", () => {
  it("lists what the cells defined, from the kernel", async () => {
    scripted();
    const s = await running();
    const { client, kernelId } = await kernel(s.sessionId);
    expect(await labsApi.variables(s.sessionId, kernelId)).toEqual([]);
    await client.execute('rows = [1, 2]').done;
    await client.execute('name = "spam"').done;
    expect(await labsApi.variables(s.sessionId, kernelId)).toEqual([
      { name: "name", type: "string", preview: '"spam"' },
      { name: "rows", type: "list", preview: "[1,2]" },
    ]);
    await client.restart();
    await vi.waitFor(() => expect(client.status).toBe("idle"));
    expect(await labsApi.variables(s.sessionId, kernelId)).toEqual([]);
    client.close();
  });
});

describe("kernel memory and the out-of-memory kill", () => {
  it("reports the kernel's memory in the lab's resources", async () => {
    scripted();
    const s = await running();
    const { client } = await kernel(s.sessionId);
    await client.execute("mem 700").done;
    expect((await labsApi.session(s.sessionId)).resources).toMatchObject({ kernelMemMb: 700, memMb: 940 + 700, memLimitMb: 4096 });
    client.close();
  });

  it("kills the kernel when a cell takes the lab to its limit: no reply, dead, kernel_died; restart brings it back", async () => {
    scripted();
    const s = await running();
    const ev = listen(s.sessionId);
    const { client, kernelId } = await kernel(s.sessionId);
    const r = await client.execute("mem 3200").done;   // 940 + 3200 > 4096
    expect(r.status).toBe("aborted");
    expect(client.status).toBe("dead");
    ev.tick();
    expect(ev.got.filter((e) => e.t === "kernel_died")).toEqual([{ t: "kernel_died", kernelId, reason: "oom" }]);
    expect((await labsApi.session(s.sessionId)).resources?.kernelMemMb).toBe(0);
    await client.restart();
    await vi.waitFor(() => expect(client.status).toBe("idle"));
    expect((await client.execute("after").done).status).toBe("ok");
    ev.close();
    client.close();
  });

  it("a MemoryError kills the kernel too, without showing Python's error", async () => {
    scripted();
    const s = await running();
    const { client } = await kernel(s.sessionId);
    const r = await client.execute("boom").done;
    expect(r.status).toBe("aborted");
    expect(r.outputs).toEqual([]);
    expect(client.status).toBe("dead");
    client.close();
  });
});

describe("notebook presets", () => {
  it("notebook-oom: a 1.5 GB lab whose starter ends with a cell too big for it", async () => {
    setPreset("notebook-oom");
    expect((await labsApi.practiceEnvs()).find((e) => e.kind === "ai_notebook")?.spec.memMb).toBe(1536);
    const s = await running();
    expect(s.resources?.memLimitMb).toBe(1536);
    const nb = JSON.parse(await labsApi.readFile(s.sessionId, NB));
    expect(nb.cells.at(-1)).toMatchObject({ id: "too-big", source: expect.stringContaining("np.random.rand(40_000, 2_000)") });
  });

  it("notebook-kernel-slow: the starter ends with a training loop of about 80 s", async () => {
    setPreset("notebook-kernel-slow");
    const s = await running();
    const nb = JSON.parse(await labsApi.readFile(s.sessionId, NB));
    expect(nb.cells.at(-1)).toMatchObject({ id: "slow-train", source: expect.stringContaining("time.sleep(10)") });
  });

  it("notebook-file-changed: the first save meets JupyterLab's version (409); after loading it, saves work", async () => {
    setPreset("notebook-file-changed");
    const s = await running();
    const loaded = await labsApi.readFile(s.sessionId, NB);
    expect(await codeOf(labsApi.writeFile(s.sessionId, NB, loaded, await sha256(loaded)))).toBe("CONFLICT");
    const theirs = await labsApi.readFile(s.sessionId, NB);
    expect(JSON.parse(theirs).cells[0]).toMatchObject({ id: "edited-in-jupyterlab", source: "> Note added in JupyterLab." });
    await labsApi.writeFile(s.sessionId, NB, theirs, await sha256(theirs));
  });

  it("notebook-connection-drop: the socket drops while a cell runs; the client reconnects and gets the output", async () => {
    setPreset("notebook-connection-drop");
    setMockExecutorFactory(() => new ScriptedExecutor(async (_code, emit, signal): Promise<"ok" | "error"> => {
      await sleep(2500, signal);
      emit({ type: "stream", name: "stdout", text: "trained\n" });
      return "ok";
    }));
    const s = await running();
    const { client } = await kernel(s.sessionId, 300);
    const states: string[] = [];
    client.onState((st) => states.push(st));
    const r = await client.execute("model.fit(X, y)").done;
    expect(states).toContain("reconnecting");
    expect(r).toMatchObject({ status: "ok", outputs: [{ output_type: "stream", text: "trained\n" }] });
    client.close();
  }, 10_000);

  it("a running cell counts as activity: no idle warning while it runs", async () => {
    setPreset("idle-warning");
    scripted();
    const s = await running();
    const { client, kernelId } = await kernel(s.sessionId);
    const ev = listen(s.sessionId);
    const run = client.execute("wait");
    await vi.waitFor(() => expect(mockKernel(kernelId)?.busy).toBe(true));
    advanceMockClock(IDLE_WARNING_AFTER_MS + 1000);
    ev.tick();
    expect(ev.got.some((e) => e.t === "idle_warning")).toBe(false);
    await client.interrupt();
    await run.done;
    ev.tick();
    expect(ev.got.some((e) => e.t === "idle_warning")).toBe(true);
    ev.close();
    client.close();
  });
});

describe("Open in JupyterLab", () => {
  it("gives a short-lived link in a practice notebook lab, and none in other labs", async () => {
    const s = await running();
    const link = await labsApi.jupyterLabLink(s.sessionId, NB);
    expect(link.expiresIn).toBeLessThanOrEqual(60);
    expect(link.url).toMatch(/^(blob:|https:)/);
    const linux = await running("linux");
    expect(await codeOf(labsApi.jupyterLabLink(linux.sessionId))).toBe("CONFLICT");
  });
});

describe("pip in the notebook lab's terminal", () => {
  it("lists the lab image's packages; install says where packages come from", async () => {
    const s = await running();
    const m = machineFor(s.sessionId)!;
    expect(m.run("pip list").out).toMatch(/scikit-learn\s+1\.6\.0/);
    const install = m.run("pip install torch");
    expect(install.code).toBe(1);
    expect(install.err).toContain(PIP_NOTE);
    expect(m.run("pip install pandas").out).toContain("Requirement already satisfied: pandas");
  });
});
