"use client";

/**
 * T3 Results (UI reference p12): four tiles, pass rate by task (a task under 50% gets a note for the next class),
 * then the by-student table with Feedback, Remind and Retry. A score change needs a reason (audited server-side).
 */
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Download } from "lucide-react";
import { inputClass, StatTile } from "@/components/ui";
import { fill, labError, labsCopy } from "@/components/labs/copy";
import { cn } from "@/lib/cn";
import { LabsApiError } from "../../api/client";
import { labsApi } from "../../api/endpoints";
import { labsKeys, useAssessmentDef, useResults, useTrainerAssessments } from "../../api/queries";
import type { AssessmentResults, AssessmentSummary, Batch, StudentResultRow } from "../../api/schemas";
import { dayDiff, fmtDayTime, fmtTime } from "../../lib/format";
import { useNow } from "../../lib/useNow";
import { labButton } from "../common/buttons";
import { taskShortLabel } from "./taskLabels";

const b = labsCopy.board;
type Say = (text: string, tone?: "info" | "error") => void;
const errText = (e: unknown) => (e instanceof LabsApiError ? labError(e.code) : labsCopy.common.something_wrong);
const hasScore = (r: StudentResultRow) => r.score !== undefined;

/** The row's action as p12 shows it: an auto-submitted attempt or a lost or missed one gets a retry; a graded one
 * gets feedback; someone who has not started gets a reminder; nothing while they are working. */
export function rowAction(r: StudentResultRow): "feedback" | "retry" | "remind" | null {
  if (r.auto || r.state === "interrupted" || r.state === "missed") return "retry";
  if (hasScore(r) && r.submissionId) return "feedback";
  if (r.state === "in_progress" || r.state === "submitted") return null;
  return "remind";
}

export function resultTiles(res: AssessmentResults) {
  const rows = res.byStudent;
  const scored = rows.filter(hasScore);
  return {
    submitted: scored.length,
    total: rows.length,
    average: scored.length ? Math.round(scored.reduce((n, r) => n + r.score!, 0) / scored.length) : null,
    auto: scored.filter((r) => r.auto).length,
    notStarted: rows.filter((r) => r.state === "upcoming" || r.state === "open" || r.state === "missed").length,
  };
}

const csvCell = (v: string | number | undefined) => {
  const s = v === undefined ? "" : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
/** One row per student: name, state, score, submitted time, auto, then pass/fail per task. */
export function resultsCsv(a: AssessmentSummary, res: AssessmentResults): string {
  const head = ["Student", "State", "Score", "Out of", "Submitted at", "Auto", ...res.byTask.map((_, i) => `Task ${i + 1}`)];
  const lines = res.byStudent.map((r) => [
    r.name, r.state, r.score, a.points, r.submittedAt, r.auto ? "yes" : "",
    ...res.byTask.map((t) => r.tasks.find((x) => x.taskId === t.taskId)?.status),
  ].map(csvCell).join(","));
  return [head.map(csvCell).join(","), ...lines].join("\n");
}

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.appendChild(a); a.click(); a.remove();
  URL.revokeObjectURL(url);
}

export default function ResultsView({ batch, assessmentId, student, onBack, say }: {
  batch?: Batch; assessmentId: string; student: string | null; onBack: () => void; say: Say;
}) {
  const qc = useQueryClient();
  const list = useTrainerAssessments(batch?.batchId);
  const q = useResults(assessmentId);
  const def = useAssessmentDef(assessmentId);
  const now = useNow();
  const [feedbackFor, setFeedbackFor] = useState<StudentResultRow | null>(null);
  const a = list.data?.find((x) => x.assessmentId === assessmentId);
  const refresh = () => qc.invalidateQueries({ queryKey: labsKeys.results(assessmentId) });

  const remind = useMutation({
    mutationFn: (r: StudentResultRow) => labsApi.remind(assessmentId, [r.studentId]),
    onSuccess: (_d, r) => say(fill(b.reminded, { name: r.name })),
    onError: (e) => say(errText(e), "error"),
  });
  const retry = useMutation({
    mutationFn: (r: StudentResultRow) => labsApi.grantRetry(assessmentId, r.studentId),
    onSuccess: (_d, r) => { say(fill(b.retry_given, { name: r.name })); refresh(); },
    onError: (e) => say(errText(e), "error"),
  });

  if (!a || !q.data) return <div className="h-64 animate-pulse rounded-card border border-line bg-surface" data-testid="results-loading" />;
  const res = q.data;
  const tiles = resultTiles(res);

  return (
    <div className="space-y-6" data-testid="results-view">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <button type="button" onClick={onBack} className="inline-flex items-center gap-1 text-label text-brand hover:underline" data-testid="results-back">
            <ArrowLeft size={14} /> {b.all_assessments}
          </button>
          <h2 className="mt-1 text-heading font-semibold text-ink">{fill(b.results_title, { title: a.title })}</h2>
        </div>
        <button type="button" className={labButton.secondary} data-testid="export-csv"
          onClick={() => download(`${a.title.replace(/[^\w-]+/g, "_")}_results.csv`, resultsCsv(a, res))}>
          <Download size={16} /> {b.export_csv}
        </button>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatTile label={b.tile_submitted} value={<Of n={tiles.submitted} of={tiles.total} />} />
        <StatTile label={b.tile_average} value={tiles.average === null ? "—" : <Of n={tiles.average} of={a.points} />} />
        <StatTile label={b.tile_auto} value={String(tiles.auto)} />
        <StatTile label={b.tile_not_started} value={String(tiles.notStarted)} tone={tiles.notStarted > 0 ? "warning" : "neutral"} />
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        <section className="rounded-card border border-line bg-surface p-5 shadow-card">
          <h3 className="mb-3 text-body font-semibold text-ink">{b.pass_rate}</h3>
          <ul className="space-y-3" data-testid="pass-rates">
            {res.byTask.map((t, i) => {
              const pct = Math.round(t.passRate * 100);
              const task = def.data?.tasks.find((x) => (x.taskId ?? `t${x.ordinal}`) === t.taskId) ?? def.data?.tasks[i];
              return (
                <li key={t.taskId} className="space-y-1 text-body">
                  <span className="flex justify-between gap-3">
                    <span className="truncate text-ink">{i + 1}. {task ? taskShortLabel(task) : fill(b.task_n, { n: i + 1 })}</span>
                    <span className="font-semibold text-ink">{pct}%</span>
                  </span>
                  <span className="block h-2 overflow-hidden rounded-full bg-line-soft">
                    <span className={cn("block h-full rounded-full", pct >= 80 ? "bg-success" : pct >= 50 ? "bg-warning" : "bg-danger")} style={{ width: `${pct}%` }} />
                  </span>
                </li>
              );
            })}
          </ul>
          {res.byTask.map((t, i) => (tiles.submitted > 0 && t.passRate < 0.5
            ? <p key={t.taskId} className="mt-3 text-label text-muted" data-testid="hard-note">{fill(b.hard_note, { n: i + 1 })}</p>
            : null))}
        </section>

        <section className="overflow-x-auto rounded-card border border-line bg-surface shadow-card">
          <h3 className="px-5 pt-4 text-body font-semibold text-ink">{b.by_student}</h3>
          <table className="mt-2 w-full text-body">
            <thead>
              <tr className="border-b border-line text-left text-label text-muted">
                <th className="px-5 py-2.5 font-medium">{b.col_student}</th><th className="font-medium">{b.col_score}</th>
                <th className="font-medium">{b.col_tasks}</th><th className="font-medium">{b.col_submitted}</th>
                <th className="pr-5 text-right font-medium">{b.col_action}</th>
              </tr>
            </thead>
            <tbody>
              {res.byStudent.map((r) => (
                <tr key={r.studentId} data-testid={`result-row-${r.studentId}`}
                  className={cn("border-b border-line-soft", (feedbackFor?.studentId ?? student) === r.studentId && "bg-brand-soft")}>
                  <td className="px-5 py-2.5 font-semibold text-ink">{r.name}</td>
                  <td className="whitespace-nowrap">{hasScore(r) ? `${r.score} / ${a.points}` : "—"}</td>
                  <td>
                    {r.tasks.every((t) => t.status === "not_checked") ? <span className="text-muted">{b.not_started}</span> : (
                      <span className="flex gap-0.5" aria-label={`${r.tasks.filter((t) => t.status === "pass").length} / ${res.byTask.length}`}>
                        {res.byTask.map((t) => {
                          const st = r.tasks.find((x) => x.taskId === t.taskId)?.status;
                          const failed = st === "fail" || st === "error";
                          return <span key={t.taskId} aria-hidden className={st === "pass" ? "text-success" : failed ? "text-danger" : "text-subtle"}>{st === "pass" ? "✓" : failed ? "✕" : "·"}</span>;
                        })}
                      </span>
                    )}
                  </td>
                  <td className="whitespace-nowrap text-ink-soft">
                    {r.submittedAt ? (dayDiff(r.submittedAt, now) === 0 ? fmtTime(r.submittedAt) : fmtDayTime(r.submittedAt, now)) : "—"}
                    {r.auto && <span className="text-warning"> · {b.auto}</span>}
                  </td>
                  <td className="pr-5 text-right">
                    {(() => {
                      const act = rowAction(r);
                      if (act === "feedback") return <button type="button" className={labButton.row} onClick={() => setFeedbackFor(r)} data-testid="feedback">{b.feedback}</button>;
                      if (act === "retry") return <button type="button" className={labButton.row} disabled={retry.isPending} onClick={() => retry.mutate(r)} data-testid="retry">{b.give_retry}</button>;
                      if (act === "remind") return <button type="button" className={labButton.row} disabled={remind.isPending} onClick={() => remind.mutate(r)} data-testid="remind">{b.remind}</button>;
                      return null;
                    })()}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {feedbackFor && (
            <FeedbackPanel key={feedbackFor.studentId} row={feedbackFor} outOf={a.points} onClose={() => setFeedbackFor(null)}
              onSaved={() => { say(fill(b.feedback_saved, { name: feedbackFor.name })); setFeedbackFor(null); refresh(); }} />
          )}
        </section>
      </div>
    </div>
  );
}

/** "24 of 30" with the total smaller, as the reference's tiles show it. */
function Of({ n, of }: { n: number; of: number }) {
  return <>{n} <span className="text-body font-normal text-muted">{fill(b.of_total, { n: of })}</span></>;
}

/** p12: the feedback form opens under the table for the chosen student. */
function FeedbackPanel({ row, outOf, onClose, onSaved }: { row: StudentResultRow; outOf: number; onClose: () => void; onSaved: () => void }) {
  const [text, setText] = useState(row.feedback ?? "");
  const [score, setScore] = useState(String(row.score ?? ""));
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const next = Number(score);
  const changed = score !== "" && next !== row.score;
  const save = useMutation({
    mutationFn: () => labsApi.updateSubmission(row.submissionId!, {
      feedback: text, ...(changed ? { score: next, reason: reason.trim() } : {}),
    }),
    onSuccess: onSaved,
    onError: (e) => setError(errText(e)),
  });
  const submit = () => {
    if (changed && !reason.trim()) { setError(b.reason_needed); return; }
    if (changed && (Number.isNaN(next) || next < 0 || next > outOf)) { setError(fill(b.score_range, { max: outOf })); return; }
    setError(null);
    save.mutate();
  };
  return (
    <div className="space-y-3 border-t border-line bg-surface-2 px-5 py-4" data-testid="feedback-dialog">
      <h4 className="text-body font-semibold text-ink">{fill(b.feedback_for, { name: row.name })}</h4>
      <label className="block space-y-1.5"><span className="block text-label text-ink-soft">{b.message}</span>
        <textarea rows={2} className={cn(inputClass, "h-auto py-2")} value={text} onChange={(e) => setText(e.target.value)} data-testid="feedback-text" />
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 text-label text-ink-soft">{b.change_score}
          <input type="number" min={0} max={outOf} className={cn(inputClass, "w-20")} value={score} onChange={(e) => setScore(e.target.value)} data-testid="feedback-score" />
        </label>
        <span className="whitespace-nowrap text-label text-muted">{fill(b.score_suffix, { max: outOf })}</span>
        {changed && (
          <label className="flex min-w-48 flex-1 items-center gap-2 text-label text-ink-soft">{b.reason}
            <input className={inputClass} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="feedback-reason" />
          </label>
        )}
        <span className="ml-auto flex gap-2">
          <button type="button" className={labButton.secondary} onClick={onClose}>{labsCopy.common.cancel}</button>
          <button type="button" className={labButton.action} disabled={save.isPending} onClick={submit} data-testid="save-feedback">{b.save_feedback}</button>
        </span>
      </div>
      {error && <p className="text-body text-danger" role="alert" data-testid="feedback-error">{error}</p>}
    </div>
  );
}
