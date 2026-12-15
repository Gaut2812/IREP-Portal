/**
 * The mock kernel's Python helper (`python-helper.ts`), run in CPython: the same code Pyodide runs in the browser.
 * Skipped where no Python is installed.
 */
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { KERNEL_HELPER } from "./python-helper";

const python = ["python", "python3"].find((cmd) => spawnSync(cmd, ["--version"]).status === 0);

/** Runs `calls` (["run", code] | ["complete", code, cursor] | ["inspect", code, cursor] | ["variables"] | ["reset"] | ["builtins"]) in one namespace. */
const DRIVER = String.raw`
import json, sys
calls = json.loads(sys.stdin.read())
events = []
def _irep_emit(kind, text):
    events.append([kind, json.loads(text) if kind == "display" else text])
exec(compile(HELPER, "<helper>", "exec"))
out = []
n = 0
for c in calls:
    events = []
    if c[0] == "run":
        n += 1
        r = json.loads(_irep_run(c[1], n))
    elif c[0] == "complete":
        r = json.loads(_irep_complete(c[1], c[2]))
    elif c[0] == "inspect":
        r = json.loads(_irep_inspect(c[1], c[2]))
    elif c[0] == "variables":
        r = {"vars": json.loads(_irep_variables())}
    elif c[0] == "builtins":
        import builtins; r = {"input": builtins.input.__name__, "stdout": type(sys.stdout).__name__}
    else:
        _irep_reset(); r = {}
    out.append({"r": r, "events": events})
print(json.dumps(out))
`;

type Out = { r: Record<string, unknown> & { result?: Record<string, string>; traceback?: string[] }; events: [string, unknown][] };

function py(calls: unknown[][]): Out[] {
  const code = `HELPER = ${JSON.stringify(KERNEL_HELPER)}\n${DRIVER}`;
  const r = spawnSync(python!, ["-I", "-c", code], { input: JSON.stringify(calls), encoding: "utf8" });
  if (r.status !== 0) throw new Error(r.stderr);
  return JSON.parse(r.stdout) as Out[];
}

describe.skipIf(!python)("the mock kernel's Python helper", () => {
  it("prints go to stdout and stderr as they happen; the last expression is the result", () => {
    const [o] = py([["run", "import sys\nprint('hi')\nprint('oops', file=sys.stderr)\n6 * 7"]]);
    expect(o.events).toEqual([["stdout", "hi"], ["stdout", "\n"], ["stderr", "oops"], ["stderr", "\n"]]);
    expect(o.r).toEqual({ status: "ok", result: { "text/plain": "42" } });
  });

  it("keeps variables between cells, sets _, and a trailing ; or None hides the result", () => {
    const out = py([["run", "x = 5"], ["run", "x + 1"], ["run", "_ * 2"], ["run", "x;"], ["run", "x  ;  # quiet"], ["run", "None"], ["run", "print"]]);
    expect(out[0].r).toEqual({ status: "ok" });
    expect(out[1].r.result).toEqual({ "text/plain": "6" });
    expect(out[2].r.result).toEqual({ "text/plain": "12" });
    expect(out[3].r).toEqual({ status: "ok" });
    expect(out[4].r).toEqual({ status: "ok" });
    expect(out[5].r).toEqual({ status: "ok" });
    expect(out[6].r.result?.["text/plain"]).toBe("<built-in function print>");
  });

  it("rich results and display() carry every mime type the object offers", () => {
    const [o] = py([["run", [
      "class T:",
      "    def __repr__(self): return 'T()'",
      "    def _repr_html_(self): return '<table><tr><td>1</td></tr></table>'",
      "    def _repr_markdown_(self): return ('**bold**', {'k': 1})",
      "    def _repr_png_(self): return b'\\x89PNG'",
      "    def _repr_latex_(self): raise ValueError('no latex')",
      "display(T(), 'plain')",
      "T()",
    ].join("\n")]]);
    expect(o.events).toEqual([
      ["display", { "text/plain": "T()", "text/html": "<table><tr><td>1</td></tr></table>", "text/markdown": "**bold**", "image/png": "iVBORw==" }],
      ["display", { "text/plain": "'plain'" }],
    ]);
    expect(o.r.result?.["text/html"]).toContain("<table>");
  });

  it("an error reports name, value and a traceback of the cell's own frames only", () => {
    const [, o] = py([["run", "def f(v):\n    return int(v)"], ["run", "a = 1\nf('spam')"]]);
    expect(o.r.status).toBe("error");
    expect(o.r.ename).toBe("ValueError");
    expect(o.r.evalue).toBe("invalid literal for int() with base 10: 'spam'");
    const tb = o.r.traceback!.join("\n");
    expect(tb).toContain('File "<cell 2>", line 2');
    expect(tb).toContain('File "<cell 1>", line 2, in f');
    expect(tb).not.toContain("<helper>");
  });

  it("a syntax error and a KeyboardInterrupt are cell errors, not helper crashes", () => {
    const out = py([["run", "def ("], ["run", "raise KeyboardInterrupt"], ["run", "1"]]);
    expect(out[0].r).toMatchObject({ status: "error", ename: "SyntaxError" });
    expect(out[1].r).toMatchObject({ status: "error", ename: "KeyboardInterrupt" });
    expect(out[2].r.result).toEqual({ "text/plain": "1" });
  });

  it("input() returns an empty answer with a note; the real input is put back after the cell", () => {
    const [o, after] = py([["run", "name = input('Name? ')\nrepr(name)"], ["builtins"]]);
    expect(o.r.result).toEqual({ "text/plain": `"''"` });
    expect(o.events[0][0]).toBe("stderr");
    expect(String(o.events[0][1])).toContain("input() is not available");
    expect(after.r).toEqual({ input: "input", stdout: "TextIOWrapper" });
  });

  it("reset clears the variables", () => {
    const out = py([["run", "x = 1"], ["reset"], ["run", "x"]]);
    expect(out[2].r).toMatchObject({ status: "error", ename: "NameError" });
  });

  it("completes names and attributes from the cell namespace", () => {
    const out = py([["run", "spam_rate = 0.13\nspam_count = 747\nham = 1\nimport json"], ["complete", "x = spa", 7], ["complete", "json.dum", 8], ["complete", "", 0]]);
    expect(out[1].r).toEqual({ matches: ["spam_count", "spam_rate"], cursor_start: 4, cursor_end: 7 });
    expect(out[2].r.matches).toEqual(["json.dump", "json.dumps"]);
    expect(out[3].r.matches).toEqual([]);
  });

  it("inspects the name at the cursor: signature, type and docstring", () => {
    const out = py([["run", "def score(y, p=0.5):\n    '''Share of right answers.'''\n    return 1"], ["inspect", "score(1)", 2], ["inspect", "nothing_here", 3], ["inspect", "len", 1]]);
    expect(out[1].r).toEqual({ found: true, data: { "text/plain": "score(y, p=0.5)\nType: function\n\nShare of right answers." } });
    expect(out[2].r).toEqual({ found: false, data: {} });
    expect(out[3].r.found).toBe(true);
  });

  it("lists the student's variables for the Variables panel: type, shape and a short preview", () => {
    const out = py([["run", [
      "import json, os",
      "def helper(): pass",
      "class Model: pass",
      "rows = [1, 2, 3]",
      "name = 'spam ' * 100",
      "_private = 1",
      "class Frame:",
      "    shape = (4457, 2)",
      "    def __repr__(self): return 'Frame(\\n  rows)'",
      "df = Frame()",
      "m = Model()",
    ].join("\n")], ["variables"]]);
    const vars = (out[1].r as unknown as { vars: { name: string; type: string; shape?: string; preview: string }[] }).vars;
    expect(vars.map((v) => v.name)).toEqual(["df", "m", "name", "rows"]);   // no modules, functions, classes or _names
    expect(vars[0]).toEqual({ name: "df", type: "Frame", shape: "(4457, 2)", preview: "Frame( rows)" });
    expect(vars[3]).toEqual({ name: "rows", type: "list", shape: "3 items", preview: "[1, 2, 3]" });
    expect(vars[2].preview.length).toBe(200);
    expect(vars[2].preview.endsWith("\u2026")).toBe(true);
  });
});
