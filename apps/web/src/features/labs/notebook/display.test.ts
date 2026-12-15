/** What notebook outputs show (plan §5.3, D6), ANSI colours, and the notebook editing model. */
import { describe, expect, it } from "vitest";
import { parseAnsi, stripAnsi } from "./ansi";
import { attachmentUrl, chooseMime, cutLines, foldTraceback } from "./display";
import { codeCellIds, initialState, type NotebookAction, notebookReducer, type NotebookState } from "./model";
import { emptyNotebook, newCell, type Nb } from "./nbformat";

describe("parseAnsi", () => {
  it("turns SGR colours, bold and underline into spans and drops other escapes", () => {
    expect(parseAnsi("\x1b[0;31mValueError\x1b[0m: bad\x1b[2K")).toEqual([{ text: "ValueError", fg: "red" }, { text: ": bad" }]);
    expect(parseAnsi("\x1b[1;32mok\x1b[22m done\x1b[4;94m!\x1b[24;39m")).toEqual([
      { text: "ok", fg: "green", bold: true }, { text: " done", fg: "green" }, { text: "!", fg: "blue", underline: true },
    ]);
    expect(parseAnsi("\x1b[38;5;1mred256\x1b[38;2;10;20;30m true\x1b[0m")).toEqual([{ text: "red256", fg: "red" }, { text: " true" }]);
    expect(parseAnsi("plain")).toEqual([{ text: "plain" }]);
    expect(parseAnsi("")).toEqual([]);
  });

  it("joins neighbouring text with the same style and strips for copying", () => {
    expect(parseAnsi("a\x1b[31m\x1b[31mb\x1b[0mc")).toEqual([{ text: "a" }, { text: "b", fg: "red" }, { text: "c" }]);
    expect(stripAnsi("\x1b]0;title\x07\x1b[1mbold\x1b[0m\x1b(B")).toBe("bold");
  });
});

describe("chooseMime", () => {
  it("picks the richest type the lab shows", () => {
    expect(chooseMime({ "text/plain": "<Figure>", "image/png": "iVBOR" })).toEqual({ mime: "image/png", value: "iVBOR" });
    expect(chooseMime({ "text/plain": "df", "text/html": ["<table>", "</table>"] })).toEqual({ mime: "text/html", value: "<table></table>" });
    expect(chooseMime({ "application/json": { a: 1 }, "text/plain": "x" })).toEqual({ mime: "application/json", value: "{\n  \"a\": 1\n}" });
    expect(chooseMime({ "text/plain": "42" })).toEqual({ mime: "text/plain", value: "42" });
    expect(chooseMime({})).toBeNull();
    // scikit-learn's diagram needs its stylesheet (dropped by D6): its text form is shown instead
    const sk = '<style>#sk-container-id-1 {}</style><div id="sk-container-id-1" class="sk-top-container"><div class="sk-text-repr-fallback"><pre>Pipeline(...)</pre><b>In a Jupyter environment, please rerun this cell</b></div></div>';
    expect(chooseMime({ "text/plain": "Pipeline(steps=[...])", "text/html": sk })).toEqual({ mime: "text/plain", value: "Pipeline(steps=[...])" });
    expect(chooseMime({ "text/html": sk })).toEqual({ mime: "text/html", value: sk });
  });

  it("never shows script-driven outputs, even beside HTML or text (D6)", () => {
    expect(chooseMime({ "application/javascript": "alert(1)", "text/plain": "<IPython.core.display.Javascript object>" }))
      .toEqual({ mime: "not-shown", types: ["application/javascript"] });
    expect(chooseMime({ "application/vnd.jupyter.widget-view+json": { model_id: "x" }, "text/plain": "IntSlider(value=3)" }))
      .toEqual({ mime: "not-shown", types: ["application/vnd.jupyter.widget-view+json"] });
    expect(chooseMime({ "application/vnd.plotly.v1+json": {}, "text/html": "<script>Plotly.newPlot()</script>" }))
      .toMatchObject({ mime: "not-shown" });
    expect(chooseMime({ "application/x-unknown": "?" })).toEqual({ mime: "not-shown", types: ["application/x-unknown"] });
  });
});

describe("cutLines and foldTraceback", () => {
  it("cuts long text after the limit and counts the rest", () => {
    const text = Array.from({ length: 2500 }, (_, i) => `line ${i}`).join("\n") + "\n";
    const { text: shown, hidden } = cutLines(text);
    expect(shown.split("\n")).toHaveLength(2001);
    expect(hidden).toBe(500);
    expect(cutLines("a\nb\n", 2)).toEqual({ text: "a\nb\n", hidden: 0 });
    expect(cutLines("a\nb\nc", 2)).toEqual({ text: "a\nb\n", hidden: 1 });
  });

  it("folds a long traceback to the last frame and the error line", () => {
    const tb = [
      "\x1b[0;31m---------------------------------------------------------------------------\x1b[0m",
      "\x1b[0;31mValueError\x1b[0m                                Traceback (most recent call last)",
      "Cell \x1b[0;32mIn[3], line 2\x1b[0m\n      1 a = 1\n----> 2 f('spam')",
      "Cell \x1b[0;32mIn[2], line 2\x1b[0m, in \x1b[0;36mf\x1b[0;34m(v)\x1b[0m\n----> 2 return int(v)",
      "\x1b[0;31mValueError\x1b[0m: invalid literal for int() with base 10: 'spam'",
    ];
    expect(foldTraceback(tb)).toEqual({ short: [tb[3], tb[4]], folded: true });
    expect(foldTraceback(["KeyboardInterrupt: "])).toEqual({ short: ["KeyboardInterrupt: "], folded: false });
  });
});

describe("attachmentUrl", () => {
  it("resolves a Markdown cell's attached image", () => {
    expect(attachmentUrl({ "plot.png": { "image/png": "iVBOR\nw==" } }, "plot.png")).toBe("data:image/png;base64,iVBORw==");
    expect(attachmentUrl({ "x.svg": { "image/svg+xml": "<svg/>" } }, "x.svg")).toBeUndefined();
    expect(attachmentUrl(undefined, "a.png")).toBeUndefined();
  });
});

function nbOf(...sources: [string, "code" | "markdown"][]): Nb {
  const nb = emptyNotebook();
  nb.cells = sources.map(([src, t]) => newCell(t, src));
  return nb;
}
const run = (s: NotebookState, ...as: NotebookAction[]) => as.reduce(notebookReducer, s);

describe("notebook model", () => {
  it("inserts above and below the selection, selects the new cell and counts a change", () => {
    const s0 = initialState(nbOf(["a", "code"], ["b", "code"]));
    const s1 = run(s0, { type: "insert", where: "below", edit: true });
    expect(s1.nb.cells.map((c) => c.source)).toEqual(["a", "", "b"]);
    expect(s1.selected).toBe(s1.nb.cells[1].id);
    expect(s1.mode).toBe("edit");
    expect(s1.version).toBe(1);
    const s2 = run(s1, { type: "insert", where: "above", cellType: "markdown", source: "# t" });
    expect(s2.nb.cells.map((c) => c.cell_type)).toEqual(["code", "markdown", "code", "code"]);
    expect(run(s2, { type: "insert", where: "end" }).nb.cells).toHaveLength(5);
  });

  it("deletes, selects the next cell, and undoes the delete in place", () => {
    const s0 = initialState(nbOf(["a", "code"], ["b", "code"], ["c", "code"]));
    const [, b, c] = s0.nb.cells;
    const s1 = run(s0, { type: "select", id: b.id }, { type: "remove", id: b.id });
    expect(s1.nb.cells.map((x) => x.source)).toEqual(["a", "c"]);
    expect(s1.selected).toBe(c.id);
    const s2 = run(s1, { type: "undoRemove" });
    expect(s2.nb.cells.map((x) => x.source)).toEqual(["a", "b", "c"]);
    expect(s2.selected).toBe(b.id);
    expect(run(s2, { type: "undoRemove" })).toBe(s2);
  });

  it("moves cells within bounds and switches type, keeping outputs only on code cells", () => {
    const s0 = initialState(nbOf(["a", "code"], ["b", "code"]));
    const [a] = s0.nb.cells;
    expect(run(s0, { type: "move", id: a.id, by: -1 })).toBe(s0);
    expect(run(s0, { type: "move", id: a.id, by: 1 }).nb.cells.map((x) => x.source)).toEqual(["b", "a"]);
    const md = run(s0, { type: "setType", id: a.id, cellType: "markdown" }).nb.cells[0];
    expect(md).not.toHaveProperty("outputs");
    expect(md).not.toHaveProperty("execution_count");
    const back = run(s0, { type: "setType", id: a.id, cellType: "markdown" }, { type: "setType", id: a.id, cellType: "code" }).nb.cells[0];
    expect(back).toMatchObject({ outputs: [], execution_count: null });
  });

  it("follows a run: queued clears outputs, started numbers the cell, outputs stream in, finished records the time", () => {
    const s0 = initialState(nbOf(["print(1)", "code"]));
    const id = s0.nb.cells[0].id;
    const s1 = run(s0,
      { type: "queued", id },
      { type: "started", id, executionCount: 4, at: 1000 },
      { type: "output", id, output: { output_type: "stream", name: "stdout", text: "1\n" } },
      { type: "output", id, output: { output_type: "stream", name: "stdout", text: "2\n" } },
    );
    expect(s1.run[id]).toEqual({ status: "running", startedAt: 1000 });
    expect(s1.nb.cells[0]).toMatchObject({ execution_count: 4, outputs: [{ text: "1\n2\n" }] });
    expect(s1.version).toBe(0);   // nothing to save until the cell ends
    const s2 = run(s1, { type: "finished", id, at: 2500, result: { status: "ok", executionCount: 4, outputs: [{ output_type: "stream", name: "stdout", text: "1\n2\n" }] } });
    expect(s2.run[id]).toEqual({ status: "ok", durationMs: 1500 });
    expect(s2.version).toBe(1);
  });

  it("an aborted cell that never started goes back to idle and keeps its old number", () => {
    const s0 = initialState(nbOf(["x", "code"]));
    const id = s0.nb.cells[0].id;
    s0.nb.cells[0].execution_count = 2;
    const s1 = run(s0, { type: "queued", id }, { type: "finished", id, at: 5, result: { status: "aborted", executionCount: null, outputs: [] } });
    expect(s1.run[id]).toEqual({ status: "idle", durationMs: undefined });
    expect(s1.nb.cells[0].execution_count).toBe(2);
  });

  it("an aborted cell that shows an error (stopped by a kernel restart) counts as failed", () => {
    const s0 = initialState(nbOf(["x", "code"]));
    const id = s0.nb.cells[0].id;
    const error = { output_type: "error" as const, ename: "KeyboardInterrupt", evalue: "", traceback: [] };
    const s1 = run(s0, { type: "queued", id }, { type: "started", id, executionCount: 3, at: 100 }, { type: "finished", id, at: 900, result: { status: "aborted", executionCount: null, outputs: [error] } });
    expect(s1.run[id]).toEqual({ status: "error", durationMs: 800 });
  });

  it("lists the code cells to run from a cell down, skipping empty ones", () => {
    const s0 = initialState(nbOf(["# t", "markdown"], ["a", "code"], ["  ", "code"], ["b", "code"]));
    expect(codeCellIds(s0).map((id) => s0.nb.cells.find((c) => c.id === id)!.source)).toEqual(["a", "b"]);
    expect(codeCellIds(s0, s0.nb.cells[3].id)).toEqual([s0.nb.cells[3].id]);
  });

  it("selection moves stop at the ends and return to command mode", () => {
    const s0 = run(initialState(nbOf(["a", "code"], ["b", "code"])), { type: "mode", mode: "edit" });
    const s1 = run(s0, { type: "selectNext" }, { type: "selectNext" });
    expect(s1.selected).toBe(s0.nb.cells[1].id);
    expect(s1.mode).toBe("command");
    expect(run(s1, { type: "selectPrev" }, { type: "selectPrev" }).selected).toBe(s0.nb.cells[0].id);
  });
});
