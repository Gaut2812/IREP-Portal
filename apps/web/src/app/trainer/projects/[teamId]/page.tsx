"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  CalendarDays,
  CheckCheck,
  ClipboardCheck,
  FolderKanban,
  Kanban,
  Paperclip,
  Users,
} from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { RoleGuard } from "@/components/RoleGuard";
import { fetchApi } from "@/lib/api";
import SprintBoard from "@/components/SprintBoard";
import { ProjectDetails } from "@/components/portfolio/Showcase";
import { label, type Project as Evidence } from "@/components/portfolio/types";
import PortfolioReviews from "../PortfolioReviews";
import { Progress, Status } from "../Parts";
import { base, date, errorText, panel, primary, type Project } from "../model";

const tabs = [
  { key: "overview", name: "Overview", icon: FolderKanban },
  { key: "members", name: "Team Members", icon: Users },
  { key: "board", name: "Sprint Board", icon: Kanban },
  { key: "submissions", name: "Submissions", icon: Paperclip },
  { key: "evaluation", name: "Evaluation", icon: ClipboardCheck },
];

export default function DetailsPage() {
  return (
    <RoleGuard allowedRoles={["trainer"]}>
      <AppShell pageTitle="Project details">
        <Suspense fallback={<p>Loading project…</p>}>
          <Details />
        </Suspense>
      </AppShell>
    </RoleGuard>
  );
}

function Details() {
  const { teamId } = useParams<{ teamId: string }>();
  const path = base + "/" + teamId;
  const requested = useSearchParams().get("tab");
  const tab = tabs.find((t) => t.key === requested)?.key || "overview";
  const [project, setProject] = useState<Project>();
  const [entries, setEntries] = useState<Record<string, Evidence>>({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try {
      const [p, evidence] = await Promise.all([
        fetchApi<Project>(path),
        tab === "submissions" ? fetchApi<Record<string, Evidence>>(path + "/submissions") : undefined,
      ]);
      setProject(p);
      if (evidence) setEntries(evidence);
      setError("");
    } catch (e) {
      setError(errorText(e));
      setProject(undefined);
    }
  }, [path, tab]);
  useEffect(() => {
    load();
    const timer = setInterval(load, 15000);
    window.addEventListener("focus", load);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", load);
    };
  }, [load]);
  const p = project;
  return (
    <div className="bg-canvas -mx-4 sm:-mx-6 lg:-mx-8 px-4 sm:px-6 lg:px-8 py-4 min-h-[calc(100dvh-6rem)] text-[13px] [overflow-wrap:anywhere] space-y-4 [--color-brand:#1E6FD9] [--color-teal:#00B3A7]">
      <Link href={base} className="inline-flex items-center font-semibold gap-1 text-brand">
        <ArrowLeft size={16} />
        All Projects
      </Link>
      {error && (
        <p role="alert" className="text-danger">
          {error} <button onClick={load}>Retry</button>
        </p>
      )}
      {!p && !error && <p role="status">Loading project…</p>}
      {p && p.id === teamId && (
        <>
          <div className={panel + " px-4 sm:px-5"}>
            <div className="flex flex-wrap items-center gap-3 py-4">
              <div className="flex-1 min-w-[50%] space-y-1">
                <h2 className="font-semibold text-xl">{p.project_title}</h2>
                <p className="text-slate-600">{[p.domain, p.name, ...p.groups].filter(Boolean).join(" · ")}</p>
              </div>
              <Status project={p} />
            </div>
            <nav className="flex flex-wrap gap-x-5 border-t border-line" aria-label="Project sections">
              {tabs.map(({ key, name, icon: Icon }) => (
                <Link
                  key={key}
                  href={path + "?tab=" + key}
                  aria-current={key === tab ? "page" : undefined}
                  className={
                    "flex items-center gap-2 py-3 border-b-2 font-semibold " +
                    (key === tab
                      ? "text-brand border-brand"
                      : "text-slate-600 border-transparent hover:text-brand")
                  }
                >
                  <Icon size={16} />
                  {name}
                </Link>
              ))}
            </nav>
          </div>
          {tab === "overview" && (
            <>
              <div className="grid gap-4 lg:grid-cols-[1.3fr_1fr]">
                <section className={panel + " p-5 space-y-3"}>
                  <h3 className="font-semibold text-base">Project brief</h3>
                  <p className="whitespace-pre-wrap">{p.description || "No description recorded."}</p>
                  <h4 className="font-semibold">Objectives</h4>
                  <p className="whitespace-pre-line">{p.goals || "No objectives recorded."}</p>
                  <h4 className="font-semibold">Technology stack</h4>
                  <div className="flex gap-2 flex-wrap">
                    {p.tech_stack?.split(",").map((v, i) => (
                      <span key={i} className="bg-blue-50 text-blue-800 rounded-tile px-2 py-1">
                        {v.trim()}
                      </span>
                    )) || "Not specified"}
                  </div>
                  <p>Client · {p.client}</p>
                  {p.repo && (
                    <a
                      className="text-brand"
                      href={"https://github.com/" + p.repo}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {p.repo}
                    </a>
                  )}
                </section>
                <section className={panel + " p-5 space-y-4"}>
                  <h3 className="font-semibold text-base flex items-center gap-2">
                    <CalendarDays size={17} />
                    Project timeline
                  </h3>
                  <p>
                    Start · {date(p.starts_on)}
                    <br />
                    Deadline · {date(p.deadline)}
                  </p>
                  <strong>Overall progress · {p.project_progress}%</strong>
                  <Progress value={p.project_progress} />
                  <p>
                    {p.completed} of {p.total_tasks} tasks completed across all sprints
                  </p>
                  <strong>Current sprint · {p.progress_pct}% of story points</strong>
                  <Progress value={p.progress_pct} />
                </section>
              </div>
              <section className={panel + " p-5 space-y-3"}>
                <h3 className="font-semibold text-base">Sprint plan</h3>
                {p.sprints.map((s) => (
                  <div key={s.id} className="border-t border-line pt-3 grid gap-3 sm:grid-cols-[1fr_32%]">
                    <div className="space-y-1">
                      <strong>
                        {s.name || "Sprint " + s.number} · {label(s.status)}
                      </strong>
                      <p>
                        {date(s.starts_on)} – {date(s.ends_on)}
                      </p>
                      <p>{s.goal}</p>
                      {s.milestones && <p>Milestones · {s.milestones}</p>}
                    </div>
                    <div className="space-y-2">
                      <p>
                        {s.completed}/{s.tasks} tasks · {s.progress}%
                      </p>
                      <Progress value={s.progress} />
                    </div>
                  </div>
                ))}
              </section>
            </>
          )}
          {tab === "board" && <SprintBoard embedded />}
          {tab === "submissions" && (
            <section className={panel + " p-5 space-y-3"}>
              <h3 className="font-semibold text-base">Student evidence</h3>
              {p.members.map((m) => (
                <div className="border-t border-line py-3" key={m.student_id}>
                  {entries[m.student_id] ? (
                    <details>
                      <summary className="cursor-pointer font-semibold mb-3">
                        {m.name} · {label(entries[m.student_id].review_state)}
                      </summary>
                      <ProjectDetails project={entries[m.student_id]} trainer />
                    </details>
                  ) : (
                    <p>
                      {m.name} · No current project submission.{" "}
                      <Link className="text-brand" href={path + "?tab=board"}>
                        View task evidence
                      </Link>
                    </p>
                  )}
                </div>
              ))}
            </section>
          )}
          {(tab === "members" || tab === "evaluation") && <Contributions project={p} />}
          {tab === "evaluation" && (
            <>
              <PortfolioReviews projects={[p]} teamId={p.id} refresh={load} />
              <section className={panel + " p-5 space-y-3"}>
                <h3 className="font-semibold text-base flex gap-2 items-center">
                  <CheckCheck size={18} />
                  Final approval
                </h3>
                {p.status === "completed" ? (
                  <p>Project completed.</p>
                ) : (
                  <>
                    <p>
                      Finish all planned sprints and tasks, then evaluate each member’s portfolio submission.
                      Approval closes the board.
                    </p>
                    <button
                      disabled={busy || !p.can_approve}
                      className={primary}
                      onClick={async () => {
                        setBusy(true);
                        try {
                          setProject(await fetchApi<Project>(path + "/approve", { method: "POST" }));
                          setError("");
                        } catch (e) {
                          setError(errorText(e));
                        } finally {
                          setBusy(false);
                        }
                      }}
                    >
                      Approve completed project
                    </button>
                  </>
                )}
              </section>
            </>
          )}
        </>
      )}
    </div>
  );
}

function Contributions({ project: p }: { project: Project }) {
  return (
    <section className={panel + " p-4 sm:p-5 space-y-4"}>
      <h3 className="font-semibold text-base">Individual contributions</h3>
      <table className="block xl:table w-full text-left xl:table-fixed">
        <thead className="hidden xl:table-header-group text-slate-600">
          <tr>
            {[
              "Student / role",
              "Assigned",
              "Completed",
              "Pending",
              "In review",
              "Overdue",
              "Completion",
              "Evaluation",
              "Feedback",
            ].map((title, i) => (
              <th key={title} className={"pb-3 pr-2 font-semibold " + (i === 0 || i === 8 ? "w-[18%]" : "")}>
                {title}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="block xl:table-row-group">
          {p.members.map((m) => (
            <tr key={m.student_id} className="grid grid-cols-2 gap-x-2 border-t border-line py-3 xl:table-row">
              <th className="col-span-2 py-2 pr-2">
                {m.name}
                <span className="block text-muted font-normal capitalize">{m.role}</span>
              </th>
              {Object.entries({
                Assigned: m.assigned,
                Completed: m.completed,
                Pending: m.pending,
                "In review": m.reviews,
                Overdue: m.overdue,
                Completion: m.progress + "%",
                Evaluation:
                  m.score != null ? m.score + "%" : m.evaluation ? label(m.evaluation) : "Awaiting evidence",
                Feedback: m.feedback || "—",
              }).map(([name, value]) => (
                <td key={name} className="py-2 pr-2 whitespace-pre-line">
                  <span className="block text-xs text-muted xl:hidden">{name}</span>
                  {value}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
