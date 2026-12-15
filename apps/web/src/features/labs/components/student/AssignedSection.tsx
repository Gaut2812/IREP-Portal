"use client";

/**
 * "Assigned by your trainer" on Virtual Labs (UI reference p2, plan S1): one card per lab assessment, with the
 * chip, lines and button that its state calls for. Start and Continue go to the assessment intro (S5), graded
 * results to S7.
 */
import Link from "next/link";
import { Badge } from "@/components/ui";
import { fill, labsCopy } from "@/components/labs/copy";
import { cn } from "@/lib/cn";
import { useMyAssessments } from "../../api/queries";
import type { AssessmentForStudent } from "../../api/schemas";
import { dayDiff, fmtDayMonth, fmtDayTime } from "../../lib/format";
import { labRoutes } from "../../lib/routes";
import { labButton } from "../common/buttons";

const c = labsCopy.home;
const ORDER: Record<AssessmentForStudent["state"], number> = { in_progress: 0, open: 1, interrupted: 2, upcoming: 3, submitted: 4, graded: 5, missed: 6 };

const assessmentHref = labRoutes.assessment;
const resultHref = labRoutes.result;

export default function AssignedSection() {
  const { data, isPending, isError, refetch } = useMyAssessments();
  const list = [...(data ?? [])].sort((a, b) => ORDER[a.state] - ORDER[b.state]);
  const openCount = list.filter((a) => a.state === "open" || a.state === "in_progress").length;

  return (
    <section aria-labelledby="assigned-title" data-testid="assigned-section">
      <div className="mb-3 flex items-center gap-2">
        <h2 id="assigned-title" className="text-heading font-semibold text-ink">{c.assigned_title}</h2>
        {openCount > 0 && (
          <span className="rounded-full bg-danger px-2 py-px text-caption font-medium text-white" data-testid="assigned-open-count">
            {fill(c.open_count, { n: openCount })}
          </span>
        )}
      </div>
      {isPending && <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3" aria-busy="true">{[0, 1, 2].map((i) => <div key={i} className="h-52 animate-pulse rounded-card border border-line bg-surface" />)}</div>}
      {isError && (
        <p className="rounded-card border border-line bg-surface p-4 text-body text-muted">
          {c.assigned_error} <button type="button" onClick={() => refetch()} className="text-brand underline">{labsCopy.common.retry}</button>
        </p>
      )}
      {data && list.length === 0 && <p className="rounded-card border border-line bg-surface p-4 text-body text-muted">{c.assigned_empty}</p>}
      {list.length > 0 && (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {list.map((a) => <AssignedCard key={a.assessmentId} a={a} />)}
        </div>
      )}
    </section>
  );
}

/** Dates are judged against the server's clock (`serverNow`), so a wrong device clock does not move "today". */
export function AssignedCard({ a }: { a: AssessmentForStudent }) {
  const now = Date.parse(a.serverNow);
  const live = a.state === "open" || a.state === "in_progress";
  const closesToday = dayDiff(a.closesAt, now) === 0;
  const leftMin = a.deadlineAt ? Math.max(0, Math.floor((Date.parse(a.deadlineAt) - now) / 60_000)) : 0;

  const chip = {
    open: <Badge tone="success">{c.chip_open}</Badge>,
    in_progress: <Badge tone="success">{c.chip_in_progress}</Badge>,
    upcoming: <Badge tone="neutral">{c.chip_upcoming}</Badge>,
    interrupted: <Badge tone="danger">{c.chip_interrupted}</Badge>,
    graded: <Badge tone="violet">{fill(c.chip_graded, { score: a.score ?? 0, total: a.totalPoints })}</Badge>,
    submitted: <Badge tone="violet">{c.chip_submitted}</Badge>,
    missed: <Badge tone="neutral">{c.chip_missed}</Badge>,
  }[a.state];

  const done = a.state === "graded" || a.state === "submitted";
  const meta = done && a.submittedAt
    ? [fill(c.submitted_line, { date: fmtDayMonth(a.submittedAt), passed: a.tasksPassed ?? 0, tasks: a.tasks.length }), ...(a.hasFeedback ? [c.feedback_added] : [])].join(" · ")
    : fill(c.set_by, { name: a.setBy, tasks: a.tasks.length, points: a.totalPoints, min: a.timeLimitMin });

  let status: { text: string; tone: "warning" | "muted" | "danger" };
  if (a.state === "open") status = { text: fill(c.closes, { when: fmtDayTime(a.closesAt, now) }), tone: closesToday ? "warning" : "muted" };
  else if (a.state === "in_progress") status = { text: fill(c.in_progress_left, { min: leftMin }), tone: "warning" };
  else if (a.state === "upcoming") status = { text: fill(c.opens, { when: fmtDayTime(a.opensAt, now) }), tone: "muted" };
  else if (a.state === "interrupted") status = { text: c.interrupted_line, tone: "danger" };
  else status = { text: Date.parse(a.closesAt) <= now ? c.closed : fill(c.closes, { when: fmtDayTime(a.closesAt, now) }), tone: "muted" };

  const button = {
    open: <Link href={assessmentHref(a.assessmentId)} className={labButton.action} data-testid="start-assessment">{c.start_assessment}</Link>,
    in_progress: <Link href={assessmentHref(a.assessmentId)} className={labButton.action} data-testid="continue-assessment">{c.continue_assessment}</Link>,
    upcoming: <span className={labButton.muted} aria-disabled="true">{c.not_open_yet}</span>,
    interrupted: <span className={labButton.muted} aria-disabled="true">{c.waiting_for_trainer}</span>,
    graded: <Link href={resultHref(a.assessmentId)} className={labButton.outline} data-testid="view-result">{c.view_result}</Link>,
    submitted: <Link href={resultHref(a.assessmentId)} className={labButton.outline} data-testid="view-result">{c.view_result}</Link>,
    missed: <span className={labButton.muted} aria-disabled="true">{c.closed}</span>,
  }[a.state];

  return (
    <article lang="en" data-testid={`assigned-${a.assessmentId}`} data-state={a.state}
      className={cn("flex flex-col rounded-card border bg-surface p-5 shadow-card", live ? "border-action ring-1 ring-action" : "border-line")}>
      <div className="flex flex-wrap gap-1.5">
        <Badge tone="info">{labsCopy.kindChips[a.kind]}</Badge>
        {chip}
      </div>
      <h3 className="mt-3 text-heading font-semibold text-ink">{a.title}</h3>
      <p className="mt-2 text-body text-muted">{meta}</p>
      <p className={cn("mt-3 text-body", status.tone === "warning" ? "text-warning" : status.tone === "danger" ? "text-danger" : "text-muted")}>{status.text}</p>
      <div className="mt-auto pt-4"><div className="flex justify-end border-t border-line pt-3">{button}</div></div>
    </article>
  );
}
