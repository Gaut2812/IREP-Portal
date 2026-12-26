"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Badge, Button, Field, Input, Select } from "@/components/ui";
import { fetchApi } from "@/lib/api";
import { Report, Statement, post, problemPath, tone, type Card, type Page, type Test, type Verdict } from "./Coding";
import { message } from "./model";
import type { Batch } from "./services";

const box = "space-y-4 rounded-card border border-line bg-surface p-5";
const area = "w-full rounded-tile border border-line p-2 text-body";
const code = area + " font-mono text-label";
const languages = ["Python", "Java", "C", "C++", "JavaScript"];
const blank: Test = { stdin: "", expected: "" };
type Best = { student: string; name: string; attempts: number; best: Verdict & { language: string; when: number } | null };
type Draft = {
  id?: string; batch: string; title: string; difficulty: Card["difficulty"]; topics: string; body: Page["body"]; samples: Test[]; hidden: Test[];
  languages: string[]; time_ms: number; memory_mb: number; status: string;
};
const fresh = (batch: string): Draft => ({
  batch, title: "", difficulty: "Easy", topics: "", body: { description: "", input: "", output: "", constraints: "", starters: {} },
  samples: [blank], hidden: [blank], languages, time_ms: 2000, memory_mb: 256, status: "draft",
});

/** Coding problems of a trainer: write, try against every test, publish, and see who solved them. */
export default function Problems() {
  const [batches, setBatches] = useState<Batch[]>([]);
  const [cards, setCards] = useState<Card[]>();
  const [draft, setDraft] = useState<Draft>();
  const [look, setLook] = useState<Page>();
  const [results, setResults] = useState<{ card: Card; rows: Best[] }>();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(async () => {
    const [b, p] = await Promise.all([fetchApi<{ batches: Batch[] }>("/trainer/batches"), fetchApi<{ problems: Card[] }>(problemPath)]);
    setBatches(b.batches);
    setCards(p.problems);
  }, []);
  useEffect(() => {
    Promise.resolve().then(refresh).catch((e) => setError(message(e)));
  }, [refresh]);
  async function act(work: () => Promise<string | void>) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      setNotice((await work()) ?? "");
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  const get = (id: string) => fetchApi<Page>(problemPath + "/" + id);
  const edit = (card: Card) => act(async () => {
    const page = await get(card.id);
    setLook(undefined);
    setResults(undefined);
    setDraft({ ...page, batch: page.batch ?? "", topics: page.topics.join(", "), hidden: page.hidden as Test[] });
  });
  const name = (id: string | null) => (id ? (batches.find((b) => b.id === id)?.name ?? "Another batch") : "Every batch");
  return (
    <section className="mx-auto max-w-7xl space-y-5 text-body text-ink">
      <div className="flex flex-wrap items-center gap-3">
        <Link className="text-brand" href="/trainer/labs">← Lab board</Link>
        <Link className="text-brand" href="/trainer/labs/assignments">Assignments</Link>
        <Button className="ml-auto" disabled={!batches.length || busy} onClick={() => { setDraft(fresh(batches[0].id)); setLook(undefined); setResults(undefined); }}>New problem</Button>
      </div>
      {error && <p role="alert" className="rounded-card bg-danger-soft p-3 text-danger">{error}</p>}
      {notice && <p role="status" className="rounded-card bg-success-soft p-3 text-success">{notice}</p>}
      {draft && <Editor key={draft.id ?? "new"} first={draft} batches={batches} busy={busy} act={act} close={() => setDraft(undefined)} refresh={refresh} />}
      {look && <article className={box}><Button size="sm" variant="secondary" onClick={() => setLook(undefined)}>Close</Button><Statement page={look} /></article>}
      {results && (
        <article className={box} data-testid="results">
          <div className="flex"><h2 className="mr-auto text-heading font-semibold">{results.card.title} · results</h2><Button size="sm" variant="secondary" onClick={() => setResults(undefined)}>Close</Button></div>
          {!results.rows.length && <p>Nobody in your batches has submitted a solution yet.</p>}
          <ul className="divide-y divide-line-soft">{results.rows.map((r) => (
            <li key={r.student} className="flex flex-wrap items-center gap-3 py-2"><b className="mr-auto font-medium">{r.name}</b>{r.attempts} submissions
              {r.best && <><Badge tone={r.best.verdict === "Accepted" ? "success" : "warning"}>{r.best.verdict}</Badge>{r.best.passed} of {r.best.total} tests · {r.best.language}</>}</li>
          ))}</ul>
        </article>
      )}
      {!cards && !error && <div aria-busy className="h-36 animate-pulse rounded-card bg-surface" />}
      {cards && (
        <div className="overflow-x-auto rounded-card border border-line bg-surface">
          <table className="w-full text-left">
            <thead className="bg-surface-2 text-label text-muted"><tr>{["Problem", "Topics", "For", "State", "Solved by", "Actions"].map((h) => <th key={h} className="px-3 py-2 font-medium">{h}</th>)}</tr></thead>
            <tbody className="divide-y divide-line-soft">{cards.map((c) => (
              <tr key={c.id} data-testid={"problem-" + c.id}>
                <td className="px-3 py-2"><b className="font-medium">{c.title}</b> <Badge tone={tone(c.difficulty)}>{c.difficulty}</Badge></td>
                <td className="px-3 py-2">{c.topics.join(", ")}</td><td className="px-3 py-2">{name(c.batch)}</td>
                <td className="px-3 py-2"><Badge tone={c.status === "published" ? "success" : "neutral"}>{c.status === "published" ? "Published" : "Draft"}</Badge></td>
                <td className="px-3 py-2">{Number(c.solved ?? 0)} students</td>
                <td className="px-3 py-2"><div className="flex flex-wrap gap-1">
                  <Button size="sm" variant="ghost" disabled={busy} onClick={() => act(async () => { const page = await get(c.id); setDraft(undefined); setResults(undefined); setLook(page); })}>View</Button>
                  <Button size="sm" variant="ghost" disabled={busy} onClick={() => act(async () => { const { students } = await fetchApi<{ students: Best[] }>(problemPath + "/" + c.id + "/results"); setLook(undefined); setDraft(undefined); setResults({ card: c, rows: students }); })}>Results</Button>
                  {c.mine && <><Button size="sm" variant="ghost" disabled={busy} onClick={() => void edit(c)}>Edit</Button>
                    <Button size="sm" variant="ghost" disabled={busy} onClick={() => confirm(`Remove “${c.title}”? If students have submitted, it is archived and their history stays.`) && act(async () => { const { status } = await post<{ status: string }>("/" + c.id, {}, "DELETE"); setDraft(undefined); await refresh(); return status === "archived" ? "Problem archived. The submissions are kept." : "Problem deleted."; })}>Remove</Button></>}
                </div></td>
              </tr>))}</tbody>
          </table>
          {!cards.length && <p className="p-4 text-muted">No problems yet.</p>}
        </div>
      )}
    </section>
  );
}

function Tests({ label, rows, change, hint, max }: { label: string; rows: Test[]; change: (rows: Test[]) => void; hint: string; max: number }) {
  const set = (i: number, more: Partial<Test>) => change(rows.map((r, j) => (j === i ? { ...r, ...more } : r)));
  return (
    <fieldset className="space-y-2">
      <legend className="font-semibold">{label}</legend>
      <p className="text-muted">{hint}</p>
      {rows.map((t, i) => (
        <div key={i} className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
          <textarea aria-label={`${label} ${i + 1} input`} placeholder="Input" rows={3} className={code} value={t.stdin} onChange={(e) => set(i, { stdin: e.target.value })} />
          <textarea aria-label={`${label} ${i + 1} expected output`} placeholder="Expected output" rows={3} required className={code} value={t.expected} onChange={(e) => set(i, { expected: e.target.value })} />
          <Button variant="ghost" size="sm" disabled={rows.length === 1} onClick={() => change(rows.filter((_, j) => j !== i))}>Remove</Button>
        </div>
      ))}
      <Button variant="secondary" size="sm" disabled={rows.length >= max} onClick={() => change([...rows, blank])}>Add</Button>
    </fieldset>
  );
}

function Editor({ first, batches, busy, act, close, refresh }: {
  first: Draft; batches: Batch[]; busy: boolean; act: (work: () => Promise<string | void>) => Promise<void>; close: () => void; refresh: () => Promise<void>;
}) {
  const [d, setD] = useState(first);
  const [language, setLanguage] = useState(first.languages[0]);
  const [solution, setSolution] = useState("");
  const [verdict, setVerdict] = useState<Verdict>();
  const set = (more: Partial<Draft>) => { setD((old) => ({ ...old, ...more })); setVerdict(undefined); };
  const body = (more: Partial<Page["body"]>) => set({ body: { ...d.body, ...more } });
  async function save(status: string) {
    const starters = Object.fromEntries(Object.entries(d.body.starters).filter(([l, text]) => d.languages.includes(l) && text.trim()));
    const sent = { ...d, status, topics: d.topics.split(",").map((t) => t.trim()).filter(Boolean), body: { ...d.body, starters } };
    const { id } = await post<{ id: string }>(d.id ? "/" + d.id : "", sent, d.id ? "PUT" : "POST");
    setD((old) => ({ ...old, id, status }));
    await refresh();
    return id;
  }
  return (
    <form className={box} aria-label="Problem editor" onSubmit={(e) => { e.preventDefault(); void act(async () => { await save("published"); close(); return "Published. The students of the batch see the problem in DSA and Coding."; }); }}>
      <h2 className="text-heading font-semibold">{first.id ? "Edit " + first.title : "New problem"}</h2>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Title"><Input required maxLength={128} value={d.title} onChange={(e) => set({ title: e.target.value })} /></Field>
        <Field label="Batch"><Select value={d.batch} onChange={(e) => set({ batch: e.target.value })}>{batches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</Select></Field>
        <Field label="Difficulty"><Select value={d.difficulty} onChange={(e) => set({ difficulty: e.target.value as "Easy" })}>{["Easy", "Medium", "Hard"].map((v) => <option key={v}>{v}</option>)}</Select></Field>
        <Field label="Topics" hint="Separated by commas"><Input value={d.topics} onChange={(e) => set({ topics: e.target.value })} /></Field>
        <Field label="Time limit (ms)"><Input type="number" min={100} max={10000} required value={d.time_ms} onChange={(e) => set({ time_ms: Number(e.target.value) })} /></Field>
        <Field label="Memory limit (MB)"><Input type="number" min={32} max={1024} required value={d.memory_mb} onChange={(e) => set({ memory_mb: Number(e.target.value) })} /></Field>
        <div className="lg:col-span-2"><p className="text-label">Languages</p><div className="flex flex-wrap gap-3 pt-2">{languages.map((l) => (
          <label key={l} className="inline-flex items-center gap-1.5"><input type="checkbox" checked={d.languages.includes(l)} onChange={(e) => { const next = languages.filter((x) => (x === l ? e.target.checked : d.languages.includes(x))); if (next.length) { set({ languages: next }); if (!next.includes(language)) setLanguage(next[0]); } }} /> {l}</label>))}</div></div>
      </div>
      <Field label="Problem description"><textarea required maxLength={8000} rows={5} className={area} value={d.body.description} onChange={(e) => body({ description: e.target.value })} /></Field>
      <div className="grid gap-4 lg:grid-cols-3">
        {([["input", "Input format"], ["output", "Output format"], ["constraints", "Constraints"]] as const).map(([k, label]) => <Field key={k} label={label}><textarea maxLength={2000} rows={3} className={area} value={d.body[k]} onChange={(e) => body({ [k]: e.target.value })} /></Field>)}
      </div>
      <Tests label="Example" hint="Students see these and can run them." max={5} rows={d.samples} change={(samples) => set({ samples })} />
      <Tests label="Hidden test" hint="They stay on the server. A student sees only whether a test passed." max={30} rows={d.hidden} change={(hidden) => set({ hidden })} />
      <fieldset className="space-y-2">
        <legend className="font-semibold">Starter code and your solution</legend>
        <Select aria-label="Language" value={language} onChange={(e) => setLanguage(e.target.value)}>{d.languages.map((l) => <option key={l}>{l}</option>)}</Select>
        <div className="grid gap-3 lg:grid-cols-2">
          <Field label={`Starter code in ${language} (optional)`}><textarea rows={7} className={code} value={d.body.starters[language] ?? ""} onChange={(e) => body({ starters: { ...d.body.starters, [language]: e.target.value } })} /></Field>
          <Field label="Your solution" hint="To check the tests and limits. It is not stored and not shown to students."><textarea rows={7} className={code} value={solution} onChange={(e) => setSolution(e.target.value)} /></Field>
        </div>
        <Button variant="secondary" disabled={busy || !solution.trim() || !d.title.trim() || !d.body.description.trim()} onClick={() => act(async () => { const id = await save(d.status); setVerdict(await post<Verdict>("/" + id + "/try", { language, source: solution })); })}>{busy ? "Running…" : "Save and try all tests"}</Button>
        {verdict && <div className="rounded-tile bg-surface-2 p-3"><Report result={verdict} /></div>}
      </fieldset>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy}>Publish problem</Button>
        <Button variant="secondary" disabled={busy || !d.title.trim() || !d.body.description.trim()} onClick={() => act(async () => { await save("draft"); return "Saved as a draft. Students do not see it."; })}>Save draft</Button>
        <Button variant="ghost" onClick={close}>Close</Button>
      </div>
    </form>
  );
}
