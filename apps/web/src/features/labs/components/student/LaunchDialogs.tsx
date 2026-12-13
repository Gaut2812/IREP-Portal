"use client";

/**
 * The two dialogs a practice launch can end in (UI reference p6, plan S4): weekly time used up, and one lab
 * already running.
 */
import Link from "next/link";
import { fill, labsCopy } from "@/components/labs/copy";
import { LabsApiError } from "../../api/client";
import { useCreateLabRequest } from "../../api/mutations";
import { useLabUsage, useMyLabRequests } from "../../api/queries";
import { fmtTime, fmtWeekday } from "../../lib/format";
import { labRoutes } from "../../lib/routes";
import { labButton } from "../common/buttons";
import LabDialog from "../common/LabDialog";

const s = labsCopy.states;

export function WeeklyLimitDialog({ onClose }: { onClose: () => void }) {
  const usage = useLabUsage().data;
  const requests = useMyLabRequests().data;
  const ask = useCreateLabRequest();
  const pending = requests?.some((r) => r.type === "extra_time" && r.status === "pending");
  const sent = pending || ask.isSuccess || (ask.error instanceof LabsApiError && ask.error.status === 409);
  const weekly = usage?.weekly;

  return (
    // one action, as in UI reference p6; the dialog's × and Escape close it
    <LabDialog eyebrow={s.weekly_eyebrow} title={s.weekly_title} onClose={onClose} testId="weekly-limit-dialog"
      actions={
        <>
          {sent ? (
            <span className={labButton.muted} role="status" data-testid="request-sent">{s.request_sent}</span>
          ) : (
            <button type="button" data-autofocus className={labButton.outline} disabled={ask.isPending} data-testid="ask-more-time"
              onClick={() => ask.mutate({ type: "extra_time", reason: s.request_reason })}>
              {ask.isPending ? s.asking : s.ask_more_time}
            </button>
          )}
        </>
      }>
      {weekly && (
        <p className="text-body text-muted">
          {fill(s.weekly_body, { used: weekly.usedMin, limit: weekly.limitMin, day: fmtWeekday(weekly.resetsAt), time: fmtTime(weekly.resetsAt) })}
        </p>
      )}
      {ask.isError && !sent && <p className="mt-2 text-body text-danger">{labsCopy.common.something_wrong}</p>}
    </LabDialog>
  );
}

export function PracticeRunningDialog({ runningId, runningKind, title, busy, onStopAndLaunch, onClose }: {
  runningId?: string; runningKind?: string; title: string; busy: boolean; onStopAndLaunch: () => void; onClose: () => void;
}) {
  const kind = (runningKind && labsCopy.kinds[runningKind as keyof typeof labsCopy.kinds]) || labsCopy.kindChips.linux;
  return (
    <LabDialog eyebrow={s.running_eyebrow} title={s.running_title} onClose={onClose} testId="practice-running-dialog"
      actions={
        <>
          {runningId && <Link href={labRoutes.session(runningId)} className={labButton.outline} data-autofocus>{s.go_to_running}</Link>}
          <button type="button" className={labButton.danger} disabled={busy} onClick={onStopAndLaunch} data-testid="stop-and-launch">{s.stop_and_launch}</button>
        </>
      }>
      <p className="text-body text-muted">{fill(s.running_body, { kind, title })}</p>
    </LabDialog>
  );
}
