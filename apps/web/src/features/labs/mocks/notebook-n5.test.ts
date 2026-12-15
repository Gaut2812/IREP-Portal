/**
 * AI Notebook step N5 on the mock server (docs/labs/AI_NOTEBOOK_AND_CLOUD_LABS_PLAN.md §2.1, §5.4, §6): the
 * "Build a spam filter" assessment, its fresh-kernel notebook checks with fail-before and pass-after tests for each
 * check type, metric scoring against the hidden labels, and the notebook-assessment presets.
 *
 * Python here is a tiny scripted stand-in (the browser runs real Python in Pyodide; see the e2e spec):
 *   `df = load` / `df = dedupe` / `plot` / `save model` / `predict <wrong spam count>` / `wait` / `nap`, and the
 *   checker's `bool(len(df) == N and df.duplicated().sum() == 0)`.
 */
import { afterEach, describe, expect, it } from "vitest";
import { LabsApiError } from "../api/client";
import { labsApi } from "../api/endpoints";
import { advanceMockClock } from "./clock";
import { machineFor } from "./db";
import { ScriptedExecutor, sleep } from "./kernel/executor";
import { type KernelContext, setMockExecutorFactory } from "./kernel/registry";
import { ASSESSMENT_NOTEBOOK, assessmentHome, HOME, MockMachine } from "./machine/machine";
import { type Check, parseCsv, runChecks, scorePredictions, uniqueRows } from "./machine/notebook-checks";
import { SMS_TEST, SMS_TRAIN, SMS_TRAIN_DUPLICATES, SMS_TRAIN_UNIQUE, smsTestLabels } from "./machine/sms-data";
import { setPreset } from "./presets";

const key = () => crypto.randomUUID();
const codeOf = async (p: Promise<unknown>) => p.then(() => undefined, (e: LabsApiError) => e.code);

/** Predictions for test.csv: every label right, except `wrong` spam messages called ham. */
function predictions(wrong: number): string {
  let left = wrong;
  const rows = [...smsTestLabels()].map(([id, label]) => {
    if (label === "spam" && left > 0) { left -= 1; return `${id},ham`; }
    return `${id},${label}`;
  });
  return `id,label\n${rows.join("\n")}\n`;
}

let runs = 0;
function python() {
  setMockExecutorFactory((ctx?: KernelContext) => {
    runs += 1;
    const write = (name: string, text: string) => ctx?.onChanged([{ path: `${HOME}/${name}`, data: new TextEncoder().encode(text) }]);
    return new ScriptedExecutor(async (code, emit, signal, vars) => {
      const nameError = (n: string) => { emit({ type: "error", ename: "NameError", evalue: `name '${n}' is not defined`, traceback: [] }); return "error" as const; };
      if (code === "df = load") { vars.set("df", { rows: SMS_TRAIN_UNIQUE + SMS_TRAIN_DUPLICATES, dups: SMS_TRAIN_DUPLICATES }); return "ok"; }
      if (code === "df = dedupe") {
        if (!vars.has("df")) return nameError("df");
        vars.set("df", { rows: SMS_TRAIN_UNIQUE, dups: 0 });
        return "ok";
      }
      if (code === "plot") { emit({ type: "display", data: { "image/png": "iVBORw0KGgo=", "text/plain": "<Figure>" } }); return "ok"; }
      if (code === "save model") { write("model.joblib", "\u0080\u0004model"); return "ok"; }
      const predict = /^predict (\d+)$/.exec(code);
      if (predict) { write("predictions.csv", predictions(Number(predict[1]))); return "ok"; }
      if (code === "wait") { await sleep(60_000, signal); return "ok"; }
      if (code === "nap") { await sleep(200, signal); return "ok"; }
      const check = /^bool\(len\(df\) == (\d+) and df\.duplicated\(\)\.sum\(\) == 0\)$/.exec(code);
      if (check) {
        const df = vars.get("df") as { rows: number; dups: number } | undefined;
        if (!df) return nameError("df");
        emit({ type: "result", data: { "text/plain": df.rows === Number(check[1]) && df.dups === 0 ? "True" : "False" } });
        return "ok";
      }
      return "ok";
    });
  });
}

const nb = (cells: (string | { src: string; tags: string[] })[]) => JSON.stringify({
  nbformat: 4, nbformat_minor: 5, metadata: {},
  cells: [{ id: "brief", cell_type: "markdown", metadata: {}, source: "# Build a spam filter" },
    ...cells.map((c, i) => (typeof c === "string"
      ? { id: `c${i}`, cell_type: "code", metadata: {}, outputs: [], execution_count: null, source: c }
      : { id: `c${i}`, cell_type: "code", metadata: { tags: c.tags }, outputs: [], execution_count: null, source: c.src }))],
});

const DONE = ["df = load", "df = dedupe", { src: "plot", tags: ["balance"] }, "save model", "predict 0"];

function machine(cells?: Parameters<typeof nb>[0]) {
  const m = new MockMachine("ai_notebook", { files: assessmentHome("ai_notebook") });
  if (cells) m.fs.write(`${HOME}/${ASSESSMENT_NOTEBOOK}`, nb(cells), m.system.actor(m.user));
  return m;
}

const check = (type: Check["type"], params: Record<string, string>): Check => ({ type, params });
const T1 = check("nb_variable", { notebook: ASSESSMENT_NOTEBOOK, expr: "len(df) == {rows} and df.duplicated().sum() == 0", rowsOf: "sms-spam/train.csv" });
const T2 = check("nb_output_type", { notebook: ASSESSMENT_NOTEBOOK, mime: "image/png", tag: "balance" });
const T3 = check("file_exists", { path: `${HOME}/model.joblib`, maxMb: "50" });
const T4 = check("nb_metric", { notebook: ASSESSMENT_NOTEBOOK, predictions: "predictions.csv", dataset: "sms-spam", metric: "f1", pass: "0.90", zero: "0.80" });
const CLEAN = check("nb_runs_clean", { notebook: ASSESSMENT_NOTEBOOK });

afterEach(() => { setMockExecutorFactory(null); setPreset("happy"); runs = 0; });

describe("the generated SMS dataset", () => {
  it("has 500 training rows with 20 duplicates, and a test file without labels", () => {
    const train = parseCsv(SMS_TRAIN);
    expect(train[0]).toEqual(["label", "text"]);
    expect(train.length - 1).toBe(500);
    expect(new Set(train.slice(1).map((r) => r.join("|"))).size).toBe(480);
    expect(train.slice(1).some((r) => /pannunga|irukken|aagum/.test(r[1]))).toBe(true);   // Tanglish as well as English
    const test = parseCsv(SMS_TEST);
    expect(test[0]).toEqual(["id", "text"]);
    expect(test.length - 1).toBe(smsTestLabels().size);
  });

  it("never puts the hidden labels in the lab machine", () => {
    const m = machine();
    expect(m.run("head -1 /datasets/sms-spam/test.csv").out).toBe("id,text\n");
    const everything = m.fs.descendants("/").map((p) => m.fs.stat(p)).filter((n) => n?.type === "file").map((n) => (n as { content: string }).content).join("\n");
    expect(everything).not.toContain(predictions(0).split("\n")[1]);   // "1,ham" style rows exist nowhere
    expect(uniqueRows(m, "sms-spam/train.csv")).toBe(480);
  });
});

describe("notebook checks (fresh kernel, nbgrader style)", () => {
  it("nb_variable: fails with the deleted-cell message, passes once the notebook loads df itself", async () => {
    python();
    // the student ran "df = load" in their session, then deleted that cell: only the dedupe cell is saved
    const before = await runChecks(machine(["df = dedupe"]), [T1]);
    expect(before[0]).toMatchObject({ status: "fail", message: "`df` is not defined when the notebook runs from the top. Did you delete a cell?" });
    const halfway = await runChecks(machine(["df = load"]), [T1]);
    expect(halfway[0]).toMatchObject({ status: "fail" });
    expect(halfway[0].message).toBeUndefined();   // the trainer's fail message shows
    expect((await runChecks(machine(["df = load", "df = dedupe"]), [T1]))[0]).toEqual({ status: "pass" });
  });

  it("nb_output_type: needs the chart, in the tagged cell when one is tagged", async () => {
    python();
    expect((await runChecks(machine(["df = load"]), [T2]))[0].status).toBe("fail");
    expect((await runChecks(machine(["plot", { src: "df = load", tags: ["balance"] }]), [T2]))[0].status).toBe("fail");
    expect((await runChecks(machine(["df = load", "plot"]), [T2]))[0].status).toBe("pass");   // no tagged cell: any cell
    expect((await runChecks(machine([{ src: "plot", tags: ["balance"] }]), [T2]))[0].status).toBe("pass");
  });

  it("file_exists sees what the fresh run wrote, and keeps the size limit", async () => {
    python();
    expect((await runChecks(machine(["df = load"]), [T1, T3]))[1].status).toBe("fail");
    const m = machine(["df = load", "save model"]);
    expect((await runChecks(m, [T1, T3]))[1].status).toBe("pass");
    m.fs.write(`${HOME}/model.joblib`, "x".repeat(51_000_000), m.system.actor(m.user));
    expect((await runChecks(m, [T3]))[0]).toMatchObject({ status: "fail", detail: expect.stringContaining("over 50 MB") });
  });

  it("nb_metric: no file, then linear points between 0.80 and 0.90, then full points", async () => {
    python();
    expect((await runChecks(machine(["df = load"]), [T4]))[0]).toMatchObject({ status: "fail", message: "predictions.csv was not found in your home folder." });

    // the fewest spam messages missed for an F1 between 0.80 and 0.90 ("F1 0.87: needs 0.90")
    const truth = smsTestLabels();
    let wrong = 1;
    const f1 = (w: number) => Math.round((scorePredictions(predictions(w), truth, "f1") as number) * 100) / 100;
    while (f1(wrong) >= 0.9) wrong += 1;
    const value = f1(wrong);
    expect(value).toBeGreaterThanOrEqual(0.8);
    const r = (await runChecks(machine([`predict ${wrong}`]), [T4]))[0];
    expect(r).toMatchObject({ status: "fail", metric: { name: "F1", value, target: 0.9 }, message: `F1 ${value.toFixed(2)}: needs 0.90` });
    expect(r.fraction).toBeCloseTo((value - 0.8) / 0.1, 5);
    expect(r.message).not.toMatch(/spam|ham/);   // never a label

    expect((await runChecks(machine(["predict 0"]), [T4]))[0]).toEqual({ status: "pass", metric: { name: "F1", value: 1, target: 0.9 } });
  });

  it("scores predictions: missing rows count as not spam, the columns are required", () => {
    const truth = new Map([["1", "spam"], ["2", "ham"], ["3", "spam"]]);
    expect(scorePredictions("id,label\n1,spam\n2,ham\n3,spam\n", truth, "f1")).toBe(1);
    expect(scorePredictions("id,label\n1,spam\n2,spam\n", truth, "f1")).toBeCloseTo(0.5);   // tp 1, fp 1, fn 1
    expect(scorePredictions("id,label\n1.0,spam\n3,Spam\n", truth, "f1")).toBe(1);         // pandas floats and case
    expect(scorePredictions("id,label\n1,spam\n", truth, "accuracy")).toBeCloseTo(1 / 3);   // missing rows are wrong
    expect(scorePredictions("label\nspam\n", truth, "f1")).toBe("needs the columns id and label");
  });

  it("nb_runs_clean: names the first cell that fails", async () => {
    python();
    expect((await runChecks(machine(["df = load", "df = dedupe"]), [CLEAN]))[0]).toEqual({ status: "pass" });
    expect((await runChecks(machine(["df = dedupe", "df = load"]), [CLEAN]))[0])
      .toMatchObject({ status: "fail", message: "Cell 1 stops with NameError when the notebook runs from the top." });
  });

  it("runs the notebook once for all the checks, keeps going after a failing cell, and stops at the time limit", async () => {
    python();
    const outcomes = await runChecks(machine(["df = dedupe", "df = load", "plot", "save model", "predict 0"]), [T1, T2, T3, T4, CLEAN]);
    expect(runs).toBe(1);
    expect(outcomes.map((o) => o.status)).toEqual(["fail", "pass", "pass", "pass", "fail"]);

    const slow = await runChecks(machine(["df = load", "wait", "df = dedupe"]), [T1, CLEAN], { limitMs: 50 });
    expect(slow.map((o) => o.message)).toEqual(Array(2).fill("Your notebook took more than 5 minutes to run from the top."));
  });

  it("says so when the notebook is missing or broken, and kinds without notebook checks start no kernel", async () => {
    python();
    const m = machine();
    m.fs.remove(`${HOME}/${ASSESSMENT_NOTEBOOK}`, m.system.actor(m.user));
    expect((await runChecks(m, [T1]))[0].message).toBe("spam.ipynb was not found in your home folder. Save your notebook there.");
    m.fs.write(`${HOME}/${ASSESSMENT_NOTEBOOK}`, "{not json", m.system.actor(m.user));
    expect((await runChecks(m, [T2]))[0].message).toBe("spam.ipynb is not a notebook Jupyter can open.");
    runs = 0;
    expect((await runChecks(m, [T3]))[0].status).toBe("fail");
    expect(runs).toBe(0);
    expect((await runChecks(m, [check("nb_variable", { notebook: ASSESSMENT_NOTEBOOK })]))[0]).toMatchObject({ status: "error" });
  });
});

describe("the spam filter assessment through the mock API", () => {
  async function start() {
    setPreset("notebook-assessment");
    const s = await labsApi.startAssessment("asm-spam-filter", key());
    advanceMockClock(3000);
    return s.sessionId;
  }

  it("only shows with the notebook presets (the default list is the UI reference's)", async () => {
    expect((await labsApi.myAssessments()).map((a) => a.assessmentId)).not.toContain("asm-spam-filter");
    setPreset("notebook-assessment");
    const a = (await labsApi.myAssessments()).find((x) => x.assessmentId === "asm-spam-filter");
    expect(a).toMatchObject({ kind: "ai_notebook", totalPoints: 50, timeLimitMin: 60, selfChecksAllowed: 3, state: "open" });
    expect(a!.tasks.map((t) => t.points)).toEqual([10, 10, 10, 20]);
    expect(JSON.stringify(a)).not.toMatch(/rowsOf|nb_metric|0\.80/);   // checks stay on the server
  });

  it("opens spam.ipynb, and Priya's finished notebook scores 50/50", async () => {
    python();
    const sessionId = await start();
    const s = await labsApi.session(sessionId);
    expect(s.notebook).toEqual({ defaultPath: "spam.ipynb" });
    expect(await labsApi.readFile(sessionId, "spam.ipynb")).toContain("Build a spam filter");

    await labsApi.writeFile(sessionId, "spam.ipynb", nb(["df = dedupe"]));   // the deleted-cell moment
    const first = await labsApi.selfCheck("asm-spam-filter");
    expect(first.tasks[0]).toMatchObject({ status: "fail", points: 0, message: "`df` is not defined when the notebook runs from the top. Did you delete a cell?" });

    await labsApi.writeFile(sessionId, "spam.ipynb", nb(DONE));
    const second = await labsApi.selfCheck("asm-spam-filter");
    expect(second.selfChecksUsed).toBe(2);
    expect(second.tasks.map((t) => [t.status, t.points])).toEqual([["pass", 10], ["pass", 10], ["pass", 10], ["pass", 20]]);
    expect(second.tasks[3].metric).toEqual({ name: "F1", value: 1, target: 0.9 });
    expect(machineFor(sessionId)!.fs.exists(`${HOME}/predictions.csv`)).toBe(true);

    const result = await labsApi.submit("asm-spam-filter");
    expect([result.score, result.totalPoints]).toEqual([50, 50]);
  });

  it("gives partial metric points in the result, and one check at a time", async () => {
    python();
    const sessionId = await start();
    const truth = smsTestLabels();
    let wrong = 1;
    while (Math.round((scorePredictions(predictions(wrong), truth, "f1") as number) * 100) / 100 >= 0.9) wrong += 1;
    await labsApi.writeFile(sessionId, "spam.ipynb", nb(["nap", ...DONE.slice(0, 4), `predict ${wrong}`]));
    const [a, b] = await Promise.all([labsApi.selfCheck("asm-spam-filter"), codeOf(labsApi.selfCheck("asm-spam-filter"))]);
    expect(b).toBe("CONFLICT");
    const t4 = a.tasks[3];
    expect(t4.status).toBe("fail");
    expect(t4.points).toBe(Math.round(20 * ((t4.metric!.value - 0.8) / 0.1)));
    const result = await labsApi.submit("asm-spam-filter");
    expect(result.score).toBe(30 + t4.points);
    expect(result.tasks[3].metric).toEqual(t4.metric);
  });

  it("notebook-assessment-38min: 2 of 4 passed at the first check, 38 minutes left, tasks 1 and 2 in the notebook", async () => {
    setPreset("notebook-assessment-38min");
    const a = await labsApi.assessment("asm-spam-filter");
    expect(a.state).toBe("in_progress");
    expect(a.selfChecksUsed).toBe(1);
    expect(a.lastCheck!.map((t) => t.status)).toEqual(["pass", "pass", "not_checked", "not_checked"]);
    const s = await labsApi.session(a.sessionId!);
    expect(Math.round((Date.parse(s.deadlineAt!) - Date.parse(a.serverNow!)) / 60_000)).toBe(38);
    const text = await labsApi.readFile(s.sessionId, "spam.ipynb");
    expect(text).toContain("drop_duplicates()");
    expect(text).toContain('"balance"');
  });
});
