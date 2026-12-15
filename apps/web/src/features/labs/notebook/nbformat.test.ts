/**
 * Notebooks survive a read and write unchanged (AI Notebook and Cloud plan, step N2): a real Colab notebook, a real
 * Kaggle Learn notebook and the shape of a notebook Kaggle has run (fixtures/NOTICE.md).
 *
 * The reference is nbformat's own writer, run in Python: rejoin the multi-line fields as nbformat reads them, split
 * them again as it writes them, then `json.dumps(sort_keys=True, indent=1, ensure_ascii=False) + "\n"`. Our output
 * must match it byte for byte, so key order, escaping (ANSI colours in tracebacks), non-ASCII text and numbers all
 * come out as Jupyter writes them. The Python check is skipped only where no Python is installed.
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  appendOutput, emptyNotebook, fixCarriageReturns, newCell, notebookToJson, NotebookFormatError, parseNotebook,
  serializeNotebook, splitLines, type NbOutput,
} from "./nbformat";

const FIXTURES = ["colab-how-to-use-slideshow-mode.ipynb", "kaggle-learn-pandas-tut-1.ipynb", "kaggle-run-shape.ipynb"];
const fixturePath = (name: string) => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));
const fixture = (name: string) => readFileSync(fixturePath(name), "utf8");

/** nbformat 5's read (rejoin) and write (split_lines, JSONWriter), in plain Python: no packages needed. */
const NBFORMAT_REFERENCE = String.raw`
import json, sys

def is_json_mime(m):
    return m == "application/json" or (m.startswith("application/") and m.endswith("+json"))

def rejoin_bundle(d):
    for k, v in list(d.items()):
        if not is_json_mime(k) and isinstance(v, list) and all(isinstance(x, str) for x in v):
            d[k] = "".join(v)

def split_bundle(d):
    for k, v in list(d.items()):
        if isinstance(v, str) and (k.startswith("text/") or k in ("application/javascript", "image/svg+xml")):
            d[k] = v.splitlines(True)

nb = json.load(open(sys.argv[1], encoding="utf-8"))
for c in nb["cells"]:
    if isinstance(c.get("source"), list):
        c["source"] = "".join(c["source"])
    for a in c.get("attachments", {}).values():
        rejoin_bundle(a)
    for o in c.get("outputs", []):
        if o.get("output_type") in ("execute_result", "display_data"):
            rejoin_bundle(o.get("data", {}))
        elif o.get("output_type") == "stream" and isinstance(o.get("text"), list):
            o["text"] = "".join(o["text"])
for c in nb["cells"]:
    if isinstance(c.get("source"), str):
        c["source"] = c["source"].splitlines(True)
    for a in c.get("attachments", {}).values():
        split_bundle(a)
    if c["cell_type"] == "code":
        for o in c["outputs"]:
            if o.get("output_type") in ("execute_result", "display_data"):
                split_bundle(o.get("data", {}))
            elif o.get("output_type") == "stream" and isinstance(o.get("text"), str):
                o["text"] = o["text"].splitlines(True)
sys.stdout.buffer.write((json.dumps(nb, sort_keys=True, indent=1, ensure_ascii=False) + "\n").encode("utf-8"))
`;

const python = ["python", "python3"].find((cmd) => spawnSync(cmd, ["--version"]).status === 0);

function jupyterWrites(path: string): string {
  const r = spawnSync(python!, ["-I", "-c", NBFORMAT_REFERENCE, path], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(r.stderr);
  return r.stdout;
}

describe("notebook round trip", () => {
  it.skipIf(!python).each(FIXTURES)("writes %s exactly as Jupyter would", (name) => {
    expect(serializeNotebook(parseNotebook(fixture(name)))).toBe(jupyterWrites(fixturePath(name)));
  });

  it.each(FIXTURES)("keeps %s's content and metadata through a second round trip", (name) => {
    const once = serializeNotebook(parseNotebook(fixture(name)));
    expect(serializeNotebook(parseNotebook(once))).toBe(once);
    const original = JSON.parse(fixture(name));
    const again = JSON.parse(once);
    expect(again.metadata).toEqual(original.metadata);
    expect(again.cells.map((c: { metadata: unknown }) => c.metadata)).toEqual(original.cells.map((c: { metadata: unknown }) => c.metadata));
  });

  it("keeps Colab's metadata, an error output with ANSI colours, and markdown output", () => {
    const nb = parseNotebook(fixture("colab-how-to-use-slideshow-mode.ipynb"));
    expect(Object.keys(nb.metadata)).toEqual(expect.arrayContaining(["colab", "kernelspec"]));
    const outputs = nb.cells.flatMap((c) => c.outputs ?? []);
    const error = outputs.find((o) => o.output_type === "error");
    expect(error && error.output_type === "error" && error.traceback.some((l) => l.includes("\u001b["))).toBe(true);
    expect(outputs.some((o) => o.output_type === "display_data" && typeof o.data["text/markdown"] === "string")).toBe(true);
  });

  it("does not add cell ids to a notebook older than nbformat 4.5", () => {
    const nb = parseNotebook(fixture("kaggle-learn-pandas-tut-1.ipynb"));
    expect(nb.nbformat_minor).toBe(4);
    expect(nb.cells.every((c) => !c.idInFile && c.id)).toBe(true);           // ids exist for the editor
    nb.cells.push(newCell("code", "reviews.head()"));
    const written = notebookToJson(nb) as { cells: Record<string, unknown>[] };
    expect(written.cells.some((c) => "id" in c)).toBe(false);                // but are not written
    expect(new Set(nb.cells.map((c) => c.id)).size).toBe(nb.cells.length);
  });

  it("keeps Kaggle's run metadata, attachments and an output type it does not know", () => {
    const nb = parseNotebook(fixture("kaggle-run-shape.ipynb"));
    expect(nb.metadata.kaggle).toMatchObject({ isInternetEnabled: false });
    expect(nb.cells[0].metadata.papermill).toMatchObject({ status: "completed" });
    const [, second, third] = nb.cells;
    expect(second.outputs?.[2]).toEqual({ output_type: "unknown", raw: { output_type: "kaggle_widget", state: { x: 1 } } });
    const png = second.outputs?.[0];
    expect(png?.output_type === "display_data" && typeof png.data["image/png"] === "string").toBe(true);   // split lines rejoined
    expect(third.extra.attachments).toEqual({ "chart.png": { "image/png": "iVBORw0KGgo=" } });
    const res = second.outputs?.[1];
    expect(res?.output_type === "execute_result" && res.data["application/json"]).toEqual({ label: "spam", count: 747 });
  });

  it("writes a new notebook that reads back the same", () => {
    const nb = emptyNotebook();
    nb.cells.push(newCell("markdown", "# Spam filter\n\nTF-IDF + Naive Bayes"));
    nb.cells[0].source = "import pandas as pd\ndf = pd.read_csv('/datasets/sms-spam/train.csv')";
    nb.cells[0].outputs = [{ output_type: "execute_result", data: { "text/plain": "(4457, 2)" }, metadata: {}, execution_count: 1 }];
    nb.cells[0].execution_count = 1;
    const back = parseNotebook(serializeNotebook(nb));
    expect(back.nbformat_minor).toBe(5);
    expect(back.cells.map((c) => [c.id, c.cell_type, c.source])).toEqual(nb.cells.map((c) => [c.id, c.cell_type, c.source]));
    expect(back.cells[0].outputs).toEqual([{ output_type: "execute_result", data: { "text/plain": "(4457, 2)" }, metadata: {}, execution_count: 1, extra: {} }]);
  });
});

describe("reading files that are not notebooks", () => {
  it.each([
    ["not json", "This file is not valid JSON"],
    ["{}", "has no cells"],
    [JSON.stringify({ nbformat: 3, cells: [] }), "Only nbformat 4"],
    [JSON.stringify({ nbformat: 4, cells: [{ cell_type: "heading", source: "" }] }), "Unknown cell type"],
  ])("refuses %s", (text, message) => {
    expect(() => parseNotebook(text)).toThrow(NotebookFormatError);
    expect(() => parseNotebook(text)).toThrow(message);
  });

  it("gives duplicate cell ids a new id", () => {
    const nb = parseNotebook(JSON.stringify({ nbformat: 4, nbformat_minor: 5, metadata: {}, cells: [
      { id: "same", cell_type: "code", source: "", metadata: {}, outputs: [], execution_count: null },
      { id: "same", cell_type: "code", source: "", metadata: {}, outputs: [], execution_count: null },
    ] }));
    expect(nb.cells[0].id).toBe("same");
    expect(nb.cells[1].id).not.toBe("same");
  });
});

describe("lines and stream output", () => {
  it("splits lines as Python's splitlines(keepends=True) does", () => {
    expect(splitLines("")).toEqual([]);
    expect(splitLines("a")).toEqual(["a"]);
    expect(splitLines("a\nb\n")).toEqual(["a\n", "b\n"]);
    expect(splitLines("a\r\nb\rc")).toEqual(["a\r\n", "b\r", "c"]);
    expect(splitLines("\n\n")).toEqual(["\n", "\n"]);
  });

  it("joins consecutive stream output and applies carriage returns, as a progress bar needs", () => {
    let out: NbOutput[] = [];
    out = appendOutput(out, { output_type: "stream", name: "stdout", text: "Epoch 1: 10%" });
    out = appendOutput(out, { output_type: "stream", name: "stdout", text: "\rEpoch 1: 100%\n" });
    out = appendOutput(out, { output_type: "stream", name: "stderr", text: "warning\n" });
    out = appendOutput(out, { output_type: "stream", name: "stdout", text: "done\n" });
    expect(out.map((o) => (o.output_type === "stream" ? [o.name, o.text] : o.output_type))).toEqual([
      ["stdout", "Epoch 1: 100%\n"], ["stderr", "warning\n"], ["stdout", "done\n"],
    ]);
  });

  it("overwrites with carriage return and erases with backspace", () => {
    expect(fixCarriageReturns("abc\rxy")).toBe("xyc");
    expect(fixCarriageReturns("ab\bc")).toBe("ac");
    expect(fixCarriageReturns("1/3\r2/3\r3/3\nnext")).toBe("3/3\nnext");
  });
});
