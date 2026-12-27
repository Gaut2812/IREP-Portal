"use client";

import Link from "next/link";
import { ClipboardCheck } from "lucide-react";
import { base, type Project as Assignment } from "./model";
import { useCallback, useEffect, useState } from "react";
import { Button, Card, Field, Input } from "@/components/ui";
import { Dialog, ProjectDetails } from "@/components/portfolio/Showcase";
import { message, type Project } from "@/components/portfolio/types";
import { fetchApi } from "@/lib/api";

interface Submission {
  project: Project;
  student: string;
  submission_id: string;
  evidence: string;
}
const path = "/trainer/portfolio/reviews";

export default function PortfolioReviews({
  projects,
  onOtherReviews,
  teamId,
  refresh,
}: {
  projects: Assignment[];
  teamId?: string;
  onOtherReviews?: (count: number) => void;
  refresh: () => void;
}) {
  const [rows, setRows] = useState<Submission[]>([]);
  const [current, setCurrent] = useState<Submission>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const load = useCallback(() => {
    fetchApi<{ reviews: Submission[] }>(path)
      .then((result) => {
        onOtherReviews?.(result.reviews.filter((r) => !r.project.team_id).length);
        setRows(result.reviews.filter((r) => !teamId || r.project.team_id === teamId));
      })
      .catch((e) => setError(message(e)));
  }, [teamId, onOtherReviews]);
  useEffect(() => {
    load();
    window.addEventListener("focus", load);
    const timer = setInterval(load, 15000);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", load);
    };
  }, [load]);
  const warning = error && (
    <p role="alert" className="text-danger text-label">
      {error}
    </p>
  );
  const pending = projects.filter((p) => p.task_reviews || p.can_approve);
  return (
    <Card className="mb-4 space-y-3">
      <h2 className="flex items-center gap-2 font-semibold text-base">
        <ClipboardCheck className="text-brand" size={18} />
        Pending Reviews
      </h2>
      {!pending.length && !rows.length && !error && <p className="text-muted">No submissions awaiting review.</p>}
      {pending.map((p) => (
        <div className="flex flex-wrap gap-3 items-center" key={p.id}>
          <strong className="mr-auto">{p.project_title}</strong>
          {p.task_reviews > 0 && (
            <Link className="text-brand font-semibold" href={base + "/" + p.id + "?tab=board"}>
              Review tasks ({p.task_reviews})
            </Link>
          )}
          {p.can_approve && !teamId && (
            <Link className="text-brand font-semibold" href={base + "/" + p.id + "?tab=evaluation"}>
              Review final approval
            </Link>
          )}
          {p.can_approve && teamId && <span>Ready for final approval</span>}
        </div>
      ))}
      {!current && warning}
      {rows.map((row) => (
        <div className="flex flex-wrap items-center justify-between gap-2 text-body" key={row.submission_id}>
          <p className="[overflow-wrap:anywhere]">
            <strong>{row.student}</strong> · {row.project.title}
          </p>
          <Button
            size="sm"
            onClick={() => {
              setCurrent(row);
              setError("");
            }}
          >
            Review evidence
          </Button>
        </div>
      ))}
      {current && (
        <Dialog
          title={current.project.title}
          busy={busy}
          close={() => {
            setCurrent(undefined);
            setError("");
            load();
          }}
        >
          <div className="p-3 bg-[var(--tr-soft)] rounded-tile">
            <strong>Evidence from {current.student}</strong>
            <p className="whitespace-pre-wrap">{current.evidence}</p>
          </div>
          <ProjectDetails project={current.project} trainer />
          <form
            className="space-y-3"
            onSubmit={async (event) => {
              event.preventDefault();
              const decision = ((event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement)?.value;
              if (!decision || busy) return;
              const form = new FormData(event.currentTarget);
              const score = form.get("score");
              const feedback = [
                form.get("feedback"),
                form.get("improvements") && "Next steps\n" + form.get("improvements"),
              ]
                .filter(Boolean)
                .join("\n\n");
              if (decision === "approved" && !score) {
                setError("Enter a project score to approve.");
                return;
              }
              setBusy(true);
              try {
                await fetchApi(path + "/" + current.project.id, {
                  method: "POST",
                  body: JSON.stringify({
                    decision,
                    submission_id: current.submission_id,
                    feedback,
                    score: decision === "approved" ? Number(score) : null,
                  }),
                });
                setCurrent(undefined);
                setError("");
                load();
                refresh();
              } catch (e) {
                setError(message(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            <Field label="Project score (%)" hint="Required for approval">
              <Input name="score" type="number" min={0} max={100} />
            </Field>
            <Field label="Trainer feedback" hint="Assess individual contribution and quality of work">
              <textarea
                className="w-full p-2 border border-line rounded-tile"
                name="feedback"
                required
                minLength={3}
                maxLength={2900}
              />
            </Field>
            <Field label="Suggested improvements">
              <textarea
                className="w-full p-2 border border-line rounded-tile"
                name="improvements"
                maxLength={1000}
              />
            </Field>
            <div className="flex gap-2 flex-wrap">
              <Button type="submit" disabled={busy} value="changes" variant="secondary">
                Request changes
              </Button>
              <Button type="submit" disabled={busy} value="approved">
                Approve project
              </Button>
            </div>
            {warning}
          </form>
        </Dialog>
      )}
    </Card>
  );
}
