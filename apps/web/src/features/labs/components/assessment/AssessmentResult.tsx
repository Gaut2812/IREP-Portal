"use client";

/**
 * Screen S7, result (UI reference p9): score ring, the "Submitted by you at … · … min used · … tasks passed" line,
 * actions, one row per task (failed rows tinted with the check's message), and trainer feedback when there is some.
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, X } from "lucide-react";
import { Badge } from "@/components/ui";
import { fill, labsCopy } from "@/components/labs/copy";
import { cn } from "@/lib/cn";
import { newIdempotencyKey } from "../../api/client";
import { useStartPractice } from "../../api/mutations";
import { useAssessment, useMyResult } from "../../api/queries";
import type { AssessmentForStudent, SubmissionResult } from "../../api/schemas";
import { fmtDayTime, fmtTime } from "../../lib/format";
import { inline } from "../../lib/MiniMarkdown";
import { labRoutes } from "../../lib/routes";
import { labButton } from "../common/buttons";

const c = labsCopy.assessment;

export function ScoreRing({ score, total }: { score: number; total: number }) {
  const r = 44;
  const len = 2 * Math.PI * r;
  const pct = total > 0 ? Math.max(0, Math.min(1, score / total)) : 0;
  return (
    <div className="relative h-28 w-28 flex-shrink-0" role="img" aria-label={`${score} ${fill(c.of_total, { total })}`}>
      <svg viewBox="0 0 100 100" className="h-full w-full -rotate-90">
        <circle cx="50" cy="50" r={r} fill="none" strokeWidth="8" className="stroke-line" />
        <circle cx="50" cy="50" r={r} fill="none" strokeWidth="8" strokeLinecap="round" className="stroke-action"
          strokeDasharray={len} strokeDashoffset={len * (1 - pct)} />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-kpi font-semibold text-ink" data-testid="result-score">{score}</span>
        <span className="text-caption text-muted">{fill(c.of_total, { total })}</span>
      </div>
    </div>
  );
}

export default function AssessmentResult({ assessmentId }: { assessmentId: string }) {
  const a = useAssessment(assessmentId);
  const r = useMyResult(assessmentId);
  if (a.isPending || r.isPending) return <p className="p-6 text-body text-muted" lang="en">{labsCopy.common.loading}</p>;
  if (!a.data || !r.data) {
    return (
      <div className="mx-auto max-w-lg rounded-card border border-line bg-surface p-6 text-center shadow-card" lang="en">
        <p className="text-body text-muted">{c.not_found}</p>
        <Link href={labRoutes.home} className={`${labButton.outline} mt-4`}>{c.back}</Link>
      </div>
    );
  }
  return <Result a={a.data} r={r.data} />;
}

function Result({ a, r }: { a: AssessmentForStudent; r: SubmissionResult }) {
  const router = useRouter();
  const practise = useStartPractice();
  const passed = r.tasks.filter((t) => t.status === "pass").length;
  const graded = a.state === "graded" || !!r.trainerFeedback;
  const now = Date.parse(a.serverNow);
  const line = fill(r.auto ? c.result_line_auto : c.result_line, {
    time: fmtTime(r.submittedAt), used: r.minutesUsed ?? "?", limit: r.timeLimitMin ?? a.timeLimitMin, passed, tasks: r.tasks.length,
  });
  const taskText = (id: string) => a.tasks.find((t) => t.taskId === id);

  const practiseFree = () => practise.mutate({ kind: a.kind, idempotencyKey: newIdempotencyKey() }, {
    onSuccess: (s) => router.push(labRoutes.session(s.sessionId)),
    onError: () => router.push(labRoutes.home),
  });

  return (
    <div className="mx-auto max-w-4xl space-y-4" lang="en" data-testid="assessment-result">
      <section className="flex flex-wrap items-center gap-6 rounded-card border border-line bg-surface p-6 shadow-card">
        <ScoreRing score={r.score} total={r.totalPoints} />
        <div className="min-w-0 flex-1">
          <Badge tone="violet">{graded ? c.graded_chip : c.submitted_chip}</Badge>
          <h1 className="mt-2 text-title font-semibold text-ink">{a.title}</h1>
          <p className="mt-1 text-body text-muted" data-testid="result-line">{line}</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <button type="button" className={labButton.action} onClick={practiseFree} disabled={practise.isPending}>{c.practise_free}</button>
            <Link href={labRoutes.home} className={labButton.outline}>{c.back}</Link>
          </div>
        </div>
      </section>

      <section className="rounded-card border border-line bg-surface shadow-card" aria-labelledby="result-tasks">
        <h2 id="result-tasks" className="border-b border-line px-6 py-4 text-heading font-semibold text-ink">{c.tasks}</h2>
        <ol className="divide-y divide-line">
          {r.tasks.map((t, i) => {
            const def = taskText(t.taskId);
            const pass = t.status === "pass";
            return (
              <li key={t.taskId} className={cn("flex items-start gap-3 px-6 py-3", !pass && "bg-danger-faint")} data-testid={`result-task-${t.taskId}`}>
                <span className={cn("mt-0.5 flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full", pass ? "bg-success-soft text-success" : "bg-danger-soft text-danger")}>
                  {pass ? <Check className="h-3.5 w-3.5" aria-hidden /> : <X className="h-3.5 w-3.5" aria-hidden />}
                </span>
                <div className="min-w-0 flex-1 text-body">
                  <p className="text-ink-soft">{def ? inline(def.textMd) : `Task ${i + 1}`}</p>
                  {!pass && t.message && <p className="mt-1 text-label text-danger">{inline(t.message)}</p>}
                </div>
                <span className="text-label text-muted" data-testid="result-points">
                  {t.metric && `${fill(c.metric_line, { name: t.metric.name, value: t.metric.value.toFixed(2) })} · `}{t.points} / {def?.points ?? t.points}
                </span>
              </li>
            );
          })}
        </ol>
      </section>

      {r.trainerFeedback ? (
        <section className="rounded-card border border-line bg-surface p-6 shadow-card" data-testid="result-feedback">
          <h2 className="text-heading font-semibold text-ink">{c.feedback_title}</h2>
          <p className="mt-2 whitespace-pre-line text-body text-ink-soft">{inline(r.trainerFeedback)}</p>
          {r.feedbackBy && <p className="mt-3 text-label text-muted">{fill(c.feedback_by, { name: r.feedbackBy, when: r.feedbackAt ? fmtDayTime(r.feedbackAt, now) : "" })}</p>}
        </section>
      ) : !graded && <p className="text-center text-label text-muted">{c.waiting_grade}</p>}
    </div>
  );
}
