/**
 * The browser executor and its worker source, with a stand-in Pyodide module (no network): the message plumbing
 * between page and worker, restart and interrupt. The Python side is tested in `python-helper.test.ts`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExecEvent } from "./executor";
import { PyodideExecutor } from "./pyodide";
import { pyodideWorkerSource } from "./pyodide.worker";

/** Stands in for `pyodide.mjs`: the worker source's `import(BASE + "pyodide.mjs")` is pointed at it. */
const FAKE_PYODIDE = `({ loadPyodide: async () => {
  const g = new Map();
  // a tiny MEMFS: path -> { dir } or { data, mtime }
  const nodes = new Map([["/", { dir: true }]]);
  let cwd = "/";
  let clock = 1;
  const FS = {
    mkdirTree(p) { const parts = p.split("/").filter(Boolean); let cur = ""; for (const x of parts) { cur += "/" + x; if (!nodes.has(cur)) nodes.set(cur, { dir: true }); } },
    writeFile(p, d) { nodes.set(p, { data: typeof d === "string" ? new TextEncoder().encode(d) : d, mtime: clock++ }); },
    readFile(p) { return nodes.get(p).data.slice(); },
    unlink(p) { nodes.delete(p); },
    chmod(p, mode) { nodes.get(p).mode = mode; },
    chdir(p) { cwd = p; },
    readdir(dir) { const pre = dir === "/" ? "/" : dir + "/"; return [".", "..", ...[...nodes.keys()].filter((k) => k !== dir && k.startsWith(pre) && !k.slice(pre.length).includes("/")).map((k) => k.slice(pre.length))]; },
    stat(p) { const n = nodes.get(p); return { mode: n.dir ? 1 : 0, mtime: n.mtime ?? 0, size: n.data ? n.data.length : 0 }; },
    isDir: (mode) => mode === 1,
  };
  const fns = {
    _irep_run(code, count) {
      if (code === "save") FS.writeFile("/home/priya/model.joblib", new Uint8Array([0x80, 0x04, 0xff]));
      if (code === "rm") FS.unlink("/home/priya/notes.md");
      if (code === "where") return JSON.stringify({ status: "ok", result: { "text/plain": cwd + " " + new TextDecoder().decode(FS.readFile("/datasets/sms-spam/train.csv")) + " " + nodes.get("/datasets/sms-spam/train.csv").mode } });
      g.get("_irep_emit")("stdout", "ran " + code + "\\n");
      if (code === "show") g.get("_irep_emit")("display", JSON.stringify({ "text/plain": "shown" }));
      if (code === "boom") return JSON.stringify({ status: "error", ename: "ValueError", evalue: "x", traceback: ["ValueError: x"] });
      return JSON.stringify({ status: "ok", result: { "text/plain": String(count) } });
    },
    _irep_complete: (code, cursor) => JSON.stringify({ matches: ["spam"], cursor_start: 0, cursor_end: cursor }),
    _irep_inspect: () => JSON.stringify({ found: true, data: { "text/plain": "doc" } }),
    _irep_reset: () => { globalThis.__irepResets = (globalThis.__irepResets ?? 0) + 1; },
  };
  return {
    setInterruptBuffer() {},
    async loadPackagesFromImports() {},
    FS,
    runPython(code) { if (code.startsWith("import os")) return; if (!code.includes("def _irep_run")) throw new Error("helper missing"); },
    globals: { set: (k, v) => g.set(k, v), get: (k) => fns[k] },
  };
} })`;

/** Runs the worker source in this process, with `self` wired to the page side; `hang` cells never answer. */
class FakeWorker {
  static made = 0;
  static terminated = 0;
  onmessage?: (e: { data: unknown }) => void;
  onerror?: (e: { message: string }) => void;
  private inner: { onmessage?: (e: { data: unknown }) => void; postMessage(d: unknown): void } = { postMessage: (d) => queueMicrotask(() => this.onmessage?.({ data: d })) };
  private dead = false;

  constructor() {
    FakeWorker.made += 1;
    const src = pyodideWorkerSource("fake://pyodide/").replace('await import(BASE + "pyodide.mjs")', FAKE_PYODIDE).replace("const json = p.globals.get(\"_irep_run\")", "if (m.code === \"hang\") return; const json = p.globals.get(\"_irep_run\")");
    new Function("self", src)(this.inner);
  }
  postMessage(d: unknown) { if (!this.dead) queueMicrotask(() => this.inner.onmessage?.({ data: d })); }
  terminate() { this.dead = true; FakeWorker.terminated += 1; this.inner.postMessage = () => {}; }
}

beforeEach(() => { vi.stubGlobal("Worker", FakeWorker); FakeWorker.made = 0; FakeWorker.terminated = 0; });
afterEach(() => vi.unstubAllGlobals());

const collect = () => { const events: ExecEvent[] = []; return { events, emit: (e: ExecEvent) => events.push(e) }; };

describe("PyodideExecutor", () => {
  it("the worker source is valid JavaScript with the helper inside", () => {
    expect(() => new Function("self", pyodideWorkerSource())).not.toThrow();
    expect(pyodideWorkerSource()).toContain("https://cdn.jsdelivr.net/pyodide/v0.26.4/full/");
  });

  it("starts the worker on the first cell, streams output and returns the result", async () => {
    const x = new PyodideExecutor();
    expect(FakeWorker.made).toBe(0);
    const { events, emit } = collect();
    expect(await x.run("show", emit)).toBe("ok");
    expect(events).toEqual([
      { type: "stream", name: "stdout", text: "ran show\n" },
      { type: "display", data: { "text/plain": "shown" } },
      { type: "result", data: { "text/plain": "1" } },
    ]);
    expect(await x.run("again", () => {})).toBe("ok");
    expect(FakeWorker.made).toBe(1);
    x.dispose();
  });

  it("a Python error becomes an error event", async () => {
    const x = new PyodideExecutor();
    const { events, emit } = collect();
    expect(await x.run("boom", emit)).toBe("error");
    expect(events.at(-1)).toEqual({ type: "error", ename: "ValueError", evalue: "x", traceback: ["ValueError: x"] });
    x.dispose();
  });

  it("completes and inspects once Python is running", async () => {
    const x = new PyodideExecutor();
    expect((await x.complete("sp", 2)).matches).toEqual([]);   // no worker yet: nothing to complete from
    await x.run("a = 1", () => {});
    expect(await x.complete("sp", 2)).toEqual({ matches: ["spam"], cursor_start: 0, cursor_end: 2 });
    expect(await x.inspect("spam", 1)).toEqual({ found: true, data: { "text/plain": "doc" } });
    x.dispose();
  });

  it("without cross-origin isolation a running cell needs a restart, which ends the worker", async () => {
    const x = new PyodideExecutor();
    await x.run("warm up", () => {});
    const { events, emit } = collect();
    const running = x.run("hang", emit);
    await new Promise((r) => setTimeout(r, 5));
    expect(x.interrupt()).toBe("restart-needed");
    await x.restart();
    expect(await running).toBe("error");
    expect(events.at(-1)).toMatchObject({ type: "error", ename: "KeyboardInterrupt" });
    expect(FakeWorker.terminated).toBe(1);
    expect(await x.run("fresh", () => {})).toBe("ok");
    expect(FakeWorker.made).toBe(2);
    x.dispose();
  });

  it("an idle restart keeps the worker and clears the variables", async () => {
    const x = new PyodideExecutor();
    await x.run("a = 1", () => {});
    const before = (globalThis as { __irepResets?: number }).__irepResets ?? 0;
    await x.restart();
    expect((globalThis as { __irepResets?: number }).__irepResets).toBe(before + 1);
    expect(FakeWorker.terminated).toBe(0);
    const { events, emit } = collect();
    await x.run("b", emit);
    expect(events.at(-1)).toEqual({ type: "result", data: { "text/plain": "1" } });   // the count starts again
    x.dispose();
  });

  it("copies the lab's files in, starts in the notebook's folder, and sends what cells write or delete back", async () => {
    const onChanged = vi.fn();
    const x = new PyodideExecutor({
      files: () => [
        { path: "/home/priya/notes.md", data: "# notes" },
        { path: "/home/priya/notebooks/getting-started.ipynb", data: "{}" },
        { path: "/datasets/sms-spam/train.csv", data: "label,text", readOnly: true },
      ],
      home: "/home/priya", cwd: "/home/priya/notebooks", onChanged,
    });
    const { events, emit } = collect();
    await x.run("where", emit);
    expect(events.at(-1)).toEqual({ type: "result", data: { "text/plain": `/home/priya/notebooks label,text ${0o444}` } });
    expect(onChanged).not.toHaveBeenCalled();   // reading changes nothing
    await x.run("save", () => {});
    expect(onChanged).toHaveBeenLastCalledWith([{ path: "/home/priya/model.joblib", data: new Uint8Array([0x80, 0x04, 0xff]) }]);
    await x.run("rm", () => {});
    expect(onChanged).toHaveBeenLastCalledWith([{ path: "/home/priya/notes.md", data: null }]);
    x.dispose();
  });

  it("an interrupt with no cell running does nothing", () => {
    expect(new PyodideExecutor().interrupt()).toBe("interrupted");
  });
});
