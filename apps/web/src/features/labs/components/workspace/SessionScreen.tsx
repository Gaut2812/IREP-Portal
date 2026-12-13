"use client";

/**
 * `/student/labs/sessions/[id]`: S2 while the lab starts, S3 (practice) or S6 (assessment) once it runs, and the S4
 * end cards when it stops or fails. An assessment that ends by submitting goes to its result (S7). State comes from
 * the events socket; while that is down, from polling (1 s while starting, 5 s while running).
 */
import { useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { fill, labsCopy } from "@/components/labs/copy";
import { LabsApiError, newIdempotencyKey } from "../../api/client";
import { labsApi } from "../../api/endpoints";
import { useStartPractice } from "../../api/mutations";
import { labsKeys } from "../../api/queries";
import type { LabSession, SubmissionResult } from "../../api/schemas";
import { fmtTime } from "../../lib/format";
import { labRoutes } from "../../lib/routes";
import { useSessionEvents } from "../../lib/useSessionEvents";
import { labButton } from "../common/buttons";
import MaintenanceStrip from "../common/MaintenanceStrip";
import { saveBlob } from "./FilePanel";
import LaunchProgress from "./LaunchProgress";
import Workspace, { fmtDuration } from "./Workspace";

const LIVE = new Set(["running", "idle"]);
const OVER = new Set(["stopped", "failed", "stopping"]);

export default function SessionScreen({ sessionId }: { sessionId: string }) {
  const router = useRouter();
  const events = useSessionEvents(sessionId);
  const q = useQuery({
    queryKey: labsKeys.session(sessionId),
    queryFn: () => labsApi.session(sessionId),
    refetchInterval: (query) => {
      const st = query.state.data?.state;
      if (!st || OVER.has(st)) return false;
      if (events.connected) return false;
      return LIVE.has(st) ? 5000 : 1000;
    },
  });
  const s = q.data;

  // at 0:00 the work is submitted for the student: say so first (UI reference p6, "Time up"); a submit by the
  // student goes straight to the result (S7)
  const timeUp = s?.mode === "assessment" && !!s.assessmentId && (!!events.submitted?.auto || (s.state === "stopped" && s.endReason === "time_up"));
  const toResult = !timeUp && s?.mode === "assessment" && s.assessmentId && (events.submitted || (s.state === "stopped" && s.endReason === "submitted"));
  useEffect(() => {
    if (toResult && s?.assessmentId) router.replace(labRoutes.result(s.assessmentId));
  }, [toResult, s?.assessmentId, router]);

  if (q.isPending) return <p className="p-6 text-body text-muted" lang="en">{labsCopy.common.loading}</p>;
  if (q.isError || !s) {
    const notFound = q.error instanceof LabsApiError && q.error.status === 404;
    return (
      <div className="mx-auto max-w-lg rounded-card border border-line bg-surface p-6 text-center shadow-card" lang="en">
        <p className="text-body text-muted">{notFound ? labsCopy.ended.not_found : labsCopy.common.something_wrong}</p>
        <Link href={labRoutes.home} className={`${labButton.outline} mt-4`}>{labsCopy.common.back_to_labs}</Link>
      </div>
    );
  }
  const skewMs = Date.parse(s.serverNow) - q.dataUpdatedAt;

  return (
    <div className="space-y-3">
      <MaintenanceStrip />
      {timeUp ? <TimeUpCard assessmentId={s.assessmentId!} result={events.submitted?.result} />
        : toResult ? <p className="p-6 text-body text-muted" lang="en">{labsCopy.common.loading}</p>
        : LIVE.has(s.state) ? <Workspace session={s} skewMs={skewMs} events={events} />
        : OVER.has(s.state) ? <EndedCard session={s} />
        : <LaunchProgress session={s} />}
    </div>
  );
}

/** "Time is up. Your work was submitted." with the auto-graded score, then a link to the result page. */
export function TimeUpCard({ assessmentId, result }: { assessmentId: string; result?: SubmissionResult }) {
  const a = labsCopy.assessment;
  const q = useQuery({ queryKey: labsKeys.myResult(assessmentId), queryFn: () => labsApi.myResult(assessmentId), enabled: !result });
  const r = result ?? q.data;
  return (
    <section className="mx-auto max-w-xl rounded-card border border-line bg-surface p-6 shadow-card" lang="en" data-testid="time-up">
      <p className="text-caption font-medium text-muted">{a.timeup_eyebrow}</p>
      <h1 className="mt-1 text-title font-semibold text-ink">{a.timeup_title}</h1>
      {r && (
        <p className="mt-3 text-body text-ink-soft">
          {fill(a.timeup_line, { time: fmtTime(r.submittedAt) })}
          <span className="font-semibold text-ink">{fill(a.timeup_score, { score: r.score, total: r.totalPoints })}</span>.
        </p>
      )}
      <div className="mt-5 flex justify-end">
        <Link href={labRoutes.result(assessmentId)} className={labButton.action} data-testid="see-result">{a.see_result}</Link>
      </div>
    </section>
  );
}

/** Home folder size for the end card: "0.4 GB" from 100 MB up, "12 MB", or "under 1 MB". */
export function homeSize(mb: number): string {
  if (mb < 1) return "under 1 MB";
  return mb >= 100 ? `${Math.round(mb / 102.4) / 10} GB` : `${Math.round(mb)} MB`;
}

export function EndedCard({ session: s }: { session: LabSession }) {
  const router = useRouter();
  const start = useStartPractice();
  const e = labsCopy.ended;
  const l = labsCopy.launch;
  const reason = s.endReason ?? s.failReason;
  const ranMs = s.startedAt && s.endedAt ? Date.parse(s.endedAt) - Date.parse(s.startedAt) : 0;

  let title: string = e.stopped_title;
  let body: string | null = s.endedAt
    ? fill(reason === "user_stop" ? e.stopped_line_you : e.stopped_line, { time: fmtTime(s.endedAt), duration: fmtDuration(ranMs), size: homeSize(s.homeRestoreMb ?? 0) })
    : null;
  let quote: string | null = null;
  const byTrainer = reason === "trainer_stop";
  if (byTrainer) { title = fill(e.trainer_title, { name: s.endedBy ?? s.trainerMessage?.from ?? e.your_trainer }); quote = s.endNote ?? null; body = quote ? null : body; }
  else if (reason === "idle") body = `${body ?? ""} ${fill(e.stopped_reason_idle, { min: s.idleStopAfterMin ?? 20 })}`.trim();
  else if (reason === "max_age") body = `${body ?? ""} ${e.stopped_reason_max}`.trim();
  else if (reason === "host_lost") { title = e.lost_title; body = s.mode === "assessment" ? labsCopy.assessment.interrupted : e.lost_body; }
  else if (reason === "admin_kill") title = e.admin_title;
  else if (reason === "queue_timeout") { title = l.failed_title; body = l.failed_queue; }
  else if (reason === "spawn_error") { title = l.failed_title; body = l.failed_spawn; }

  const again = () => start.mutate({ kind: s.kind, idempotencyKey: newIdempotencyKey() }, { onSuccess: (n) => router.push(labRoutes.session(n.sessionId)) });
  const download = async () => { try { saveBlob(await labsApi.savedHome(s.kind), "home.zip"); } catch { /* the button stays */ } };

  return (
    <section className="mx-auto max-w-xl rounded-card border border-line bg-surface p-6 shadow-card" lang="en" data-testid="lab-ended" data-reason={reason}>
      <p className="text-caption font-medium text-muted">{byTrainer ? e.eyebrow_trainer : e.eyebrow}</p>
      <h1 className="mt-1 text-title font-semibold text-ink">{title}</h1>
      {quote && <p className="mt-3 text-body text-ink-soft">“{quote}”</p>}
      {body && <p className="mt-3 text-body text-ink-soft">{body}</p>}
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        {byTrainer ? <Link href={labRoutes.home} className={labButton.action}>{e.back_long}</Link> : <>
        {s.mode === "practice" && (
          <button type="button" className={labButton.secondary} onClick={download} data-testid="ended-download">
            <Download className="h-3.5 w-3.5" aria-hidden />{e.download}
          </button>
        )}
        <Link href={labRoutes.home} className={labButton.outline}>{e.back}</Link>
        {s.mode === "practice" && (
          <button type="button" className={labButton.action} disabled={start.isPending} onClick={again} data-testid="ended-again">
            {reason === "queue_timeout" || reason === "spawn_error" ? l.try_again : e.start_again}
          </button>
        )}
        </>}
      </div>
    </section>
  );
}
