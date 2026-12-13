"use client";

/**
 * Screen S5, assessment intro (UI reference p7): chips, title, brief, tasks with points; "Before you start" with
 * the rules from the data; the late-start note; Start (idempotent) goes to the session (S2, then S6).
 */
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Badge } from "@/components/ui";
import { fill, labError, labsCopy } from "@/components/labs/copy";
import { LabsApiError, newIdempotencyKey } from "../../api/client";
import { useStartAssessment } from "../../api/mutations";
import { useAssessment } from "../../api/queries";
import type { AssessmentForStudent } from "../../api/schemas";
import { dayDiff, fmtDayTime, fmtTime } from "../../lib/format";
import MiniMarkdown, { inline } from "../../lib/MiniMarkdown";
import { labRoutes } from "../../lib/routes";
import { useNow } from "../../lib/useNow";
import { cn } from "@/lib/cn";
import { labButton } from "../common/buttons";
import LabDialog from "../common/LabDialog";
import LabToast from "../common/LabToast";

const c = labsCopy.assessment;

export default function AssessmentIntro({ assessmentId }: { assessmentId: string }) {
  const q = useAssessment(assessmentId);
  if (q.isPending) return <p className="p-6 text-body text-muted" lang="en">{labsCopy.common.loading}</p>;
  if (!q.data) {
    return (
      <div className="mx-auto max-w-lg rounded-card border border-line bg-surface p-6 text-center shadow-card" lang="en">
        <p className="text-body text-muted">{q.error instanceof LabsApiError && q.error.status === 404 ? c.not_found : labsCopy.common.something_wrong}</p>
        <Link href={labRoutes.home} className={`${labButton.outline} mt-4`}>{c.back}</Link>
      </div>
    );
  }
  return <Intro a={q.data} fetchedAt={q.dataUpdatedAt} />;
}

function Intro({ a, fetchedAt }: { a: AssessmentForStudent; fetchedAt: number }) {
  const router = useRouter();
  const start = useStartAssessment();
  const now = useNow(30_000) + (Date.parse(a.serverNow) - fetchedAt);
  const [practiceRunning, setPracticeRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const closes = Date.parse(a.closesAt);
  const minutesUntilClose = Math.floor((closes - now) / 60_000);
  const late = a.state === "open" && closes - now < (a.timeLimitMin + 60) * 60_000;
  const shortStart = a.state === "open" && minutesUntilClose < a.timeLimitMin;
  const latest = closes - a.timeLimitMin * 60_000;

  const go = (stopActive = false) => {
    start.mutate({ assessmentId: a.assessmentId, idempotencyKey: newIdempotencyKey(), stopActive }, {
      onSuccess: (s) => router.push(labRoutes.session(s.sessionId)),
      onError: (e) => {
        if (e instanceof LabsApiError && e.code === "PRACTICE_RUNNING") setPracticeRunning(true);
        else setError(e instanceof LabsApiError ? labError(e.code) : labsCopy.common.something_wrong);
      },
    });
  };

  const whenChip = a.state === "open" || a.state === "in_progress"
    ? <Badge tone="success">{fill(c.open_until, { when: dayDiff(a.closesAt, now) === 0 ? `${fmtTime(a.closesAt)} today` : fmtDayTime(a.closesAt, now) })}</Badge>
    : a.state === "upcoming" ? <Badge tone="neutral">{fill(c.opens, { when: fmtDayTime(a.opensAt, now) })}</Badge>
    : <Badge tone="neutral">{c.closed}</Badge>;

  const action = (() => {
    switch (a.state) {
      case "open":
        return <button type="button" className={cn(labButton.action, "h-11 w-full")} disabled={start.isPending} onClick={() => go()} data-testid="intro-start">
          {start.isPending ? c.starting : shortStart ? fill(c.start_short, { min: Math.max(0, minutesUntilClose) }) : fill(c.start, { min: a.timeLimitMin })}
        </button>;
      case "in_progress":
        return a.sessionId
          ? <Link href={labRoutes.session(a.sessionId)} className={labButton.action} data-testid="intro-continue">{c.continue}</Link>
          : <button type="button" className={labButton.action} onClick={() => go()} data-testid="intro-continue">{c.continue}</button>;
      case "graded": case "submitted":
        return <Link href={labRoutes.result(a.assessmentId)} className={labButton.outline}>{c.view_result}</Link>;
      case "upcoming":
        return <span className={labButton.muted} aria-disabled="true">{labsCopy.home.not_open_yet}</span>;
      default:
        return null;
    }
  })();

  const rules = [
    fill(c.rule_time, { min: a.timeLimitMin }),
    fill(c.rule_checks, { n: a.selfChecksAllowed }),
    fill((a.attemptsAllowed ?? 1) === 1 ? c.rule_attempts : c.rule_attempts_many, { n: a.attemptsAllowed ?? 1 }),
    c.rule_transfer,
    c.rule_view,
  ];

  return (
    <div className="mx-auto max-w-6xl space-y-4" lang="en" data-testid="assessment-intro">
      <Link href={labRoutes.home} className="inline-flex items-center gap-1.5 text-body text-brand hover:underline">
        <ArrowLeft className="h-4 w-4" aria-hidden />{labsCopy.launch.back}
      </Link>
      <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
        <article className="rounded-card border border-line bg-surface p-6 shadow-card">
          <div className="flex flex-wrap gap-1.5">
            <Badge tone="violet">{c.chip}</Badge>
            <Badge tone="info">{labsCopy.kindChips[a.kind]}</Badge>
            {whenChip}
          </div>
          <h1 className="mt-3 text-title font-semibold text-ink">{a.title}</h1>
          <p className="mt-1 text-body text-muted">{[fill(c.set_by, { name: a.setBy }), a.batchName].filter(Boolean).join(" · ")}</p>
          <MiniMarkdown text={a.briefMd} className="mt-4 text-body text-ink-soft" />
          <h2 className="mt-6 text-heading font-semibold text-ink">{fill(c.tasks_title, { points: a.totalPoints })}</h2>
          <ol className="mt-3 divide-y divide-line rounded-card border border-line" data-testid="intro-tasks">
            {a.tasks.map((t) => (
              <li key={t.taskId} className="flex items-start gap-3 px-4 py-3 text-body">
                <span className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full bg-brand-soft text-label text-brand">{t.ordinal}</span>
                <span className="flex-1 text-ink-soft">{inline(t.textMd)}</span>
                <span className="text-label text-muted">{fill(c.points, { n: t.points })}</span>
              </li>
            ))}
          </ol>
        </article>
        <aside className="space-y-4">
          <section className="rounded-card border border-line bg-surface p-6 shadow-card" data-testid="intro-rules">
            <h2 className="text-heading font-semibold text-ink">{c.before_title}</h2>
            <ul className="mt-3 space-y-2.5 text-body text-ink-soft">
              {rules.map((r) => <li key={r} className="flex gap-2"><span className="mt-2 h-1.5 w-1.5 flex-shrink-0 rounded-full bg-brand" aria-hidden /><span>{inline(r)}</span></li>)}
            </ul>
            {late && latest > now && (
              <p className="mt-4 rounded-tile bg-warning-soft px-3 py-2 text-label text-warning" data-testid="late-note">
                {fill(c.late_note, { close: fmtTime(a.closesAt), latest: fmtTime(latest), min: a.timeLimitMin })}
              </p>
            )}
            {a.state === "interrupted" && <p className="mt-4 rounded-tile bg-danger-soft px-3 py-2 text-label text-danger">{c.interrupted}</p>}
            <div className="mt-5 flex justify-end">{action}</div>
          </section>
        </aside>
      </div>
      {practiceRunning && (
        <LabDialog eyebrow={labsCopy.states.running_eyebrow} title={c.practice_running_title} onClose={() => setPracticeRunning(false)} testId="intro-practice-running"
          actions={<>
            <button type="button" className={labButton.secondary} onClick={() => setPracticeRunning(false)}>{labsCopy.common.cancel}</button>
            <button type="button" className={labButton.danger} onClick={() => { setPracticeRunning(false); go(true); }} data-testid="intro-stop-and-start">{c.stop_and_start}</button>
          </>}>
          <p>{c.practice_running_body}</p>
        </LabDialog>
      )}
      {error && <LabToast text={error} tone="error" onDone={() => setError(null)} />}
    </div>
  );
}
