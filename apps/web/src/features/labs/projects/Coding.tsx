import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { editor } from "monaco-editor";
import { ChevronLeft, CircleCheck, Play, Search, Send } from "lucide-react";
import { Badge, Button } from "@/components/ui";
import { fetchApi } from "@/lib/api";
import { MonacoEditor, EDITOR_OPTIONS } from "../components/workspace/monaco";
import { ext, language, message, source, type Entry, type Project } from "./model";
import { operate } from "./workspaces";
import s from "./studio.module.css";

export type Card = {
  id: string; title: string; difficulty: "Easy" | "Medium" | "Hard"; topics: string[]; languages: string[]; batch: string | null; status: string;
  attempts?: number; solved?: boolean | number; mine?: boolean; tests?: number;
};
export type Test = { stdin: string; expected: string; note?: string };
export type Page = Card & {
  body: { description: string; input: string; output: string; constraints: string; starters: Record<string, string> };
  samples: Test[]; hidden: number | Test[]; time_ms: number; memory_mb: number;
};
export type Outcome = { number: number; verdict: string; input?: string | null; expected?: string | null; output?: string; error?: string; ms?: number; kb?: number; hidden: boolean };
export type Verdict = { verdict: string; message?: string; results: Outcome[]; passed?: number; total?: number };
type Attempt = Verdict & { id: string; language: string; source: string; ms: number | null; kb: number | null; when: number };
export const problemPath = "/virtual-labs/problems";
export const post = <T,>(path: string, body: object, method = "POST") => fetchApi<T>(problemPath + path, { method, body: JSON.stringify(body) });

const endings: Record<string, string> = { Python: "py", Java: "java", C: "c", "C++": "cpp", JavaScript: "js" };
const slug = (title: string) => title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "problem";
const languageOf = (path: string) => Object.keys(endings).find((l) => endings[l] === ext(path));
const mb = (kb: number) => (kb / 1024).toFixed(1) + " MB";
export const tone = (d: string) => (d === "Easy" ? "success" : d === "Medium" ? "warning" : "danger") as "success" | "warning" | "danger";

/** What a judged run found. Hidden tests show only their verdict. */
export function Report({ result }: { result: Verdict }) {
  const good = ["Accepted", "Finished"].includes(result.verdict);
  return (
    <div className="space-y-2" role="status" aria-label="Result">
      <p className="flex flex-wrap items-center gap-2 font-sans">
        <Badge tone={good ? "success" : "danger"}>{result.verdict}</Badge>
        {result.total != null && result.verdict !== "Finished" && <span>{result.passed} of {result.total} tests passed</span>}
      </p>
      {result.message && <pre className="whitespace-pre-wrap">{result.message}</pre>}
      {result.results.map((r) => (
        <div key={r.number} className="border-t border-slate-400/30 pt-2">
          <p className="font-sans">
            {r.number > 0 && (r.hidden ? "Hidden test " : "Test ") + r.number + " · "}{r.verdict}
            {r.ms != null && " · " + r.ms + " ms"}{r.kb != null && " · " + mb(r.kb)}
          </p>
          {!r.hidden && (
            <div className="grid gap-x-4 gap-y-1 sm:grid-cols-3">
              {([["Input", r.input], ["Expected", r.expected], ["Output", r.output], ["Messages", r.error]] as const).map(([name, text]) =>
                text ? <div key={name} className="min-w-0"><span className="font-sans opacity-70">{name}</span><pre className="max-h-40 overflow-auto whitespace-pre-wrap break-words">{text}</pre></div> : null)}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

export function Statement({ page }: { page: Page }) {
  const { body } = page;
  return (
    <div className="space-y-3">
      <h2 className="text-heading font-semibold">{page.title} · {page.difficulty}</h2>
      <p className="opacity-80">{page.topics.join(" · ")}</p>
      {([["", body.description], ["Input", body.input], ["Output", body.output], ["Constraints", body.constraints]] as const).map(([name, text]) =>
        text ? <div key={name || "text"}>{name && <h3 className="font-semibold">{name}</h3>}<p className="whitespace-pre-wrap">{text}</p></div> : null)}
      <p className="opacity-80">Time limit {page.time_ms / 1000} s (twice that for Python, Java and JavaScript) · Memory limit {page.memory_mb} MB</p>
      {page.samples.map((t, i) => (
        <div key={i}>
          <h3 className="font-semibold">Example {i + 1}</h3>
          <div className="grid grid-cols-2 gap-2 font-mono">
            <pre className="overflow-auto whitespace-pre-wrap rounded-tile border border-slate-400/30 p-2">{t.stdin}</pre>
            <pre className="overflow-auto whitespace-pre-wrap rounded-tile border border-slate-400/30 p-2">{t.expected}</pre>
          </div>
          {t.note && <p>{t.note}</p>}
        </div>
      ))}
      <p className="opacity-80">{typeof page.hidden === "number" ? page.hidden : page.hidden.length} more hidden tests run when you submit.</p>
    </div>
  );
}

type Props = { p: Project; entry: Entry; dark: boolean; change: (path: string, text: string) => void; cursor: (text: string) => void; add: (f: Entry) => void };
export default function Coding({ p, entry, dark, change, cursor, add }: Props) {
  const ref = useRef<editor.IStandaloneCodeEditor | null>(null);
  const [cards, setCards] = useState<Card[]>();
  const [page, setPage] = useState<Page>();
  const [attempts, setAttempts] = useState<Attempt[]>([]);
  const [side, setSide] = useState<"Problems" | "Problem" | "Submissions">("Problem");
  const [bottom, setBottom] = useState<"Result" | "Custom input">("Result");
  const [result, setResult] = useState<Verdict>();
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [level, setLevel] = useState("");
  const [topic, setTopic] = useState("");
  const lang = languageOf(entry.path);
  // A solution belongs to a problem through its file name, so it can be found again in every browser.
  const stem = entry.path.split("/").at(-1)!.replace(/\.[^.]*$/, "");
  const card = useMemo(() => cards?.find((c) => slug(c.title) === stem), [cards, stem]);
  const load = useCallback(() => fetchApi<{ problems: Card[] }>(problemPath).then((r) => { setCards(r.problems); setError(""); }, (e) => setError(message(e))), []);
  useEffect(() => { void load(); }, [load]);
  const key = card?.id;
  const history = useCallback((id: string) => fetchApi<{ attempts: Attempt[] }>(problemPath + "/" + id + "/attempts").then((r) => setAttempts(r.attempts)), []);
  useEffect(() => {
    if (!key) return;
    let live = true;
    void Promise.all([fetchApi<Page>(problemPath + "/" + key), history(key)]).then(([next]) => { if (live) setPage(next); }, (e) => { if (live) setError(message(e)); });
    return () => { live = false; };
  }, [key, history]);
  const shown = page && page.id === key ? page : undefined;

  async function open(id: string, tech = lang ?? p.tech) {
    try {
      const next = await fetchApi<Page>(problemPath + "/" + id);
      const use = next.languages.includes(tech) ? tech : next.languages[0];
      setPage(next);
      setSide("Problem");
      setResult(undefined);
      add({ path: slug(next.title) + "." + endings[use], text: next.body.starters[use] ?? "" });
    } catch (e) { setError(message(e)); }
  }
  async function act(kind: "Run" | "Examples" | "Submit") {
    if (busy) return;
    setBusy(kind);
    setError("");
    setResult(undefined);
    setBottom("Result");
    const code = { language: lang ?? "", source: entry.text };
    try {
      if (key && kind === "Submit") {
        setResult(await post<Verdict>("/" + key + "/submit", code));
        void Promise.all([history(key), load()]).catch(() => {});
      } else if (key) setResult(await post<Verdict>("/" + key + "/run", kind === "Run" ? { ...code, stdin: input } : code));
      else {
        const answer = await operate<{ text: string; duration: number; error?: boolean }>("practice", p.id, { ...code, stdin: input });
        setResult({ verdict: answer.error ? "Runtime error" : "Finished", results: [{ number: 0, verdict: answer.error ? "Stopped" : "Output", output: answer.text, ms: answer.duration, hidden: false }] });
      }
    } catch (e) { setError(message(e)); } finally { setBusy(""); }
  }
  const run = useRef(act);
  useEffect(() => { run.current = act; });
  const topics = [...new Set(cards?.flatMap((c) => c.topics))].sort();
  const rows = cards?.filter((c) => c.title.toLowerCase().includes(query.trim().toLowerCase()) && (!level || c.difficulty === level) && (!topic || c.topics.includes(topic)));
  const view = shown || side === "Problems" ? side : "Problems";
  return (
    <div className="flex min-h-0 flex-1 max-md:flex-col">
      <aside className="flex w-[340px] shrink-0 flex-col border-r border-slate-400/30 max-md:h-64 max-md:w-full" aria-label="Coding problems">
        <div className={s.strip}>
          {view !== "Problems" && <button className={s.tool} title="All problems" onClick={() => setSide("Problems")}><ChevronLeft size={15} />Problems</button>}
          {shown && (["Problem", "Submissions"] as const).map((t) => <button key={t} className={s.tool} aria-pressed={view === t} onClick={() => setSide(t)}>{t}</button>)}
          {view === "Problems" && <b className="px-1">Problems{cards && " · " + cards.filter((c) => c.solved).length + " of " + cards.length + " solved"}</b>}
        </div>
        <div className="min-h-0 flex-1 overflow-auto p-3">
          {view === "Problems" ? (
            <div className="space-y-2">
              <label className="flex items-center gap-1"><Search size={14} /><input className={s.field + " w-full"} aria-label="Search problems" placeholder="Search" value={query} onChange={(e) => setQuery(e.target.value)} /></label>
              <div className="flex gap-2">
                <select className={s.field + " flex-1"} aria-label="Difficulty" value={level} onChange={(e) => setLevel(e.target.value)}><option value="">All levels</option>{["Easy", "Medium", "Hard"].map((d) => <option key={d}>{d}</option>)}</select>
                <select className={s.field + " flex-1"} aria-label="Topic" value={topic} onChange={(e) => setTopic(e.target.value)}><option value="">All topics</option>{topics.map((t) => <option key={t}>{t}</option>)}</select>
              </div>
              {!cards && !error && <p>Loading problems…</p>}
              <ul className="space-y-1">
                {rows?.map((c) => (
                  <li key={c.id}>
                    <button className="flex w-full items-center gap-2 rounded-tile border border-slate-400/30 px-2 py-1.5 text-left hover:border-brand" onClick={() => void open(c.id)}>
                      <span className="min-w-0 flex-1"><span className="block truncate font-medium">{c.title}</span><span className="block truncate text-caption opacity-70">{c.topics.join(" · ")}{c.attempts ? " · " + c.attempts + " submitted" : ""}</span></span>
                      {c.solved && <CircleCheck size={16} className="text-success" aria-label="Solved" />}
                      <Badge tone={tone(c.difficulty)}>{c.difficulty}</Badge>
                    </button>
                  </li>
                ))}
              </ul>
              {rows && !rows.length && <p>No problem matches.</p>}
            </div>
          ) : view === "Submissions" ? (
            <ul className="space-y-2">
              {!attempts.length && <li>No submissions yet.</li>}
              {attempts.map((a) => (
                <li key={a.id} className="rounded-tile border border-slate-400/30 p-2">
                  <p><b>{a.verdict}</b> · {a.passed} of {a.total}</p>
                  <p className="text-caption opacity-70">{new Date(a.when).toLocaleString("en-GB")} · {a.language}{a.ms != null && " · " + a.ms + " ms"}{a.kb != null && " · " + mb(a.kb)}</p>
                  <button className={s.tool} onClick={() => { setResult(a); setBottom("Result"); }}>Show result</button>
                  <button className={s.tool} onClick={() => add({ path: slug(shown!.title) + "-" + a.id.slice(-4) + "." + endings[a.language], text: a.source })}>Open code</button>
                </li>
              ))}
            </ul>
          ) : shown && <Statement page={shown} />}
        </div>
      </aside>
      <div className={s.section}>
        <div className={s.strip}>
          <Button size="sm" variant="secondary" disabled={!lang || !!busy} onClick={() => void act("Run")}><Play size={13} />{busy === "Run" ? "Running…" : "Run"}</Button>
          {shown && <Button size="sm" variant="secondary" disabled={!lang || !!busy} onClick={() => void act("Examples")}>{busy === "Examples" ? "Running…" : "Run examples"}</Button>}
          {shown && <Button size="sm" disabled={!lang || !!busy} onClick={() => void act("Submit")}><Send size={13} />{busy === "Submit" ? "Checking…" : "Submit"}</Button>}
          <select className={s.field} aria-label="Coding language" value={lang ?? ""} onChange={(e) => { if (shown) void open(shown.id, e.target.value); else add(source(e.target.value)); }}>
            {!lang && <option value="" />}
            {(shown?.languages ?? p.lab.tech).map((t) => <option key={t}>{t}</option>)}
          </select>
          {!shown && cards && <span className="opacity-70">Free practice. Choose a problem on the left to submit a solution.</span>}
        </div>
        <div className="min-h-24 flex-1">
          <MonacoEditor
            key={entry.path}
            language={language[ext(entry.path)] ?? "plaintext"}
            theme={dark ? "vs-dark" : "light"}
            value={entry.text}
            options={{ ...EDITOR_OPTIONS, ariaLabel: "Editor " + entry.path, wordWrap: "on", padding: { top: 12 }, fixedOverflowWidgets: true }}
            onChange={(v) => change(entry.path, v ?? "")}
            onMount={(ed, m) => {
              ref.current = ed;
              ed.onDidChangeCursorPosition((e) => cursor("Ln " + e.position.lineNumber + ", Col " + e.position.column));
              ed.addCommand(m.KeyMod.CtrlCmd | m.KeyCode.Enter, () => void run.current("Run"));
            }}
          />
        </div>
        <div className={s.bottom}>
          <div className={s.strip}>
            {(["Result", "Custom input"] as const).map((t) => <button key={t} className={s.tool} aria-pressed={bottom === t} onClick={() => setBottom(t)}>{t}</button>)}
          </div>
          <div className="flex-1 overflow-auto p-3 font-mono">
            {error && <p role="alert" className="whitespace-pre-wrap font-sans text-danger">{error}</p>}
            {bottom === "Custom input" ? (
              <textarea aria-label="Custom input" className={s.field + " h-full w-full resize-none"} placeholder="What the program reads with Run" value={input} onChange={(e) => setInput(e.target.value)} maxLength={10000} />
            ) : busy ? <p role="status">Running…</p> : result ? <Report result={result} /> : <p className="font-sans opacity-70">Run sends your custom input to the program. Submit checks it with every test.</p>}
          </div>
        </div>
      </div>
    </div>
  );
}
