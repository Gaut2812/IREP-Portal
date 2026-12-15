"use client";

/**
 * T2 Assessments (UI reference p11): the table, then the builder card for a new or edited assessment.
 * Results open T3; Edit and "New lab assessment" open the builder.
 */
import { useState } from "react";
import { Badge } from "@/components/ui";
import { fill, labsCopy } from "@/components/labs/copy";
import { useTrainerAssessments } from "../../api/queries";
import type { AssessmentSummary, Batch } from "../../api/schemas";
import { fmtWindow } from "../../lib/format";
import { useNow } from "../../lib/useNow";
import { labButton } from "../common/buttons";
import Builder from "./Builder";

const b = labsCopy.board;

const STATUS: Record<AssessmentSummary["status"], { tone: "success" | "info" | "neutral"; label: string }> = {
  open: { tone: "success", label: b.st_open }, scheduled: { tone: "info", label: b.st_scheduled },
  closed: { tone: "neutral", label: b.st_closed }, draft: { tone: "neutral", label: b.st_draft },
};

export default function AssessmentsTab({ batch, edit, onEdit, onResults, say }: {
  batch?: Batch; edit: string | null; onEdit: (id: string | null) => void; onResults: (id: string) => void;
  say: (text: string, tone?: "info" | "error") => void;
}) {
  const q = useTrainerAssessments(batch?.batchId);
  const now = useNow();
  // A new draft gets its id on the first save; keep the same builder (and its open test sheet) mounted.
  const [createdId, setCreatedId] = useState<string | null>(null);
  return (
    <div className="space-y-6">
      <div className="flex justify-end">
        <button type="button" className={labButton.action} onClick={() => onEdit("new")} data-testid="new-assessment">{b.new_assessment}</button>
      </div>
      <div className="overflow-x-auto rounded-card border border-line bg-surface shadow-card">
        <table className="w-full text-body" data-testid="assessments-table">
          <thead>
            <tr className="border-b border-line text-left text-label text-muted">
              <th className="px-4 py-2.5 font-medium">{b.col_assessment}</th><th className="font-medium">{b.col_env}</th><th className="font-medium">{b.col_window}</th>
              <th className="font-medium">{b.col_submitted}</th><th className="font-medium">{b.col_average}</th><th className="font-medium">{b.col_status}</th>
              <th className="pr-4 text-right font-medium">{b.col_actions}</th>
            </tr>
          </thead>
          <tbody>
            {(q.data ?? []).map((a) => (
              <tr key={a.assessmentId} className="border-b border-line-soft" data-testid={`assessment-row-${a.assessmentId}`}>
                <td className="px-4 py-2.5">
                  <p className="font-semibold text-ink">{a.title}</p>
                  <p className="text-caption text-muted">{fill(b.meta, { tasks: a.tasks, points: a.points, min: a.timeLimitMin })}</p>
                </td>
                <td className="text-ink-soft">{a.kind === "linux" ? b.linux : b.docker}</td>
                <td className="whitespace-nowrap text-ink-soft">{fmtWindow(a.opensAt, a.closesAt, now)}</td>
                <td>{a.status === "draft" || a.status === "scheduled" ? "—" : `${a.submitted} / ${a.total}`}</td>
                <td>{a.avgScore === null || a.avgScore === undefined ? "—" : `${a.avgScore} / ${a.points}`}</td>
                <td><Badge tone={STATUS[a.status].tone}>{STATUS[a.status].label}</Badge></td>
                <td className="pr-4 text-right">
                  {a.status === "open" || a.status === "closed"
                    ? <button type="button" className={labButton.row} onClick={() => onResults(a.assessmentId)} data-testid="open-results">{b.results}</button>
                    : <button type="button" className={labButton.row} onClick={() => onEdit(a.assessmentId)} data-testid="edit-assessment">{b.edit}</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {edit && batch && <Builder key={edit === createdId ? "new" : edit} id={edit} batch={batch} onClose={() => onEdit(null)}
        onSaved={(id) => { setCreatedId(id); onEdit(id); }} say={say} />}
    </div>
  );
}
