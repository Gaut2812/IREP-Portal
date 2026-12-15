"use client";

/**
 * S6 left panel (UI reference p8): "Set by" line, the brief, task cards with the last check's result, the grading
 * note, and "Checks left: 2 of 3" with "Check my work".
 *
 * AI Notebook (plan §5.4): checks run the saved notebook in a fresh kernel, so the notebook is saved first
 * (`beforeCheck`), a banner explains it until the student closes it, and the Datasets and Variables panels sit
 * under the tasks (`extra`).
 */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Check, Info, X } from "lucide-react";
import { type ReactNode, useState } from "react";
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
  if (st === "fail") return <p className="mt-0.5 text-label text-danger" data-testid="task-message">{inline(fill(c.task_fail, { message: r?.message ?? "" }))}</p>;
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

const BANNER_KEY = "irep.labs.notebook-check-banner";

/** "Checks run your saved notebook…": shown until the student closes it once (per browser). */
function NotebookCheckBanner() {
  const [open, setOpen] = useState(() => { try { return localStorage.getItem(BANNER_KEY) !== "closed"; } catch { return true; } });
  if (!open) return null;
  const close = () => { setOpen(false); try { localStorage.setItem(BANNER_KEY, "closed"); } catch { /* private mode: shows again next time */ } };
  return (
    <div role="note" className="flex items-start gap-2 rounded-card border border-line bg-info-soft p-3 text-label text-ink-soft" data-testid="nb-check-banner">
      <Info className="mt-0.5 h-4 w-4 flex-shrink-0 text-info" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="font-semibold text-ink">{c.nb_banner}</p>
        <p className="mt-0.5">{c.nb_banner_body}</p>
      </div>
      <button type="button" className="rounded-tile px-2 py-0.5 text-label text-brand hover:bg-surface" onClick={close}>{c.nb_banner_ok}</button>
    </div>
  );
}

export default function TaskPanel({ a, onMessage, beforeCheck, extra }: {
  a: AssessmentForStudent; onMessage: (text: string, tone?: "info" | "error") => void;
  /** Runs before a check: the AI Notebook saves its notebooks. */
  beforeCheck?(): Promise<void>;
  extra?: ReactNode;
}) {
  const qc = useQueryClient();
  const notebook = a.kind === "ai_notebook";
  const check = useMutation({
    mutationFn: async () => { await beforeCheck?.(); return labsApi.selfCheck(a.assessmentId); },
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
        {notebook && <NotebookCheckBanner />}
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
        <p className="text-label text-muted">{notebook ? c.grading_note_notebook : a.kind === "docker_k8s" ? c.grading_note_docker : c.grading_note_linux}</p>
        {extra && <div className="-mx-4 border-t border-line">{extra}</div>}
      </div>
      <div className="flex items-center justify-between gap-2 border-t border-line px-4 py-3">
        <span className="text-label text-muted" data-testid="checks-left">{inline(fill(c.checks_left, { left, total: a.selfChecksAllowed }))}</span>
        <button type="button" className={labButton.outline} disabled={check.isPending || left === 0} onClick={() => check.mutate()} data-testid="check-work">
          {check.isPending ? (notebook ? c.checking_notebook : c.checking) : c.check_work}
        </button>
      </div>
    </aside>
  );
}
