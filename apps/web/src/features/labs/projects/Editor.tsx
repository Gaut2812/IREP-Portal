import { useEffect, useMemo, useRef, useState } from "react";
import type { editor } from "monaco-editor";
import { Monitor, Smartphone, Tablet, RotateCw, Maximize, X } from "lucide-react";
import { MonacoEditor, EDITOR_OPTIONS } from "../components/workspace/monaco";
import { ext, language, source, type Entry, type Project } from "./model";
import { csv, download } from "./storage";
import createDOMPurify from "dompurify";
import { DataTable, DataView } from "./DataView";
import { operate, demoMode } from "./workspaces";
import type { Result } from "./runtime";
import type { Engine } from "./useRuntime";
import s from "./studio.module.css";

function Preview({ files, close }: { files: Entry[]; close: () => void }) {
  const [width, setWidth] = useState(1200);
  const [zoom, setZoom] = useState(false);
  const [revision, refresh] = useState(0);
  const [snapshot, setSnapshot] = useState(files);
  useEffect(() => {
    const timer = setTimeout(() => setSnapshot(files), 450);
    return () => clearTimeout(timer);
  }, [files]);
  const src = useMemo(() => {
    const raw =
      snapshot.find((f) => f.path === "index.html")?.text ??
      snapshot.find((f) => ext(f.path) === "html")?.text ??
      "Add index.html to preview.";
    const html = createDOMPurify(window).sanitize(raw, {
      USE_PROFILES: { html: true },
      FORBID_TAGS: ["meta", "base", "form", "iframe", "object", "embed", "link", "script", "noscript"],
      FORBID_ATTR: ["href", "action", "formaction", "srcset", "src", "target", "ping"],
    });
    const css = snapshot
      .filter((f) => ext(f.path) === "css")
      .map((f) => f.text)
      .join("\n");
    // Allow only a small static document. Never grant script, same-origin, form or navigation privileges.
    return (
      '<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src &apos;none&apos;; style-src &apos;unsafe-inline&apos;; img-src data:; base-uri &apos;none&apos;; form-action &apos;none&apos;"><style>' +
      css.replace(/<\/style/gi, "") +
      "</style>" +
      html
    );
  }, [snapshot]);
  return (
    <aside className={zoom ? "fixed inset-0 z-20 flex flex-col bg-slate-200" : s.preview}>
      <div className={s.strip}>
        {(
          [
            [Monitor, 1200, "Desktop"],
            [Tablet, 768, "Tablet"],
            [Smartphone, 375, "Mobile"],
          ] as const
        ).map(([Icon, n, label]) => (
          <button key={n} title={label} className={s.tool} aria-pressed={width === n} onClick={() => setWidth(n)}>
            <Icon size={16} />
          </button>
        ))}
        <button
          title="Refresh preview"
          className={s.tool}
          onClick={() => {
            setSnapshot(files);
            refresh(revision + 1);
          }}
        >
          <RotateCw size={15} />
        </button>
        <button title="Expand preview" className={s.tool} onClick={() => setZoom(!zoom)}>
          <Maximize size={15} />
        </button>
        <button title="Close preview" className={s.tool} onClick={close}>
          <X size={15} />
        </button>
      </div>
      <p className="p-2 text-caption">irep://preview/index.html · {width}px · Static HTML & CSS · Scripts off</p>
      <div className="overflow-auto flex-1">
        <iframe
          key={revision}
          title="Application preview"
          sandbox=""
          referrerPolicy="no-referrer"
          className="h-full mx-auto bg-white"
          style={{ width }}
          srcDoc={src}
        />
      </div>
    </aside>
  );
}
type Props = {
  p: Project;
  entry: Entry;
  engine: Engine;
  change: (path: string, value: string) => void;
  dark: boolean;
  preview: boolean;
  toggle: () => void;
  database: string;
  cursor: (value: string) => void;
  add: (f: Entry) => void;
};
export default function Editor({ p, entry, engine, change, dark, preview, toggle, database, cursor, add }: Props) {
  const ref = useRef<editor.IStandaloneCodeEditor | null>(null);
  const sql = p.mode === "SQL Workspace";
  const dsa = p.mode === "Coding Workspace";
  const [split, setSplit] = useState("");
  const [bottom, setBottom] = useState(p.mode === "Terminal Workspace" ? "Terminal" : sql ? "Results" : "Output");
  const [input, setInput] = useState("");
  const [commands, setCommands] = useState<string[]>([]);
  const [command, setCommand] = useState("");
  const [queries, setQueries] = useState<string[]>([]);
  const [issues, setIssues] = useState<string[]>([]);
  const [inspect, setInspect] = useState(["csv", "json", "txt"].includes(ext(entry.path)));
  const [problem, setProblem] = useState(dsa);
  const [submitted, setSubmitted] = useState("");
  const demo = demoMode();
  const [actual, setActual] = useState<Result>();
  const [running, setRunning] = useState(false);
  const result = demo ? engine.result : actual;
  const second = p.files.find((f) => f.path === split);
  const binary = !!entry.data;
  function mounted(ed: editor.IStandaloneCodeEditor, m: typeof import("monaco-editor"), primary: boolean) {
    if (primary) ref.current = ed;
    ed.onDidChangeCursorPosition((e) => cursor("Ln " + e.position.lineNumber + ", Col " + e.position.column));
    if (primary) ed.addCommand(m.KeyMod.CtrlCmd | m.KeyCode.Enter, () => runRef.current(false));
  }
  const editorFor = (f: Entry, primary: boolean) => (
    <MonacoEditor
      key={f.path}
      language={language[ext(f.path)] ?? "plaintext"}
      theme={dark ? "vs-dark" : "light"}
      value={f.text}
      options={{
        ...EDITOR_OPTIONS,
        ariaLabel: "Editor " + f.path,
        wordWrap: "on",
        padding: { top: 12 },
        fixedOverflowWidgets: true,
      }}
      onChange={(v) => change(f.path, v ?? "")}
      onValidate={(markers) => {
        if (primary) setIssues(markers.map((m) => "Line " + m.startLineNumber + " · " + m.message));
      }}
      onMount={(ed, m) => mounted(ed, m, primary)}
    />
  );
  async function run(selected: boolean, test = false) {
    const editor = ref.current;
    const selection = editor?.getSelection();
    const text = selected && selection ? (editor?.getModel()?.getValueInRange(selection) ?? "") : entry.text;
    setBottom(sql ? "Results" : test ? "Test cases" : "Output");
    if (!demo) {
      const lang = sql ? "SQL" : (p.lab.tech.find((t) => source(t).path === entry.path) ?? p.tech);
      const execute = (stdin: string) =>
        operate<Result>("practice", p.id, { source: text, language: lang, stdin });
      setRunning(true);
      try {
        if (test) {
          setSubmitted("Running…");
          const lines = [];
          for (const [sample, expected] of [
            ["2 7 11\\n9", "[0,1]"],
            ["3 1\\n8", "[]"],
          ]) {
            const answer = await execute(sample.replace("\\n", "\n"));
            lines.push(
              (!answer.error && answer.text.replace(/\s/g, "") === expected ? "Passed" : "Failed") +
                " · " +
                answer.text,
            );
          }
          setSubmitted(lines.join("\n"));
        } else {
          const answer = await execute(input);
          setActual(answer);
          if (sql) setQueries((q) => [text, ...q].slice(0, 50));
        }
      } catch (e) {
        const error = String(e);
        setSubmitted(error);
        setActual({ text: error, duration: 0, error: true });
      } finally {
        setRunning(false);
      }
      return;
    }
    const response = await engine.execute({
      kind: sql ? "query" : test ? "test" : "code",
      source: text,
      input,
      database,
    });
    if (response && sql) setQueries((q) => [text, ...q].slice(0, 50));
    if (test && response) setSubmitted(response.text);
  }
  const runRef = useRef(run);
  useEffect(() => {
    runRef.current = run;
  });
  async function terminal() {
    const line = command;
    setCommand("");
    if (line === "clear") {
      setCommands([]);
      return;
    }
    const r = await engine.execute({ kind: "terminal", source: line, files: p.files.map((f) => f.path) });
    if (r) setCommands((c) => [...c, "$ " + line, r.text].slice(-200));
  }
  const tabs = sql
    ? ["Results", "Query history", "Problems"]
    : !demo
      ? ["Output", "Problems", "Test cases"]
      : ["Terminal", "Output", "Problems", "Debug console", "Logs", ...(dsa ? ["Test cases"] : [])];
  return (
    <div className="flex min-h-0 flex-1">
      <div className={s.section}>
        <div className={s.strip}>
          {!binary && (
            <button className={s.tool} onClick={() => run(false)}>
              ▶ {sql ? "Run query" : "Run"}
            </button>
          )}
          {sql && (
            <>
              <button className={s.tool} onClick={() => run(true)}>
                Run selected
              </button>
              <button className={s.tool} onClick={() => change(entry.path, formatSQL(entry.text))}>
                Format query
              </button>
              <button
                className={s.tool}
                onClick={() =>
                  add({ path: "query-" + (p.files.length + 1) + ".sql", text: "SELECT * FROM " + database + ";" })
                }
              >
                + Query
              </button>
            </>
          )}
          {dsa && (
            <>
              <button className={s.tool} onClick={() => setProblem(!problem)}>
                Problem
              </button>
              <select
                className={s.field}
                aria-label="Coding language"
                value={p.lab.tech.find((t) => source(t).path === entry.path) ?? p.tech}
                onChange={(e) => add(source(e.target.value))}
              >
                {p.lab.tech.map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </select>
              <button className={s.tool} onClick={() => run(false, true)}>
                Submit tests
              </button>
            </>
          )}
          {!binary && (
            <>
              <button className={s.tool} onClick={() => setInspect(!inspect)}>
                {inspect ? "Edit" : "View data"}
              </button>
              {!inspect && (
                <button
                  className={s.tool}
                  onClick={() => ref.current?.trigger("toolbar", "editor.action.startFindReplaceAction", null)}
                >
                  Replace
                </button>
              )}
              <select
                className={s.field + " max-w-36"}
                aria-label="Split editor"
                value={split}
                onChange={(e) => setSplit(e.target.value)}
              >
                <option value="">Split editor</option>
                {p.files
                  .filter((f) => !f.data && !f.folder && ext(f.path) !== "ipynb" && f.path !== entry.path)
                  .map((f) => (
                    <option key={f.path}>{f.path}</option>
                  ))}
              </select>
            </>
          )}
          {p.mode === "Full Stack IDE" && (
            <button className={s.tool} aria-pressed={preview} onClick={toggle}>
              Preview
            </button>
          )}
        </div>
        {dsa && problem && (
          <div className="p-3 border-b border-slate-400/30">
            <b>Pair sum · Easy</b>
            <p>
              Given a list of integers and a target, return two distinct indices whose values sum to the target.
              Return an empty list if none exist.{" "}
              {!demo &&
                "Read space-separated numbers on line one and the target on line two. Print a JSON array of zero-based indices."}
            </p>
          </div>
        )}
        <div className="flex min-h-24 flex-1 overflow-auto">
          <div className="min-w-0 flex-1 overflow-auto">
            {binary || inspect ? <DataView entry={entry} /> : editorFor(entry, true)}
          </div>
          {second && second.path !== entry.path && (
            <div className="flex-1 min-w-0 border-l border-slate-400/30">{editorFor(second, false)}</div>
          )}
        </div>
        <div className={bottom ? s.bottom : ""}>
          <div className={s.strip}>
            {tabs.map((t) => (
              <button
                key={t}
                className={s.tool}
                aria-pressed={bottom === t}
                onClick={() => setBottom(bottom === t ? "" : t)}
              >
                {t}
              </button>
            ))}
          </div>
          {bottom && (
            <div className="flex-1 overflow-auto p-3 font-mono">
              {bottom === "Terminal" ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void terminal();
                  }}
                >
                  <pre className="whitespace-pre-wrap">
                    Simulation · Type help for commands.{"\n" + commands.join("\n")}
                  </pre>
                  <label className="flex items-center gap-2">
                    <span className="text-action">$</span>
                    <input
                      aria-label="Terminal input"
                      className={s.field + " flex-1"}
                      value={command}
                      onChange={(e) => setCommand(e.target.value)}
                    />
                  </label>
                </form>
              ) : bottom === "Problems" ? (
                <pre className="whitespace-pre-wrap">{issues.join("\n") || "No editor diagnostics."}</pre>
              ) : bottom === "Logs" || bottom === "Debug console" ? (
                <pre>{[engine.session.phase, ...engine.history].join("\n")}</pre>
              ) : bottom === "Query history" ? (
                queries.length ? (
                  queries.map((q, i) => (
                    <button key={i} className={s.tool + " block"} onClick={() => change(entry.path, q)}>
                      {q}
                    </button>
                  ))
                ) : (
                  "No queries yet."
                )
              ) : bottom === "Test cases" ? (
                <pre>{"[2,7,11], 9 → [0,1]\n[3,1], 8 → []\n" + submitted}</pre>
              ) : (
                <>
                  {!sql && (
                    <input
                      className={s.field + " w-full mb-2"}
                      placeholder="Custom input"
                      value={input}
                      onChange={(e) => setInput(e.target.value)}
                    />
                  )}
                  <pre role="status" className={"whitespace-pre-wrap " + (result?.error ? "text-red-500" : "")}>
                    {running
                      ? "Running…"
                      : engine.session.phase === "Running"
                        ? "Simulating…"
                        : result
                          ? result.text + " · " + result.duration + " ms"
                          : demo
                            ? "Connect and run to see demo output."
                            : "Run to see CPU results."}
                  </pre>
                  {sql && result?.rows && (
                    <>
                      <button className={s.tool} onClick={() => download("results.csv", csv(result.rows!))}>
                        Export CSV
                      </button>
                      <DataTable rows={result.rows} />
                    </>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      </div>
      {preview && <Preview files={p.files} close={toggle} />}
    </div>
  );
}

export function formatSQL(text: string) {
  return text
    .replace(
      /'(?:''|[^'])*'|"(?:""|[^"])*"|--[^\n]*|\/\*[\s\S]*?\*\/|\b(select|from|where|order by|group by|limit|join|having|and|or|as)\b/gi,
      (token, keyword) =>
        keyword
          ? (/^(from|where|order by|group by|limit|join|having)$/i.test(token) ? "\n" : "") + token.toUpperCase()
          : token,
    )
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{2,}/g, "\n")
    .trim();
}
