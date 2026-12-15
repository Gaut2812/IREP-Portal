/**
 * AI Notebook assessment checks (plan §2.1 and §5.4), nbgrader style: the checker runs a copy of the student's
 * *saved* notebook from top to bottom in a fresh kernel, with a 5 minute limit, then looks at what the run left:
 *
 * - `nb_variable`: a Python expression evaluated in that kernel after the run must be True. `{rows}` in it is the
 *   number of different rows of the dataset file in `rowsOf`, worked out here from the seeded file, so the task
 *   text never gives the answer. A name the notebook never defines gets "`df` is not defined when the notebook runs
 *   from the top. Did you delete a cell?": the classic notebook mistake the fresh run exists to catch.
 * - `nb_output_type`: some cell (the cells tagged `tag`, when any are) shows an output of this MIME type.
 * - `nb_metric`: the predictions file is scored against hidden labels that only the checker has. Full points at
 *   `pass`, nothing below `zero`, linear in between. The student sees "F1 0.87: needs 0.90", never the labels.
 * - `nb_runs_clean`: every code cell ran without an error.
 *
 * Cells that fail do not stop the run (later tasks may still pass), as `jupyter nbconvert --allow-errors`. Files
 * the run writes land in the lab's home folder, as when the real checker runs the notebook on the lab machine.
 * Other check types (`file_exists ~/model.joblib`) run after the notebook, so they see what it wrote.
 */
import type { components } from "../../api/types.gen";
import type { ExecEvent, MockExecutor } from "../kernel/executor";
import { labKernelFiles } from "../kernel/lab-files";
import { newMockExecutor } from "../kernel/registry";
import { type CheckOutcome, REQUIRED, runCheck } from "./checks";
import { normalize } from "./fs";
import { HOME, type MockMachine } from "./machine";
import { smsTestLabels } from "./sms-data";

type CheckType = components["schemas"]["CheckType"];
export type Check = { type: CheckType; params: Record<string, string>; script?: string };

export const NOTEBOOK_RUN_LIMIT_MS = 5 * 60_000;
const NB_CHECKS: CheckType[] = ["nb_variable", "nb_output_type", "nb_metric", "nb_runs_clean"];
export const isNotebookCheck = (t: CheckType) => NB_CHECKS.includes(t);

/** The hidden answers by dataset: kept with the checker, never in the lab machine. */
const HIDDEN_LABELS: Record<string, () => Map<string, string>> = { "sms-spam": smsTestLabels };

interface RunCell { n: number; id?: string; tags: string[]; outputs: ExecEvent[]; error?: { ename: string; evalue: string } }

export interface NotebookRun {
  notebook: string;
  /** Why it could not run at all: the student sees this on every task that needs the run. */
  problem?: string;
  cells: RunCell[];
  timedOut: boolean;
  /** Evaluates an expression in the run's kernel: its `text/plain`, or the error it raised. */
  evaluate(expr: string): Promise<{ value: string } | { ename: string; evalue: string }>;
  dispose(): void;
}

const source = (s: unknown) => (Array.isArray(s) ? s.join("") : typeof s === "string" ? s : "");

/** Runs the saved notebook (path relative to the home folder) top to bottom in a fresh kernel. */
export async function runSavedNotebook(m: MockMachine, notebook: string, o: { limitMs?: number } = {}): Promise<NotebookRun> {
  const none = (problem: string): NotebookRun => ({
    notebook, problem, cells: [], timedOut: false, evaluate: async () => ({ ename: "RuntimeError", evalue: problem }), dispose: () => {},
  });
  const file = m.fs.stat(normalize(HOME, notebook, HOME));
  if (file?.type !== "file") return none(`${notebook} was not found in your home folder. Save your notebook there.`);
  let cells: { cell_type?: string; source?: unknown; id?: string; metadata?: { tags?: unknown } }[];
  try {
    const nb = JSON.parse(file.content) as { cells?: typeof cells };
    if (!Array.isArray(nb.cells)) throw new Error("no cells");
    cells = nb.cells;
  } catch {
    return none(`${notebook} is not a notebook Jupyter can open.`);
  }

  const executor: MockExecutor = newMockExecutor(labKernelFiles(m, notebook));
  const deadline = Date.now() + (o.limitMs ?? NOTEBOOK_RUN_LIMIT_MS);
  let timedOut = false;
  /** One run, or "timeout" when the run's time is up (the kernel is then stopped). */
  const within = async <T>(p: Promise<T>): Promise<T | "timeout"> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const left = Math.max(0, deadline - Date.now());
    const r = await Promise.race([p, new Promise<"timeout">((res) => { timer = setTimeout(() => res("timeout"), left); })]);
    clearTimeout(timer);
    return r;
  };

  const ran: RunCell[] = [];
  let n = 0;
  for (const c of cells) {
    if (c.cell_type !== "code") continue;
    n += 1;
    const cell: RunCell = { n, id: c.id, tags: Array.isArray(c.metadata?.tags) ? c.metadata.tags.map(String) : [], outputs: [] };
    ran.push(cell);
    const code = source(c.source);
    if (!code.trim()) continue;
    const r = await within(executor.run(code, (e) => {
      cell.outputs.push(e);
      if (e.type === "error") cell.error = { ename: e.ename, evalue: e.evalue };
    }));
    if (r === "timeout") { timedOut = true; executor.dispose(); break; }
  }

  return {
    notebook,
    cells: ran,
    timedOut,
    async evaluate(expr) {
      if (timedOut) return { ename: "TimeoutError", evalue: "the notebook did not finish" };
      let value = "";
      let error: { ename: string; evalue: string } | undefined;
      const r = await within(executor.run(expr, (e) => {
        if (e.type === "result") value = String(e.data["text/plain"] ?? "");
        if (e.type === "error") error = { ename: e.ename, evalue: e.evalue };
      }));
      if (r === "timeout") return { ename: "TimeoutError", evalue: "the check took too long" };
      return error ?? { value };
    },
    dispose: () => executor.dispose(),
  };
}

/** A small CSV reader: quoted fields, doubled quotes, CRLF. Enough for the files a notebook writes with pandas. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { row.push(field); field = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.some((x) => x !== "")) rows.push(row);
      row = [];
    } else field += ch;
  }
  row.push(field);
  if (row.some((x) => x !== "")) rows.push(row);
  return rows;
}

/** Different data rows of a CSV file under /datasets (header left out). */
export function uniqueRows(m: MockMachine, datasetFile: string): number | undefined {
  const n = m.fs.stat(normalize("/", `/datasets/${datasetFile}`, HOME));
  if (n?.type !== "file") return undefined;
  return new Set(parseCsv(n.content).slice(1).map((r) => r.join("\u0000"))).size;
}

const round2 = (x: number) => Math.round(x * 100) / 100;
const fixed2 = (x: number) => x.toFixed(2);
const METRIC_NAMES: Record<string, string> = { f1: "F1", accuracy: "Accuracy" };

/** Scores `predictions` (id,label) against the hidden labels. F1 is for the positive class (spam by default). */
export function scorePredictions(text: string, truth: Map<string, string>, metric: string, positive = "spam"): number | string {
  const rows = parseCsv(text);
  const head = (rows[0] ?? []).map((h) => h.trim().toLowerCase());
  const id = head.indexOf("id"), label = head.indexOf("label");
  if (id < 0 || label < 0) return "needs the columns id and label";
  const said = new Map(rows.slice(1).map((r) => [String(r[id]).trim().replace(/\.0$/, ""), String(r[label]).trim().toLowerCase()]));
  if (metric === "accuracy") {
    let right = 0;
    for (const [k, v] of truth) if (said.get(k) === v) right++;
    return truth.size ? right / truth.size : 0;
  }
  let tp = 0, fp = 0, fn = 0;
  for (const [k, v] of truth) {
    const p = said.get(k) === positive;   // a missing row counts as "not spam"
    if (p && v === positive) tp++;
    else if (p) fp++;
    else if (v === positive) fn++;
  }
  return tp ? (2 * tp) / (2 * tp + fp + fn) : 0;
}

const notDefined = /name '([A-Za-z_]\w*)' is not defined/;

async function notebookCheck(m: MockMachine, check: Check, runs: Map<string, NotebookRun>): Promise<CheckOutcome> {
  const p = check.params;
  const pass = (): CheckOutcome => ({ status: "pass" });
  const fail = (detail: string, message?: string): CheckOutcome => ({ status: "fail", detail, ...(message ? { message } : {}) });
  const run = p.notebook ? runs.get(p.notebook) : undefined;
  if (run?.problem) return fail(run.problem, run.problem);
  if (run?.timedOut && check.type !== "nb_metric") {
    const msg = "Your notebook took more than 5 minutes to run from the top.";
    return fail(msg, msg);
  }

  switch (check.type) {
    case "nb_variable": {
      let expr = p.expr;
      if (expr.includes("{rows}")) {
        const rows = p.rowsOf ? uniqueRows(m, p.rowsOf) : undefined;
        if (rows === undefined) return { status: "error", detail: `no dataset file ${p.rowsOf ?? "(rowsOf is missing)"}` };
        expr = expr.split("{rows}").join(String(rows));
      }
      const r = await run!.evaluate(`bool(${expr})`);
      if ("value" in r) return r.value === "True" ? pass() : fail(`${p.expr} is ${r.value || "not True"}`);
      const name = r.ename === "NameError" ? notDefined.exec(r.evalue)?.[1] : undefined;
      if (name) return fail(r.evalue, `\`${name}\` is not defined when the notebook runs from the top. Did you delete a cell?`);
      return fail(`${r.ename}: ${r.evalue}`);
    }
    case "nb_output_type": {
      const tagged = p.tag ? run!.cells.filter((c) => c.tags.includes(p.tag)) : [];
      const where = tagged.length ? tagged : run!.cells;
      const shows = where.some((c) => c.outputs.some((o) => (o.type === "display" || o.type === "result") && p.mime in o.data));
      return shows ? pass() : fail(`no ${p.mime} output`);
    }
    case "nb_runs_clean": {
      const bad = run!.cells.find((c) => c.error);
      return bad ? fail(`cell ${bad.n}: ${bad.error!.ename}`, `Cell ${bad.n} stops with ${bad.error!.ename} when the notebook runs from the top.`) : pass();
    }
    case "nb_metric": {
      const truth = HIDDEN_LABELS[p.dataset]?.();
      if (!truth) return { status: "error", detail: `no hidden labels for ${p.dataset}` };
      const file = m.fs.stat(normalize(HOME, p.predictions, HOME));
      if (file?.type !== "file") return fail(`${p.predictions} not found`, `${p.predictions} was not found in your home folder.`);
      const score = scorePredictions(file.content, truth, p.metric.toLowerCase(), p.positive);
      if (typeof score === "string") return fail(score, `${p.predictions} ${score}.`);
      const value = round2(score), target = Number(p.pass), zero = Number(p.zero);
      const name = METRIC_NAMES[p.metric.toLowerCase()] ?? p.metric;
      const metric = { name, value, target };
      if (value >= target) return { status: "pass", metric };
      const fraction = target > zero ? Math.min(1, Math.max(0, (value - zero) / (target - zero))) : 0;
      return { status: "fail", metric, fraction, detail: `${name} ${fixed2(value)}`, message: `${name} ${fixed2(value)}: needs ${fixed2(target)}` };
    }
    default:
      return runCheck(m, check);
  }
}

/**
 * Runs every check of an AI Notebook assessment: each notebook the checks name runs once, then the checks look
 * at the results in task order. Kinds without notebook checks never start a kernel.
 */
export async function runChecks(m: MockMachine, checks: Check[], o: { limitMs?: number } = {}): Promise<CheckOutcome[]> {
  if (!checks.some((c) => isNotebookCheck(c.type))) return checks.map((c) => runCheck(m, c));
  const runs = new Map<string, NotebookRun>();
  try {
    for (const c of checks) {
      const nb = isNotebookCheck(c.type) ? c.params.notebook : undefined;
      if (nb && !runs.has(nb)) runs.set(nb, await runSavedNotebook(m, nb, o));
    }
    const out: CheckOutcome[] = [];
    for (const c of checks) {
      const missing = isNotebookCheck(c.type) ? REQUIRED[c.type as keyof typeof REQUIRED].find((n) => !c.params[n]) : undefined;
      if (missing) { out.push({ status: "error", detail: `check parameter "${missing}" is missing` }); continue; }
      try {
        out.push(await notebookCheck(m, c, runs));
      } catch (e) {
        out.push({ status: "error", detail: e instanceof Error ? e.message : String(e) });
      }
    }
    return out;
  } finally {
    for (const r of runs.values()) r.dispose();
  }
}
