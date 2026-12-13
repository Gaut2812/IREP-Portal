"use client";

/**
 * S6 left panel (UI reference p8): "Set by" line, the brief, task cards with the last check's result, the grading
 * note, and "Checks left: 2 of 3" with "Check my work".
 */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Check, X } from "lucide-react";
import { fill, labError, labsCopy } from "@/components/labs/copy";
import { cn } from "@/lib/cn";
import { LabsApiError } from "../../api/client";
import { labsApi } from "../../api/endpoints";
import { labsKeys } from "../../api/queries";
import type { AssessmentForStudent, TaskResult } from "../../api/schemas";
import MiniMarkdown, { inline } from "../../lib/MiniMarkdown";
import { labButton } from "../common/buttons";

const c = labsCopy.assessment;

/** The status line under a task; the circle on the left carries the icon (p8). */
function TaskStatus({ r }: { r?: TaskResult }) {
  const st = r?.status ?? "not_checked";
  if (st === "pass") return <p className="mt-0.5 text-label text-success">{c.task_pass}</p>;
  if (st === "fail") return <p className="mt-0.5 text-label text-danger">{fill(c.task_fail, { message: r?.message ?? "" })}</p>;
  if (st === "error") return <p className="mt-0.5 text-label text-warning">{c.task_error}</p>;
  return <p className="mt-0.5 text-label text-muted">{c.task_not_checked}</p>;
}

/** ✓ in a green circle, ✕ in a red one, ! for a check that could not run, an empty ring before any check. */
function StatusMark({ r }: { r?: TaskResult }) {
  const st = r?.status ?? "not_checked";
  const ring = "flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full";
  if (st === "pass") return <span className={cn(ring, "bg-success-soft text-success")}><Check className="h-3.5 w-3.5" aria-hidden /></span>;
  if (st === "fail") return <span className={cn(ring, "bg-danger-soft text-danger")}><X className="h-3.5 w-3.5" aria-hidden /></span>;
  if (st === "error") return <span className={cn(ring, "bg-warning-soft text-warning")}><AlertTriangle className="h-3.5 w-3.5" aria-hidden /></span>;
  return <span className={cn(ring, "border-2 border-line")} aria-hidden />;
}

export default function TaskPanel({ a, onMessage }: { a: AssessmentForStudent; onMessage: (text: string, tone?: "info" | "error") => void }) {
  const qc = useQueryClient();
  const check = useMutation({
    mutationFn: () => labsApi.selfCheck(a.assessmentId),
    onSuccess: (r) => qc.setQueryData<AssessmentForStudent>(labsKeys.assessment(a.assessmentId), (old) => (old ? { ...old, lastCheck: r.tasks, selfChecksUsed: r.selfChecksUsed } : old)),
    onError: (e) => {
      onMessage(e instanceof LabsApiError ? labError(e.code) : labsCopy.common.something_wrong, "error");
      qc.invalidateQueries({ queryKey: labsKeys.assessment(a.assessmentId) });
    },
  });
  const left = Math.max(0, a.selfChecksAllowed - a.selfChecksUsed);
  const result = (taskId: string) => a.lastCheck?.find((r) => r.taskId === taskId);

  return (
    <aside className="flex h-full min-h-0 flex-col bg-surface" data-testid="task-panel">
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
        <p className="text-label text-muted">
          {inline(fill(c.set_by, { name: `**${a.setBy}**` }))}
          {[a.batchName, fill(c.points_total, { n: a.totalPoints })].filter(Boolean).map((x) => ` · ${x}`).join("")}
        </p>
        <MiniMarkdown text={a.briefMd} className="text-body text-ink-soft" />
        <h2 className="text-body font-semibold text-ink">{c.panel_tasks}</h2>
        <ol className="space-y-2">
          {a.tasks.map((t) => {
            const r = result(t.taskId);
            return (
              <li key={t.taskId} data-testid={`task-${t.taskId}`} data-status={r?.status ?? "not_checked"}
                className={cn("rounded-card border p-3", r?.status === "fail" ? "border-danger-line bg-danger-faint" : "border-line")}>
                <div className="flex items-start gap-3 text-body">
                  <StatusMark r={r} />
                  <div className="min-w-0 flex-1">
                    <p className="text-ink"><span className="sr-only">{t.ordinal}. </span>{inline(t.textMd)}</p>
                    <TaskStatus r={r} />
                  </div>
                  <span className="text-caption text-muted">{fill(c.points, { n: t.points })}</span>
                </div>
              </li>
            );
          })}
        </ol>
        <p className="text-label text-muted">{a.kind === "docker_k8s" ? c.grading_note_docker : c.grading_note_linux}</p>
      </div>
      <div className="flex items-center justify-between gap-2 border-t border-line px-4 py-3">
        <span className="text-label text-muted" data-testid="checks-left">{inline(fill(c.checks_left, { left, total: a.selfChecksAllowed }))}</span>
        <button type="button" className={labButton.outline} disabled={check.isPending || left === 0} onClick={() => check.mutate()} data-testid="check-work">
          {check.isPending ? c.checking : c.check_work}
        </button>
      </div>
    </aside>
  );
}
