"use client";

/** Screen 22 · Assessments (trainer): publish problems (24) and tests (23) to batches, read results back (L13);
 *  import from the IREP bank (46, L37). */
import React, { useCallback, useEffect, useRef, useState } from "react";
import { AppShell } from "@/components/AppShell";
import { RoleGuard } from "@/components/RoleGuard";
import { useLanguage } from "@/lib/LanguageContext";
import { ApiError, fetchApi } from "@/lib/api";
import { motion } from "motion/react";
import { Code2, Download, FilePen, Layers, ListChecks, MousePointerClick, Plus, Send, Undo2 } from "lucide-react";
import { cn } from "@/lib/cn";
import { AREA, BTN, BTN_SOFT, E_OUT, Empty, FIELD, FyCard, Kpi, Page, Pill, SectionHead, type Tone } from "@/components/trainer/fernly";
import { fromCollege, toCollegeNaive, useTrainerTimeZone, wallToInstant, zoneShort } from "@/components/trainer/timezone";
import { ConfirmDelete, DeleteButton } from "@/components/ui";

type Kind = "problem" | "test";
interface Item {
  kind: Kind; id: string; title: string; status: string; batch_ids: string[] | null; batches: "all" | string[]; due_at: string | null;
  source_id: string | null; difficulty?: string; topic?: string; trainer_notes?: string | null; questions?: number; imported?: boolean;
}
interface Results { students: { student_id: string; name: string; batch: string | null; attempts: number; result: string | null; score: string | null; done: boolean; tab_switches?: number | null; paused_min?: number | null }[]; summary: { students: number; attempted: number; done: number } }
interface Q { question_text: string; option_a: string; option_b: string; option_c: string; option_d: string; correct_option: string }

const EMPTY_P = { title: "", statement: "", constraints: "", difficulty: "Easy", topic: "", trainer_notes: "", sample_in: "", sample_out: "", hidden_in: "", hidden_out: "" };
const EMPTY_Q: Q = { question_text: "", option_a: "", option_b: "", option_c: "", option_d: "", correct_option: "A" };

export default function AssessmentsPage() {
  const { t } = useLanguage();
  const { tz } = useTrainerTimeZone();
  const [tab, setTab] = useState<"problems" | "tests" | "bank">("problems");
  const [data, setData] = useState<{ batches: { id: string; name: string }[]; problems: Item[]; tests: Item[] } | null>(null);
  const [bank, setBank] = useState<{ problems: Item[]; tests: Item[] } | null>(null);
  const [sel, setSel] = useState<Item | null>(null);
  const [results, setResults] = useState<Results | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const [due, setDue] = useState("");
  const [notes, setNotes] = useState("");
  const [creating, setCreating] = useState(false);
  const [pf, setPf] = useState(EMPTY_P);
  const [tf, setTf] = useState({ title: "", duration_min: "15", questions: [{ ...EMPTY_Q }] });
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmDel, setConfirmDel] = useState(false);

  const load = useCallback(async () => {
    try {
      setData(await fetchApi("/trainer/assessments"));
    } catch (e) {
      setError(e instanceof ApiError ? e.detail : t("assess.load_failed"));
    }
  }, [t]);
  useEffect(() => { load(); }, [load]);

  // Deep links from the trainer dashboard: ?tab=tests&new=1 opens the create form,
  // ?problem=<id> (or ?test=<id>) opens that item's results. Read once, after the list loads.
  const deepLinked = useRef(false);
  useEffect(() => {
    if (!data || deepLinked.current) return;
    deepLinked.current = true;
    const q = new URLSearchParams(window.location.search);
    const wantTab = q.get("tab");
    if (wantTab === "problems" || wantTab === "tests" || wantTab === "bank") setTab(wantTab);
    if (q.get("new") === "1" && wantTab !== "bank") { setCreating(true); setSel(null); return; }
    const problemId = q.get("problem"), testId = q.get("test");
    const it = problemId ? data.problems.find((x) => x.id === problemId) : testId ? data.tests.find((x) => x.id === testId) : undefined;
    if (it) { setTab(it.kind === "problem" ? "problems" : "tests"); pick(it); }
  }, [data]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (tab === "bank") fetchApi<{ problems: Item[]; tests: Item[] }>("/trainer/bank").then(setBank).catch(() => setError(t("assess.load_failed"))); }, [tab, t]);

  const pick = async (it: Item) => {
    setSel(it);
    setCreating(false);
    setMsg("");
    setChosen(it.batch_ids === null ? [] : it.batch_ids.filter((b) => data?.batches.some((x) => x.id === b)));
    setNotes(it.trainer_notes || "");
    setDue(it.due_at ? (() => { const z = fromCollege(it.due_at, tz); return `${z.date}T${z.time}`; })() : "");
    setResults(await fetchApi<Results>(`/trainer/assessments/${it.kind}/${it.id}/results`).catch(() => null));
  };

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError("");
    setMsg("");
    try { await fn(); } catch (e) { setError(e instanceof ApiError ? e.detail : t("assess.save_failed")); } finally { setBusy(false); }
  };

  const refreshSel = async (kind: Kind, id: string) => {
    const d = await fetchApi<{ batches: { id: string; name: string }[]; problems: Item[]; tests: Item[] }>("/trainer/assessments");
    setData(d);
    const it = (kind === "problem" ? d.problems : d.tests).find((x) => x.id === id);
    if (it) await pick(it);
  };

  const publish = () => sel && run(async () => {
    if (!chosen.length) throw new ApiError(422, t("assess.err_batches"));
    const r = await fetchApi<{ notified: number }>(`/trainer/assessments/${sel.kind}/${sel.id}/publish`, {
      method: "POST", body: JSON.stringify({ batch_ids: chosen, due_at: due ? toCollegeNaive(wallToInstant(due.slice(0, 10), due.slice(11, 16), tz)) : null }) });
    await refreshSel(sel.kind, sel.id);
    setMsg(`${t("assess.published")} ${r.notified}`);
  });

  const unpublish = () => sel && run(async () => {
    await fetchApi(`/trainer/assessments/${sel.kind}/${sel.id}/unpublish`, { method: "POST" });
    await refreshSel(sel.kind, sel.id);
    setMsg(t("assess.unpublished"));
  });

  // Delete: removed for good if no student used it, else hidden and its results kept (the API decides; 409 says why not)
  const removeSel = async () => {
    if (!sel) return;
    const r = await fetchApi<{ mode: "removed" | "hidden" }>(`/trainer/assessments/${sel.kind}/${sel.id}`, { method: "DELETE" });
    setSel(null);
    setResults(null);
    setData(await fetchApi("/trainer/assessments"));
    setMsg(r.mode === "hidden" ? t("assess.deleted_hidden") : t("assess.deleted"));
  };

  const saveNotes = () => sel && run(async () => {
    await fetchApi(`/trainer/assessments/problem/${sel.id}/notes`, { method: "PUT", body: JSON.stringify({ trainer_notes: notes }) });
    await refreshSel(sel.kind, sel.id);
    setMsg(t("assess.notes_saved"));
  });

  const createProblem = (e: React.FormEvent) => {
    e.preventDefault();
    run(async () => {
      if (pf.title.trim().length < 3 || pf.statement.trim().length < 10 || !pf.sample_in || !pf.sample_out) throw new ApiError(422, t("assess.err_problem"));
      const cases = [{ name: "Sample", input_data: pf.sample_in, expected_output: pf.sample_out, is_hidden: false }];
      if (pf.hidden_in && pf.hidden_out) cases.push({ name: "Hidden", input_data: pf.hidden_in, expected_output: pf.hidden_out, is_hidden: true });
      const it = await fetchApi<Item>("/trainer/assessments/problems", { method: "POST", body: JSON.stringify({
        title: pf.title, statement: pf.statement, constraints: pf.constraints, difficulty: pf.difficulty, topic: pf.topic || "General",
        trainer_notes: pf.trainer_notes || null, example_input: pf.sample_in, example_output: pf.sample_out, cases }) });
      setPf(EMPTY_P);
      await refreshSel("problem", it.id);
      setMsg(t("assess.created"));
    });
  };

  const createTest = (e: React.FormEvent) => {
    e.preventDefault();
    run(async () => {
      if (tf.title.trim().length < 3 || tf.questions.some((q) => q.question_text.trim().length < 5 || !q.option_a || !q.option_b || !q.option_c || !q.option_d))
        throw new ApiError(422, t("assess.err_test"));
      const it = await fetchApi<Item>("/trainer/assessments/tests", { method: "POST", body: JSON.stringify({ title: tf.title, duration_min: Number(tf.duration_min), questions: tf.questions }) });
      setTf({ title: "", duration_min: "15", questions: [{ ...EMPTY_Q }] });
      setTab("tests");
      await refreshSel("test", it.id);
      setMsg(t("assess.created"));
    });
  };

  const importItem = (it: Item) => run(async () => {
    const made = await fetchApi<Item>(`/trainer/bank/${it.kind}/${it.id}/import`, { method: "POST" });
    setBank(await fetchApi("/trainer/bank"));
    setTab(it.kind === "problem" ? "problems" : "tests");
    await refreshSel(it.kind, made.id);
    setMsg(t("assess.imported"));
  });

  const cls = FIELD;
  const chip = (st: string): Tone => (st === "published" ? "success" : "muted");
  const list = tab === "problems" ? data?.problems : tab === "tests" ? data?.tests : null;
  const setQ = (i: number, patch: Partial<Q>) => setTf({ ...tf, questions: tf.questions.map((q, j) => (j === i ? { ...q, ...patch } : q)) });
  const counts = { problems: data?.problems.length, tests: data?.tests.length, bank: bank ? bank.problems.length + bank.tests.length : undefined };

  return (
    <RoleGuard allowedRoles={["trainer"]}>
      <AppShell pageTitle={t("assess.title")}>
        <Page>
          {data && (
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Kpi icon={Code2} label={t("assess.tab_problems")} value={data.problems.length} note={`${data.problems.filter((x) => x.status === "published").length} published`} />
              <Kpi icon={ListChecks} tone="info" label={t("assess.tab_tests")} value={data.tests.length} note={`${data.tests.filter((x) => x.status === "published").length} published`} />
              <Kpi icon={Layers} tone="violet" label="Batches" value={data.batches.length} />
              <Kpi icon={FilePen} tone="warning" label="Drafts" value={[...data.problems, ...data.tests].filter((x) => x.status !== "published").length} />
            </div>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <div role="tablist" aria-label={t("assess.title")} className="inline-flex gap-1 rounded-full bg-surface p-1 shadow-card">
              {(["problems", "tests", "bank"] as const).map((k) => {
                const on = tab === k;
                return (
                  <button key={k} type="button" role="tab" aria-selected={on} onClick={() => { setTab(k); setSel(null); setCreating(false); }} data-testid={`assess-tab-${k}`}
                    className={cn("tr-focus relative h-9 rounded-full px-4 text-label font-medium transition-colors", on ? "text-[var(--tr-on)]" : "text-muted hover:text-ink")}>
                    {on && <motion.span layoutId="tr-assess-tab" aria-hidden className="tr-primary absolute inset-0 rounded-full" transition={{ type: "spring", bounce: 0, duration: 0.4 }} />}
                    <span className="relative">{t(`assess.tab_${k}`)}</span>
                    {counts[k] !== undefined && <span className={cn("relative ml-1.5 rounded-full px-1.5 text-caption", on ? "bg-[rgb(255_255_255/0.18)]" : "bg-surface-2")}>{counts[k]}</span>}
                  </button>
                );
              })}
            </div>
            {tab !== "bank" && (
              <button type="button" onClick={() => { setCreating(true); setSel(null); }} data-testid="assess-new" className={cn(BTN, "ml-auto")}>
                <Plus className="h-4 w-4" />{tab === "problems" ? t("assess.new_problem") : t("assess.new_test")}
              </button>
            )}
          </div>
          {msg && <p className="rounded-tile bg-success-soft px-4 py-2.5 text-label font-semibold text-success" role="status" data-testid="assess-msg">{msg}</p>}
          {error && <p className="rounded-tile bg-danger-soft px-4 py-2.5 text-label text-danger" role="alert" data-testid="assess-error">{error}</p>}

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-[400px_minmax(0,1fr)]">
            <FyCard label={t(`assess.tab_${tab}`)} className="self-start">
              <ul className="tr-scroll grid max-h-[70vh] gap-1.5 overflow-y-auto pr-1" data-testid="assess-list">
                {tab === "bank" && bank && [...bank.problems, ...bank.tests].map((it) => (
                  <li key={it.id} className="flex items-center justify-between gap-2 rounded-[14px] bg-surface-2 p-3" data-testid="bank-row">
                    <div className="min-w-0"><div className="truncate text-label font-semibold">{it.title}</div><div className="text-caption text-muted">{t(`assess.kind_${it.kind}`)}{it.difficulty ? ` · ${it.difficulty}` : ""}{it.questions ? ` · ${it.questions} ${t("assess.questions")}` : ""}</div></div>
                    {it.imported ? <Pill>{t("assess.already")}</Pill> : (
                      <button type="button" disabled={busy} onClick={() => importItem(it)} data-testid="bank-import" className={cn(BTN_SOFT, "h-9 flex-none bg-surface")}>
                        <Download className="h-4 w-4" />{t("assess.import")}
                      </button>
                    )}
                  </li>
                ))}
                {list?.length === 0 && <li><Empty icon={FilePen} title="Nothing here yet." /></li>}
                {list?.map((it) => {
                  const on = sel?.id === it.id;
                  return (
                    <li key={it.id}>
                      <button type="button" onClick={() => pick(it)} aria-pressed={on} data-testid="assess-row"
                        className={cn("tr-focus w-full rounded-[14px] p-3 text-left transition-colors", on ? "bg-[var(--tr-soft)] shadow-[inset_0_0_0_2px_var(--tr-600)]" : "bg-surface-2 hover:bg-[var(--tr-soft)]")}>
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-label font-semibold">{it.title}</span>
                          <Pill tone={chip(it.status)}>{t(`assess.status_${it.status}`)}</Pill>
                        </div>
                        <div className="mt-0.5 truncate text-caption text-muted">{it.difficulty ? `${it.difficulty} · ` : ""}{it.batches === "all" ? t("assess.all_batches") : it.batches.join(", ") || "—"}</div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </FyCard>

            <section className="min-w-0 space-y-4">
              {creating && tab === "problems" && (
                <motion.form initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4, ease: E_OUT }}
                  onSubmit={createProblem} noValidate className="grid grid-cols-1 gap-2.5 rounded-[20px] bg-surface p-5 shadow-card md:grid-cols-2" data-testid="problem-form">
                  <SectionHead icon={Code2} title={t("assess.new_problem")} className="md:col-span-2" />
                  <input className={`${cls} md:col-span-2`} placeholder={t("assess.p_title")} aria-label={t("assess.p_title")} value={pf.title} onChange={(e) => setPf({ ...pf, title: e.target.value })} data-testid="p-title" />
                  <textarea className={`${AREA} md:col-span-2`} rows={4} placeholder={t("assess.p_statement")} aria-label={t("assess.p_statement")} value={pf.statement} onChange={(e) => setPf({ ...pf, statement: e.target.value })} data-testid="p-statement" />
                  <select className={cls} value={pf.difficulty} onChange={(e) => setPf({ ...pf, difficulty: e.target.value })} aria-label={t("assess.difficulty")}>
                    {["Easy", "Medium", "Hard"].map((d) => <option key={d}>{d}</option>)}
                  </select>
                  <input className={cls} placeholder={t("assess.topic")} aria-label={t("assess.topic")} value={pf.topic} onChange={(e) => setPf({ ...pf, topic: e.target.value })} />
                  <textarea className={cn(AREA, "font-mono")} rows={2} placeholder={t("assess.sample_in")} aria-label={t("assess.sample_in")} value={pf.sample_in} onChange={(e) => setPf({ ...pf, sample_in: e.target.value })} data-testid="p-sample-in" />
                  <textarea className={cn(AREA, "font-mono")} rows={2} placeholder={t("assess.sample_out")} aria-label={t("assess.sample_out")} value={pf.sample_out} onChange={(e) => setPf({ ...pf, sample_out: e.target.value })} data-testid="p-sample-out" />
                  <textarea className={cn(AREA, "font-mono")} rows={2} placeholder={t("assess.hidden_in")} aria-label={t("assess.hidden_in")} value={pf.hidden_in} onChange={(e) => setPf({ ...pf, hidden_in: e.target.value })} />
                  <textarea className={cn(AREA, "font-mono")} rows={2} placeholder={t("assess.hidden_out")} aria-label={t("assess.hidden_out")} value={pf.hidden_out} onChange={(e) => setPf({ ...pf, hidden_out: e.target.value })} />
                  <textarea className={`${AREA} md:col-span-2`} rows={2} placeholder={t("assess.notes_ph")} aria-label={t("assess.notes_ph")} value={pf.trainer_notes} onChange={(e) => setPf({ ...pf, trainer_notes: e.target.value })} />
                  <button type="submit" disabled={busy} className={cn(BTN, "justify-self-start md:col-span-2")} data-testid="p-save">{t("assess.save_draft")}</button>
                </motion.form>
              )}
              {creating && tab === "tests" && (
                <motion.form initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4, ease: E_OUT }}
                  onSubmit={createTest} noValidate className="space-y-3 rounded-[20px] bg-surface p-5 shadow-card" data-testid="test-form">
                  <SectionHead icon={ListChecks} title={t("assess.new_test")} />
                  <div className="grid grid-cols-3 gap-2.5">
                    <input className={`${cls} col-span-2`} placeholder={t("assess.t_title")} aria-label={t("assess.t_title")} value={tf.title} onChange={(e) => setTf({ ...tf, title: e.target.value })} data-testid="t-title" />
                    <input className={cls} type="number" min={5} max={180} value={tf.duration_min} onChange={(e) => setTf({ ...tf, duration_min: e.target.value })} aria-label={t("assess.minutes")} />
                  </div>
                  {tf.questions.map((q, i) => (
                    <fieldset key={i} className="space-y-2 rounded-[16px] bg-surface-2 p-3.5" data-testid="t-question">
                      <legend className="sr-only">{t("assess.question")} {i + 1}</legend>
                      <p aria-hidden className="text-label font-semibold text-ink-soft">{t("assess.question")} {i + 1}</p>
                      <input className={cn(cls, "bg-surface")} placeholder={t("assess.q_text")} aria-label={t("assess.q_text")} value={q.question_text} onChange={(e) => setQ(i, { question_text: e.target.value })} data-testid="q-text" />
                      <div className="grid grid-cols-2 gap-2">
                        {(["a", "b", "c", "d"] as const).map((o) => (
                          <input key={o} className={cn(cls, "bg-surface")} placeholder={`${t("assess.option")} ${o.toUpperCase()}`} aria-label={`${t("assess.option")} ${o.toUpperCase()}`} value={q[`option_${o}`]} onChange={(e) => setQ(i, { [`option_${o}`]: e.target.value } as Partial<Q>)} data-testid={`q-opt-${o}`} />
                        ))}
                      </div>
                      <label className="flex items-center gap-2 text-label text-ink-soft">{t("assess.correct")}
                        <select value={q.correct_option} onChange={(e) => setQ(i, { correct_option: e.target.value })} className={cn(FIELD, "w-20 bg-surface")} data-testid="q-correct">
                          {["A", "B", "C", "D"].map((o) => <option key={o}>{o}</option>)}
                        </select>
                      </label>
                    </fieldset>
                  ))}
                  <div className="flex flex-wrap gap-2">
                    <button type="button" onClick={() => setTf({ ...tf, questions: [...tf.questions, { ...EMPTY_Q }] })} className={BTN_SOFT}><Plus className="h-4 w-4" />{t("assess.add_question")}</button>
                    <button type="submit" disabled={busy} className={BTN} data-testid="t-save">{t("assess.save_draft")}</button>
                  </div>
                </motion.form>
              )}

              {sel && !creating && (
                <motion.div key={sel.id} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4, ease: E_OUT }}
                  className="space-y-4 rounded-[20px] bg-surface p-5 shadow-card" data-testid="assess-detail">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-3">
                      <span aria-hidden className="grid h-11 w-11 flex-none place-items-center rounded-full bg-[var(--tr-soft)] text-[var(--tr-text)]">{sel.kind === "problem" ? <Code2 className="h-5 w-5" /> : <ListChecks className="h-5 w-5" />}</span>
                      <div className="min-w-0">
                        <h2 className="text-[20px] font-semibold tracking-[-0.02em] text-ink" data-testid="assess-heading">{sel.title}</h2>
                        <p className="text-caption text-muted">{t(`assess.kind_${sel.kind}`)}{sel.difficulty ? ` · ${sel.difficulty}` : ""}{sel.topic ? ` · ${sel.topic}` : ""}{sel.questions ? ` · ${sel.questions} ${t("assess.questions")}` : ""}</p>
                      </div>
                    </div>
                    <div className="flex flex-shrink-0 items-center gap-2">
                      <Pill tone={chip(sel.status)} testId="assess-status">{t(`assess.status_${sel.status}`)}</Pill>
                      <DeleteButton onClick={() => setConfirmDel(true)} testId="assess-delete" />
                    </div>
                  </div>
                  <div className="rounded-[16px] bg-surface-2 p-4">
                    <div className="mb-2 text-label font-semibold text-ink-soft">{t("assess.publish_to")}</div>
                    <div className="flex flex-wrap gap-2">
                      {data?.batches.map((b) => {
                        const checked = sel.batch_ids === null || chosen.includes(b.id);
                        return (
                          <label key={b.id} className={cn("inline-flex cursor-pointer items-center gap-2 rounded-full px-3 py-1.5 text-label transition-colors focus-within:shadow-[0_0_0_2px_var(--tr-600)]",
                            checked ? "bg-[var(--tr-soft)] font-semibold text-[var(--tr-text)]" : "bg-surface text-ink-soft")}>
                            <input type="checkbox" className="accent-[var(--tr-600)]" checked={checked} disabled={sel.batch_ids === null}
                              onChange={(e) => setChosen(e.target.checked ? [...chosen, b.id] : chosen.filter((x) => x !== b.id))} data-testid={`batch-${b.id}`} />{b.name}
                          </label>
                        );
                      })}
                    </div>
                    {sel.batch_ids === null && <p className="mt-2 text-caption text-muted">{t("assess.college_wide")}</p>}
                    <div className="mt-3 flex flex-wrap items-end gap-2">
                      <label className="grid gap-1 text-caption text-ink-soft">{t("assess.due")} · {zoneShort(tz)}
                        <input type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} className={cn(cls, "w-60 bg-surface")} data-testid="assess-due" />
                      </label>
                      <button type="button" disabled={busy} onClick={publish} data-testid="assess-publish" className={BTN}><Send className="h-4 w-4" />{t("assess.publish")}</button>
                      {sel.status === "published" && <button type="button" disabled={busy} onClick={unpublish} data-testid="assess-unpublish" className={cn(BTN_SOFT, "bg-surface")}><Undo2 className="h-4 w-4" />{t("assess.unpublish")}</button>}
                    </div>
                  </div>
                  {sel.kind === "problem" && (
                    <div className="grid gap-2">
                      <label htmlFor="assess-notes" className="text-label font-semibold text-ink-soft">{t("assess.notes")}</label>
                      <textarea id="assess-notes" rows={2} className={AREA} value={notes} onChange={(e) => setNotes(e.target.value)} data-testid="assess-notes" />
                      <button type="button" disabled={busy} onClick={saveNotes} data-testid="assess-notes-save" className={cn(BTN_SOFT, "justify-self-start")}>{t("assess.save_notes")}</button>
                    </div>
                  )}
                  {results && (
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-body font-semibold">{t("assess.results")}</h3>
                        <Pill tone="info">{results.summary.attempted}/{results.summary.students} {t("assess.attempted")}</Pill>
                        <Pill tone="success">{results.summary.done} {t("assess.done")}</Pill>
                      </div>
                      <div className="mt-2 overflow-x-auto">
                        <table className="w-full text-label" data-testid="assess-results">
                          <thead><tr className="border-b border-line text-left text-muted"><th className="py-2 pr-3 font-medium">{t("assess.student")}</th><th className="py-2 pr-3 font-medium">{t("assess.attempts")}</th><th className="py-2 pr-3 font-medium">{t("assess.result")}</th><th className="py-2 pr-3 font-medium">{t("assess.score")}</th>{sel?.kind === "test" && <><th className="py-2 pr-3 font-medium">{t("assess.tab_switches")}</th><th className="py-2 font-medium">{t("assess.paused_min")}</th></>}</tr></thead>
                          <tbody>
                            {results.students.filter((r) => r.attempts > 0).slice(0, 50).map((r) => (
                              <tr key={r.student_id} className="border-b border-line-soft last:border-0 hover:bg-surface-2" data-testid="result-row"><td className="py-2 pr-3 font-medium">{r.name}</td><td className="py-2 pr-3">{r.attempts}</td><td className="py-2 pr-3">{r.result}</td><td className="py-2 pr-3">{r.score}</td>{sel?.kind === "test" && <><td className={cn("py-2 pr-3", r.tab_switches ? "font-semibold text-danger" : "")} data-testid="result-tab-switches">{r.tab_switches ?? "—"}</td><td className="py-2">{r.paused_min ? r.paused_min : "—"}</td></>}</tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                      {results.summary.attempted === 0 && <p className="mt-2 text-caption text-subtle">{t("assess.no_attempts")}</p>}
                    </div>
                  )}
                </motion.div>
              )}
              {!sel && !creating && tab !== "bank" && (
                <FyCard className="hidden xl:block"><Empty icon={MousePointerClick} title="Select an item" body="Pick a problem or test on the left to publish it to batches and read its results, or create a new one." /></FyCard>
              )}
            </section>
          </div>
        </Page>
        {confirmDel && sel && (
          <ConfirmDelete itemName={sel.title} note={t("assess.delete_note")} onConfirm={removeSel} onClose={() => setConfirmDel(false)} />
        )}
      </AppShell>
    </RoleGuard>
  );
}
