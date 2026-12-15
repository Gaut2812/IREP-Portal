/**
 * The mock kernel's Python: Pyodide in a Web Worker, so a long cell never freezes the page. Pyodide and the
 * packages a cell imports (pandas, scikit-learn, matplotlib…) load from jsDelivr at a pinned version, in mock
 * builds only (`@irep/labs-mock-layer`).
 *
 * The worker is plain JavaScript started from a Blob URL (`pyodideWorkerUrl`): Turbopack copies a
 * `new URL("./x.ts", import.meta.url)` worker as a raw file instead of compiling it, so nothing here is bundled.
 *
 * Messages in: init {interruptBuffer?, fs?: {files, home, cwd}}, run {id, code, count}, complete/inspect
 * {id, code, cursor}, variables {id}, reset {id}.
 * Messages out: ready {memMb}; event {id, event} while a cell runs, then done {id, json, changed?, memMb?};
 * failed {id?, message}. `memMb` is the size of Python's WebAssembly memory: what the kernel uses (it never
 * shrinks, as a real process's memory often does not either).
 *
 * Files: `init` copies the lab machine's home folder and datasets in and starts in the notebook's folder, as Jupyter
 * does. After each cell, files added, changed or deleted under the home folder go back in `changed` (data null when
 * deleted), so `model.joblib` shows in the file panel.
 */
import { KERNEL_HELPER } from "./python-helper";

export const PYODIDE_BASE = "https://cdn.jsdelivr.net/pyodide/v0.26.4/full/";

/**
 * Installed in the lab image ("Python 3.12 · scikit-learn 1.6"), so the mock loads them when the kernel starts:
 * `df.plot()` needs matplotlib without importing it, and Pyodide only loads what a cell imports by name.
 */
export const PRELOADED_PACKAGES = ["numpy", "pandas", "matplotlib", "scikit-learn"];

export function pyodideWorkerSource(base = PYODIDE_BASE): string {
  return String.raw`
const BASE = ${JSON.stringify(base)};
const HELPER = ${JSON.stringify(KERNEL_HELPER)};
const PRELOAD = ${JSON.stringify(PRELOADED_PACKAGES)};
let py = null;
let current = 0;
let home = null;
let seen = new Map();

function scan(p, dir, out) {
  let names = [];
  try { names = p.FS.readdir(dir); } catch (_) { return out; }
  for (const name of names) {
    if (name === "." || name === "..") continue;
    const path = dir + "/" + name;
    const st = p.FS.stat(path);
    if (p.FS.isDir(st.mode)) scan(p, path, out);
    else out.set(path, +st.mtime + ":" + st.size);
  }
  return out;
}

function mount(p, fs) {
  for (const f of fs.files) {
    p.FS.mkdirTree(f.path.slice(0, f.path.lastIndexOf("/")) || "/");
    p.FS.writeFile(f.path, f.data);
    if (f.readOnly) p.FS.chmod(f.path, 0o444);
  }
  p.FS.mkdirTree(fs.cwd);
  p.FS.chdir(fs.cwd);
  p.runPython("import os; os.environ['HOME'] = " + JSON.stringify(fs.home));
  home = fs.home;
  seen = scan(p, home, new Map());
}

function changes(p) {
  if (!home) return [];
  const now = scan(p, home, new Map());
  const out = [];
  for (const [path, sig] of now) if (seen.get(path) !== sig) out.push({ path, data: p.FS.readFile(path) });
  for (const path of seen.keys()) if (!now.has(path)) out.push({ path, data: null });
  seen = now;
  return out;
}

function heapMb(p) {
  try {
    const heap = p._module && (p._module.HEAP8 || p._module.HEAPU8);
    return heap ? Math.round(heap.length / 1048576) : 0;
  } catch (_) { return 0; }
}

function load(interruptBuffer, fs) {
  if (!py) py = (async () => {
    const mod = await import(BASE + "pyodide.mjs");
    const p = await mod.loadPyodide({ indexURL: BASE });
    if (interruptBuffer) p.setInterruptBuffer(interruptBuffer);
    p.globals.set("_irep_emit", (kind, text) => {
      const event = kind === "display" ? { type: "display", data: JSON.parse(text) } : { type: "stream", name: kind, text };
      self.postMessage({ type: "event", id: current, event });
    });
    if (p.loadPackage) await p.loadPackage(PRELOAD);
    p.runPython(HELPER);
    if (fs) mount(p, fs);
    return p;
  })();
  return py;
}

self.onmessage = async (e) => {
  const m = e.data;
  try {
    if (m.type === "init") { const p = await load(m.interruptBuffer, m.fs); self.postMessage({ type: "ready", memMb: heapMb(p) }); return; }
    const p = await load();
    if (m.type === "run") {
      current = m.id;
      // pandas, sklearn, matplotlib… load on first import; an unknown import fails in the cell with Python's own error
      try { await p.loadPackagesFromImports(m.code); } catch (_) {}
      const json = p.globals.get("_irep_run")(m.code, m.count);
      const changed = changes(p);
      self.postMessage({ type: "done", id: m.id, json, changed, memMb: heapMb(p) }, changed.filter((c) => c.data).map((c) => c.data.buffer));
    } else if (m.type === "complete" || m.type === "inspect") {
      const json = p.globals.get(m.type === "complete" ? "_irep_complete" : "_irep_inspect")(m.code, m.cursor);
      self.postMessage({ type: "done", id: m.id, json });
    } else if (m.type === "variables") {
      self.postMessage({ type: "done", id: m.id, json: p.globals.get("_irep_variables")() });
    } else if (m.type === "reset") {
      p.globals.get("_irep_reset")();
      self.postMessage({ type: "done", id: m.id, json: "{}" });
    }
  } catch (err) {
    self.postMessage({ type: "failed", id: m.type === "init" ? undefined : m.id, message: err && err.message ? err.message : String(err) });
  }
};
`;
}

let url: string | undefined;

/** One Blob URL for the page's life; every mock kernel's worker starts from it. */
export function pyodideWorkerUrl(): string {
  url ??= URL.createObjectURL(new Blob([pyodideWorkerSource()], { type: "text/javascript" }));
  return url;
}
