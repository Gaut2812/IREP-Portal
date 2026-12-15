"use client";

/**
 * T2 builder (UI reference p11, lower half): the assessment form on the left, tasks with their automatic checks on
 * the right. "Test it in a lab" saves, starts a preview lab with the setup script and opens a side sheet to try the
 * tasks and run every check. Publish warns when no test run has passed since the last change.
 */
import { useState } from "react";
import dynamic from "next/dynamic";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, X } from "lucide-react";
import { Badge, inputClass } from "@/components/ui";
import { fill, labError, labsCopy } from "@/components/labs/copy";
import { cn } from "@/lib/cn";
import { LabsApiError } from "../../api/client";
import { labsApi } from "../../api/endpoints";
import { labsKeys, useAssessmentDef, useCheckTemplates, useLabSession } from "../../api/queries";
import type { AssessmentDef, AssessmentTaskDef, Batch, CheckTemplate, TaskResult } from "../../api/schemas";
import { fmtDayTime } from "../../lib/format";
import { useNow } from "../../lib/useNow";
import { inline } from "../../lib/MiniMarkdown";
import { labButton } from "../common/buttons";
import LabDialog from "../common/LabDialog";

const b = labsCopy.board;
const LabTerminal = dynamic(() => import("../workspace/LabTerminal"), { ssr: false, loading: () => <div className="h-80 rounded-tile bg-term-bg" /> });
type Say = (text: string, tone?: "info" | "error") => void;

// ---------------------------------------------------------------- IST <-> datetime-local
export const IST_MS = 330 * 60_000;
export const toLocalInput = (iso: string) => new Date(Date.parse(iso) + IST_MS).toISOString().slice(0, 16);
export const fromLocalInput = (v: string) => new Date(Date.parse(`${v}:00+05:30`)).toISOString();

/** A fresh draft: tomorrow 10 AM to 5 PM IST, 60 minutes, 3 checks. */
export function blankDef(batchId: string, now: number): AssessmentDef {
  const day = new Date(now + IST_MS + 86_400_000).toISOString().slice(0, 10);
  return {
    title: "", kind: "linux", batchIds: [batchId], briefMd: "", setupScript: "",
    opensAt: fromLocalInput(`${day}T10:00`), closesAt: fromLocalInput(`${day}T17:00`),
    timeLimitMin: 60, selfChecksAllowed: 3, tasks: [], status: "draft",
  };
}

const optional = (label: string) => /\(optional\)/i.test(label);

/** The first problem with the draft, in the board's words, or null when it can be saved and published. */
export function validateDef(d: AssessmentDef, templates: CheckTemplate[]): string | null {
  if (!d.title.trim()) return b.err_title;
  if (!d.tasks.length) return b.err_tasks;
  if (d.tasks.some((t) => !(t.points > 0))) return b.err_points;
  const span = (Date.parse(d.closesAt) - Date.parse(d.opensAt)) / 60_000;
  if (!(span > 0)) return b.err_window;
  if (d.timeLimitMin > span) return b.err_time;
  for (const [i, t] of d.tasks.entries()) {
    const tpl = templates.find((x) => x.type === t.check.type);
    const missing = t.check.type === "script"
      ? (t.check.script?.trim() ? [] : [b.check_script])
      : (tpl?.params ?? []).filter((p) => !optional(p.label) && !t.check.params[p.name]?.trim()).map((p) => p.label);
    if (missing.length) return fill(b.err_params, { n: i + 1, params: missing.join(", ") });
    if (!t.failMessage.trim()) return fill(b.err_fail, { n: i + 1 });
  }
  return null;
}

/** "user=ravi home=/home/ravi": the check's filled-in parameters, as the collapsed task shows them (p11). */
export const paramLine = (t: AssessmentTaskDef) => Object.entries(t.check.params).filter(([, v]) => v).map(([k, v]) => `${k}=${v}`).join(" ");
const points = (d: AssessmentDef) => d.tasks.reduce((n, t) => n + (t.points || 0), 0);
const label = "block text-label font-medium text-ink-soft";
const errText = (e: unknown) => (e instanceof LabsApiError ? labError(e.code) : labsCopy.common.something_wrong);

export default function Builder({ id, batch, onClose, onSaved, say }: {
  id: string; batch: Batch; onClose: () => void; onSaved: (id: string) => void; say: Say;
}) {
  const existing = useAssessmentDef(id === "new" ? "" : id);
  if (id !== "new" && !existing.data) {
    return <div className="h-64 animate-pulse rounded-card border border-line bg-surface" data-testid="builder-loading" />;
  }
  return <Form initial={existing.data} batch={batch} onClose={onClose} onSaved={onSaved} say={say} />;
}

function Form({ initial, batch, onClose, onSaved, say }: {
  initial?: AssessmentDef; batch: Batch; onClose: () => void; onSaved: (id: string) => void; say: Say;
}) {
  const qc = useQueryClient();
  const now = useNow();
  const [def, setDef] = useState<AssessmentDef>(() => initial ?? blankDef(batch.batchId, Date.now()));
  // Only the checks the chosen lab can run (AI Notebook and Cloud plan §4.1).
  const templates: CheckTemplate[] = useCheckTemplates(def.kind).data ?? [];
  const [saved, setSaved] = useState<AssessmentDef | undefined>(initial);
  const [open, setOpen] = useState<number | null>(initial?.tasks.length ? null : 0);
  const [error, setError] = useState<string | null>(null);
  const [testSession, setTestSession] = useState<string | null>(null);
  const [confirmPublish, setConfirmPublish] = useState(false);
  const dirty = !saved || JSON.stringify({ ...def, lastTestRunOk: undefined, status: undefined })
    !== JSON.stringify({ ...saved, lastTestRunOk: undefined, status: undefined });
  const set = (p: Partial<AssessmentDef>) => setDef((d) => ({ ...d, ...p }));
  const setTask = (i: number, p: Partial<AssessmentTaskDef>) =>
    setDef((d) => ({ ...d, tasks: d.tasks.map((t, j) => (j === i ? { ...t, ...p } : t)) }));
  const refreshList = () => qc.invalidateQueries({ queryKey: [...labsKeys.all, "trainer", "assessments"] });

  /** Saves when there are changes; returns the stored version. */
  const persist = async (): Promise<AssessmentDef | null> => {
    const problem = validateDef(def, templates);
    setError(problem);
    if (problem) return null;
    if (!dirty && saved) return saved;
    const body = { ...def, tasks: def.tasks.map((t, i) => ({ ...t, ordinal: i + 1 })) };
    const out = saved?.assessmentId ? await labsApi.updateAssessment(saved.assessmentId, body) : await labsApi.createAssessment(body);
    setSaved(out);
    setDef(out);
    qc.setQueryData(labsKeys.assessmentDef(out.assessmentId!), out);
    refreshList();
    if (!saved?.assessmentId) onSaved(out.assessmentId!);
    return out;
  };

  const save = useMutation({ mutationFn: persist, onSuccess: (d) => d && say(b.saved), onError: (e) => say(errText(e), "error") });
  const test = useMutation({
    mutationFn: async () => {
      const d = await persist();
      if (!d) return null;
      return labsApi.startTestRun(d.assessmentId!);
    },
    onSuccess: (s) => s && setTestSession(s.sessionId),
    onError: (e) => say(errText(e), "error"),
  });
  const publish = useMutation({
    mutationFn: async () => labsApi.publish(saved!.assessmentId!),
    onSuccess: (d) => {
      setConfirmPublish(false); refreshList();
      say(fill(b.published, { opens: fmtDayTime(d.opensAt, now) }));
      onClose();
    },
    onError: (e) => say(errText(e), "error"),
  });
  const askPublish = async () => {
    try { if (await persist()) setConfirmPublish(true); } catch (e) { say(errText(e), "error"); }
  };

  const addTask = () => {
    setDef((d) => ({
      ...d,
      tasks: [...d.tasks, { ordinal: d.tasks.length + 1, textMd: "", points: 10, check: { type: "file_exists", params: {} }, failMessage: "" }],
    }));
    setOpen(def.tasks.length);
  };
  const busy = save.isPending || test.isPending || publish.isPending;

  return (
    <section className="rounded-card border border-line bg-surface p-5 shadow-card" data-testid="builder">
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 className="text-heading font-semibold text-ink">{initial ? fill(b.builder_edit, { title: initial.title }) : b.builder_new}</h2>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={labButton.secondary} disabled={busy} onClick={() => test.mutate()} data-testid="test-it">{b.test_it}</button>
          <button type="button" className={labButton.secondary} disabled={busy} onClick={() => save.mutate()} data-testid="save-draft">{b.save_draft}</button>
          <button type="button" className={labButton.action} disabled={busy} onClick={askPublish} data-testid="publish">{b.publish}</button>
          <button type="button" onClick={onClose} aria-label={b.close_panel} className="rounded-tile p-1 text-muted hover:bg-surface-2"><X size={18} /></button>
        </div>
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="space-y-4">
          <label className="block space-y-1.5"><span className={label}>{b.f_title}</span>
            <input className={inputClass} value={def.title} onChange={(e) => set({ title: e.target.value })} data-testid="f-title" />
          </label>
          <fieldset className="space-y-1.5"><legend className={label}>{b.f_env}</legend>
            <div className="grid grid-cols-2 gap-2">
              {(["linux", "docker_k8s"] as const).map((k) => (
                <label key={k} className={cn("flex cursor-pointer items-center gap-2 rounded-tile border px-3 py-2 text-body",
                  def.kind === k ? "border-brand bg-brand-soft text-brand" : "border-line text-ink")}>
                  <input type="radio" name="kind" className="size-4 accent-brand" checked={def.kind === k} onChange={() => set({ kind: k })} />
                  {k === "linux" ? b.env_linux : b.env_docker}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="grid grid-cols-2 gap-3">
            <label className="block space-y-1.5"><span className={label}>{b.f_opens}</span>
              <input type="datetime-local" className={inputClass} value={toLocalInput(def.opensAt)}
                onChange={(e) => e.target.value && set({ opensAt: fromLocalInput(e.target.value) })} data-testid="f-opens" />
            </label>
            <label className="block space-y-1.5"><span className={label}>{b.f_closes}</span>
              <input type="datetime-local" className={inputClass} value={toLocalInput(def.closesAt)}
                onChange={(e) => e.target.value && set({ closesAt: fromLocalInput(e.target.value) })} data-testid="f-closes" />
            </label>
            <label className="block space-y-1.5"><span className={label}>{b.f_time}</span>
              <input type="number" min={1} className={inputClass} value={def.timeLimitMin}
                onChange={(e) => set({ timeLimitMin: Number(e.target.value) || 0 })} data-testid="f-time" />
            </label>
            <label className="block space-y-1.5"><span className={label}>{b.f_checks}</span>
              <input type="number" min={0} max={5} className={inputClass} value={def.selfChecksAllowed}
                onChange={(e) => set({ selfChecksAllowed: Math.max(0, Math.min(5, Number(e.target.value) || 0)) })} />
            </label>
          </div>
          <label className="block space-y-1.5"><span className={label}>{b.f_brief}</span>
            <textarea rows={4} className={cn(inputClass, "h-auto py-2")} value={def.briefMd} onChange={(e) => set({ briefMd: e.target.value })} />
          </label>
          <label className="block space-y-1.5"><span className={label}>{b.f_setup}</span>
            <textarea rows={4} spellCheck={false} className={cn(inputClass, "h-auto py-2 font-mono text-label")} value={def.setupScript ?? ""}
              onChange={(e) => set({ setupScript: e.target.value })} />
            <span className="block text-caption text-muted">{b.f_setup_hint}</span>
          </label>
        </div>

        <div className="space-y-3">
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-label text-ink-soft">{fill(b.tasks_title, { points: points(def) })}</h3>
            <button type="button" className="text-body font-medium text-brand hover:underline" onClick={addTask} data-testid="add-task">{b.add_task}</button>
          </div>
          {def.tasks.map((t, i) => (
            <TaskCard key={i} n={i + 1} task={t} templates={templates} open={open === i}
              onToggle={() => setOpen(open === i ? null : i)} onChange={(p) => setTask(i, p)}
              onRemove={() => { setDef((d) => ({ ...d, tasks: d.tasks.filter((_, j) => j !== i) })); setOpen(null); }} />
          ))}
        </div>
      </div>

      {error && <p className="mt-4 rounded-tile bg-danger-soft px-3 py-2 text-body text-danger" role="alert" data-testid="builder-error">{error}</p>}

      {confirmPublish && saved && (
        <LabDialog title={fill(b.publish_title, { title: saved.title })} onClose={() => setConfirmPublish(false)} testId="publish-dialog"
          actions={<>
            <button type="button" className={labButton.secondary} onClick={() => setConfirmPublish(false)}>{labsCopy.common.cancel}</button>
            <button type="button" className={labButton.action} disabled={publish.isPending} onClick={() => publish.mutate()} data-testid="publish-confirm">
              {saved.lastTestRunOk ? b.publish : b.publish_anyway}
            </button>
          </>}>
          <p>{fill(b.publish_body, { opens: fmtDayTime(saved.opensAt, now) })}</p>
          {!saved.lastTestRunOk && <p className="mt-2 rounded-tile bg-warning-soft px-3 py-2 text-warning" data-testid="publish-untested">{b.publish_untested}</p>}
        </LabDialog>
      )}
      {testSession && saved && (
        <TestSheet sessionId={testSession} def={saved} onClose={() => { labsApi.stopSession(testSession).catch(() => {}); setTestSession(null); }}
          onResult={(ok) => setSaved((s) => (s ? { ...s, lastTestRunOk: ok } : s))} />
      )}
    </section>
  );
}

function TaskCard({ n, task, templates, open, onToggle, onChange, onRemove }: {
  n: number; task: AssessmentTaskDef; templates: CheckTemplate[]; open: boolean;
  onToggle: () => void; onChange: (p: Partial<AssessmentTaskDef>) => void; onRemove: () => void;
}) {
  const tpl = templates.find((x) => x.type === task.check.type);
  return (
    <div className={cn("rounded-tile border", open ? "border-brand ring-1 ring-brand" : "border-line")} data-testid={`task-card-${n}`}>
      <button type="button" onClick={onToggle} className="flex w-full items-center gap-2 px-3 py-2.5 text-left" aria-expanded={open}>
        {open ? <ChevronDown size={16} className="text-muted" /> : <ChevronRight size={16} className="text-muted" />}
        <span className="min-w-0 flex-1">
          <span className="block truncate text-body font-semibold text-ink">{n}. {task.textMd ? inline(task.textMd) : "…"}</span>
          {!open && (
            <span className="mt-1.5 flex flex-wrap gap-1.5 text-caption">
              <span className="rounded-tile bg-surface-2 px-2 py-0.5 text-ink-soft">{fill(b.check_label, { label: tpl?.label ?? task.check.type })}</span>
              {paramLine(task) && <span className="truncate rounded-tile bg-surface-2 px-2 py-0.5 font-mono text-ink-soft">{paramLine(task)}</span>}
            </span>
          )}
        </span>
        <Badge tone="neutral">{task.points} pts</Badge>
      </button>
      {open && (
        <div className="space-y-3 border-t border-line px-3 py-3">
          <div className="grid grid-cols-[1fr_6rem] gap-3">
            <label className="block space-y-1.5"><span className={label}>{b.task_text}</span>
              <input className={inputClass} value={task.textMd} onChange={(e) => onChange({ textMd: e.target.value })} data-testid="task-text" />
            </label>
            <label className="block space-y-1.5"><span className={label}>{b.task_points}</span>
              <input type="number" min={0} className={inputClass} value={task.points} onChange={(e) => onChange({ points: Number(e.target.value) || 0 })} data-testid="task-points" />
            </label>
          </div>
          <label className="block space-y-1.5"><span className={label}>{b.check_type}</span>
            <select className={inputClass} value={task.check.type} data-testid="task-check"
              onChange={(e) => onChange({ check: { ...task.check, type: e.target.value as AssessmentTaskDef["check"]["type"], params: {} } })}>
              {templates.map((x) => <option key={x.type} value={x.type}>{x.label}</option>)}
            </select>
          </label>
          {task.check.type === "script" ? (
            <label className="block space-y-1.5"><span className={label}>{b.check_script}</span>
              <textarea rows={3} spellCheck={false} className={cn(inputClass, "h-auto py-2 font-mono text-label")} value={task.check.script ?? ""}
                onChange={(e) => onChange({ check: { ...task.check, script: e.target.value } })} data-testid="task-script" />
            </label>
          ) : (
            <div className="grid grid-cols-2 gap-3">
              {(tpl?.params ?? []).map((p) => (
                <label key={p.name} className="block space-y-1.5"><span className={label}>{p.label}</span>
                  <input className={inputClass} placeholder={p.example} value={task.check.params[p.name] ?? ""} data-testid={`param-${p.name}`}
                    onChange={(e) => onChange({ check: { ...task.check, params: { ...task.check.params, [p.name]: e.target.value } } })} />
                </label>
              ))}
            </div>
          )}
          <label className="block space-y-1.5"><span className={label}>{b.fail_message}</span>
            <input className={inputClass} value={task.failMessage} onChange={(e) => onChange({ failMessage: e.target.value })} data-testid="task-fail" />
          </label>
          <button type="button" onClick={onRemove} className="text-label text-danger hover:underline">{b.remove_task}</button>
        </div>
      )}
    </div>
  );
}

function TestSheet({ sessionId, def, onClose, onResult }: {
  sessionId: string; def: AssessmentDef; onClose: () => void; onResult: (ok: boolean) => void;
}) {
  const s = useLabSession(sessionId, 1000);
  const [results, setResults] = useState<TaskResult[] | null>(null);
  const run = useMutation({
    mutationFn: () => labsApi.runTestChecks(def.assessmentId!),
    onSuccess: (r) => { setResults(r.tasks); onResult(r.tasks.every((t) => t.status === "pass")); },
  });
  const term = s.data?.state === "running" || s.data?.state === "idle" ? s.data.terminals[0] : undefined;
  const failed = results?.filter((t) => t.status !== "pass").length ?? 0;
  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-ink/30" role="dialog" aria-modal="true" aria-label={fill(b.test_title, { title: def.title })} data-testid="test-sheet">
      <div className="flex h-full w-full max-w-3xl flex-col gap-4 overflow-y-auto bg-surface p-5 shadow-card">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-heading font-semibold text-ink">{fill(b.test_title, { title: def.title })}</h2>
            <p className="text-body text-muted">{b.test_intro}</p>
          </div>
          <button type="button" onClick={onClose} aria-label={b.close_panel} className="rounded-tile p-1 text-muted hover:bg-surface-2"><X size={18} /></button>
        </div>
        <div className="h-80 overflow-hidden rounded-tile bg-term-bg">
          {term
            ? <LabTerminal sessionId={sessionId} terminalId={term.terminalId} active />
            : <p className="p-4 font-mono text-label text-term-muted">{b.test_starting}</p>}
        </div>
        <div className="flex items-center gap-3">
          <button type="button" className={labButton.action} disabled={!term || run.isPending} onClick={() => run.mutate()} data-testid="run-checks">
            {run.isPending ? b.running_checks : b.run_checks}
          </button>
          {results && (failed === 0
            ? <span className="text-body text-success" data-testid="test-passed">{b.test_passed}</span>
            : <span className="text-body text-danger" data-testid="test-failed">{fill(b.test_failed, { n: failed })}</span>)}
        </div>
        {results && (
          <ul className="space-y-1.5">
            {def.tasks.map((t, i) => {
              const r = results.find((x) => x.taskId === (t.taskId ?? `t${t.ordinal}`)) ?? results[i];
              const pass = r?.status === "pass";
              return (
                <li key={i} className="flex items-start gap-2 text-body">
                  <Badge tone={pass ? "success" : "danger"}>{pass ? b.pass : b.fail}</Badge>
                  <span className="text-ink">{i + 1}. {t.textMd}{!pass && r?.message && <span className="block text-caption text-muted">{r.message}</span>}</span>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
