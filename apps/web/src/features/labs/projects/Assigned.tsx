import { FolderOpen } from "lucide-react";
import { Badge, Button } from "@/components/ui";
import { date, type Assignment, type Snapshot, type TaskLimits } from "./model";

export const limitText = (l?: TaskLimits | null) =>
  l ? [l.cpu && l.cpu + " vCPU", l.ram && l.ram + " GB memory", l.minutes && l.minutes + " minutes per session", !l.gpu && "no GPU"].filter(Boolean).join(", ") : "";
export const evaluation = (v: Omit<Snapshot, "files">) =>
  [v.status, v.marks != null && v.marks + " of 100 marks", v.reviewed && "evaluated " + date(v.reviewed)].filter(Boolean).join(" · ");

/** An assignment with everything a student wants to know about it: what to do, the state, the evaluation and the next step. */
export default function Assigned({ task, versions, started, busy, disabled, start, open, submit }: {
  task: Assignment; versions: Omit<Snapshot, "files">[]; started: boolean; busy: boolean; disabled: boolean;
  start: () => void; open: () => void; submit: () => void;
}) {
  const last = versions.at(-1);
  const evaluated = versions.findLast((v) => v.feedback || v.marks != null);
  const again = last?.status === "Changes requested";
  const closed = !!task.status && task.status !== "open";
  const late = !last && task.due < new Date().toISOString().slice(0, 10);
  const newer = last && task.revision && last.revision && task.revision > last.revision;
  return (
    <article data-testid={"task-" + task.id} className="min-w-0 space-y-3 rounded-card border border-line bg-surface p-4 shadow-card">
      <div className="flex flex-wrap items-center gap-3">
        <FolderOpen size={24} className="shrink-0 text-brand" />
        <div className="mr-auto min-w-0">
          <h3 className="font-semibold">{task.title}</h3>
          <p>{task.trainer} · Due {date(task.due)} · {task.difficulty}</p>
        </div>
        {closed && <Badge>{task.status === "closed" ? "Closed" : "Archived"}</Badge>}
        {late && !closed && <Badge tone="warning">Overdue</Badge>}
        <Badge tone={again ? "warning" : ["Approved", "Completed"].includes(last?.status ?? "") ? "success" : last ? "brand" : "neutral"}>{last?.status ?? (started ? "In progress" : "Not started")}</Badge>
        {started
          ? <><Button variant={again ? "secondary" : "primary"} onClick={open}>Continue Lab</Button>
            {again ? <Button onClick={submit}>Resubmit Work</Button> : !last && !closed && <Button variant="secondary" onClick={submit}>Submit Work</Button>}</>
          : <Button disabled={disabled || closed} onClick={start}>{busy ? "Opening…" : "Start Lab"}</Button>}
      </div>
      {evaluated && (
        <div data-testid="evaluation" className={"rounded-tile border p-3 " + (again ? "border-warning-line bg-warning-faint" : "border-line bg-surface-2")}>
          <p><b className="font-semibold">{again && evaluated === last ? "Your trainer asks for changes" : "Your trainer’s evaluation"}</b> · {evaluation(evaluated)}</p>
          <p className="whitespace-pre-line">{evaluated.feedback}</p>
        </div>
      )}
      {newer && <p>The trainer changed this assignment after your submission. Read the details again.</p>}
      <details>
        <summary className="cursor-pointer text-brand">Assignment details</summary>
        <dl className="mt-2 grid gap-x-4 gap-y-1 sm:grid-cols-[auto_1fr]">
          <dt className="text-muted">Instructions</dt><dd className="whitespace-pre-line">{task.instructions}</dd>
          <dt className="text-muted">Evaluation</dt><dd className="whitespace-pre-line">{task.criteria}</dd>
          <dt className="text-muted">Technology</dt><dd>{[task.tech, task.mode].filter(Boolean).join(" · ")}</dd>
          {limitText(task.limits) && <><dt className="text-muted">Limits</dt><dd>{limitText(task.limits)}</dd></>}
          {!!task.checks?.length && <><dt className="text-muted">Automatic checks</dt><dd>{task.checks.map((c) => (typeof c === "string" ? c : c.name)).join(" · ")}</dd></>}
        </dl>
      </details>
      {versions.length > 0 && (
        <details>
          <summary className="cursor-pointer text-brand">Submission history · {versions.length}</summary>
          <ol className="mt-2 divide-y divide-line-soft">
            {[...versions].reverse().map((v, i) => (
              <li key={v.id} className="py-2">
                <p><b className="font-medium">Version {v.version ?? versions.length - i}</b> · submitted {date(v.when)} · {evaluation(v)}</p>
                {v.outcomes && <p className="text-muted">{v.outcomes}</p>}
                {!!v.results?.length && <p>Checks: {v.results.map((c) => (c.ok ? "✓ " : "✗ ") + c.name).join(" · ")}</p>}
                {v.feedback && <p className="whitespace-pre-line">{v.feedback}</p>}
              </li>
            ))}
          </ol>
        </details>
      )}
    </article>
  );
}
