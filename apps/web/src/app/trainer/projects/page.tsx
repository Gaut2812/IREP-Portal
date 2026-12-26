"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  CalendarDays,
  CheckCheck,
  CircleCheckBig,
  ClipboardCheck,
  Ellipsis,
  FilePenLine,
  FolderKanban,
  GraduationCap,
  Kanban,
  LayoutGrid,
  List,
  Pencil,
  PlayCircle,
  Plus,
  Search,
  SkipForward,
  Trash2,
  Users,
} from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { RoleGuard } from "@/components/RoleGuard";
import { ConfirmDelete } from "@/components/ui";
import { Dialog } from "@/components/portfolio/Showcase";
import { fetchApi } from "@/lib/api";
import {
  base,
  control,
  date,
  errorText,
  panel,
  primary,
  secondary,
  statuses,
  type Draft,
  type Listing,
  type Project,
} from "./model";
import { Avatars, Progress, Status } from "./Parts";
import Editor from "./Editor";
import PortfolioReviews from "./PortfolioReviews";

type Filter = "all" | keyof typeof statuses;
const tabs = { all: "All Projects", ...statuses };
type Modal =
  | { kind: "edit"; project: Project }
  | { kind: "delete"; project: Project }
  | { kind: "next"; project: Project }
  | { kind: "create"; draft?: Draft }
  | { kind: "discard"; draft: Draft };

export default function TrainerProjectsPage() {
  const [otherReviews, setOtherReviews] = useState(0);
  const [data, setData] = useState<Listing>();
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [modal, setModal] = useState<Modal>();
  const [list, setList] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState("");
  const [domain, setDomain] = useState("");
  const load = useCallback(async () => {
    try {
      setData(await fetchApi<Listing>(base));
      setError("");
    } catch (e) {
      setError(errorText(e));
    }
  }, []);
  useEffect(() => {
    load();
    const timer = setInterval(load, 15000);
    window.addEventListener("focus", load);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", load);
    };
  }, [load]);
  const projects = data?.projects || [];
  const domains = Array.from(new Set(projects.map((p) => p.domain || "Unspecified"))).sort();
  const visible = projects.filter(
    (p) =>
      (filter === "all" || p.status === filter) &&
      (!group || p.batch_ids.includes(group)) &&
      (!domain || (p.domain || "Unspecified") === domain) &&
      (p.project_title + " " + p.name).toLowerCase().includes(query.trim().toLowerCase()),
  );
  const stats = [
    { name: "Total Projects", value: projects.length, icon: FolderKanban, color: "text-blue-700 bg-blue-50" },
    {
      name: "Active Projects",
      value: projects.filter((p) => p.status === "active").length,
      icon: PlayCircle,
      color: "text-violet-700 bg-violet-50",
    },
    {
      name: "Pending Project Reviews",
      value: projects.reduce((n, p) => n + p.pending_reviews + Number(p.can_approve), otherReviews),
      icon: ClipboardCheck,
      color: "text-amber-700 bg-amber-50",
    },
    {
      name: "Completed Projects",
      value: projects.filter((p) => p.status === "completed").length,
      icon: CircleCheckBig,
      color: "text-teal-700 bg-teal-50",
    },
  ];
  function reset() {
    setQuery("");
    setFilter("all");
    setDomain("");
    setGroup("");
  }
  function saved(text: string) {
    setMessage(text);
    setModal(undefined);
    reset();
    load();
  }
  const close = () => {
    setModal(undefined);
    setError("");
  };
  const upcoming = modal?.kind === "next" ? modal.project.sprints.find((s) => s.status === "planned") : null;
  return (
    <RoleGuard allowedRoles={["trainer"]}>
      <AppShell pageTitle="Projects">
        <div className="space-y-6 text-[13px] text-ink [--color-brand:#1E6FD9] [--color-teal:#00B3A7] bg-canvas -mx-4 sm:-mx-6 lg:-mx-8 px-4 sm:px-6 lg:px-8 py-4 min-h-[calc(100dvh-5rem)]">
          <div className="flex flex-wrap gap-3 justify-between items-center">
            <h2 className="text-[22px] font-semibold tracking-tight">Projects &amp; Sprints</h2>
            <button
              className={primary + " shadow-card"}
              onClick={() => setModal({ kind: "create" })}
              disabled={!data}
              data-testid="project-new"
            >
              <Plus size={17} />
              Create Project
            </button>
          </div>
          {message && (
            <p role="status" data-testid="project-msg" className="font-semibold text-teal-800">
              {message}
            </p>
          )}
          {error && !modal && (
            <p role="alert" className="text-danger">
              {error} <button onClick={load}>Retry</button>
            </p>
          )}
          <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
            {stats.map(({ name, value, icon: Icon, color }) => (
              <div key={name} className={panel + " flex items-center gap-3 p-3 sm:p-4"}>
                <span className={"hidden sm:grid place-items-center rounded-card size-11 shrink-0 " + color}>
                  <Icon size={22} />
                </span>
                <div>
                  <p className="text-slate-600 font-medium text-xs sm:text-[13px]">{name}</p>
                  <strong className="text-2xl">{data ? value : "—"}</strong>
                </div>
              </div>
            ))}
          </div>
          {!!data?.drafts.length && (
            <section className={panel + " p-3 space-y-2"}>
              <h3 className="font-semibold">Saved drafts</h3>
              {data.drafts.map((d) => (
                <div key={d.id} className="flex flex-wrap items-center gap-2">
                  <FilePenLine size={16} />
                  <strong className="mr-auto">{d.plan.project_title}</strong>
                  <button className={secondary} onClick={() => setModal({ kind: "create", draft: d })}>
                    Resume draft
                  </button>
                  <button
                    className="p-2 text-danger"
                    aria-label={"Discard " + d.plan.project_title}
                    onClick={() => setModal({ kind: "discard", draft: d })}
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              ))}
            </section>
          )}
          <section className={panel + " px-4"}>
            <div className="flex gap-x-3 flex-wrap items-center justify-between border-b border-line">
              <div className="grid grid-cols-2 gap-x-3 flex-1 sm:flex sm:gap-x-5">
                {(Object.keys(tabs) as Filter[]).map((key) => (
                  <button
                    key={key}
                    aria-pressed={filter === key}
                    onClick={() => setFilter(key)}
                    className={
                      "py-2 text-xs sm:text-[13px] sm:py-3.5 border-b-2 font-semibold " +
                      (filter === key
                        ? "border-brand text-brand"
                        : "border-transparent text-slate-600 hover:text-brand")
                    }
                  >
                    {tabs[key]}
                  </button>
                ))}
              </div>
              <div className="flex rounded-tile p-1 my-2 bg-slate-100">
                {[LayoutGrid, List].map((Icon, i) => (
                  <button
                    key={i}
                    aria-label={i ? "List view" : "Grid view"}
                    aria-pressed={list === !!i}
                    onClick={() => setList(!!i)}
                    className={
                      "p-1.5 rounded-tile " + (list === !!i ? "bg-white text-brand shadow-card" : "text-muted")
                    }
                  >
                    <Icon size={17} />
                  </button>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:gap-3 py-3 xl:grid-cols-[1.65fr_1fr_1fr_1fr]">
              <label className="relative col-span-2 sm:col-span-1">
                <Search size={16} className="absolute left-3 top-3 text-slate-500" />
                <input
                  type="search"
                  aria-label="Search projects or teams"
                  className={control + " pl-9"}
                  placeholder="Search by project or team name"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </label>
              <select
                className={control + " col-span-2 sm:col-span-1"}
                aria-label="Filter by learning group"
                value={group}
                onChange={(e) => setGroup(e.target.value)}
              >
                <option value="">All learning groups</option>
                {Object.entries(data?.groups || {}).map(([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
              <select
                className={control}
                aria-label="Filter by domain"
                value={domain}
                onChange={(e) => setDomain(e.target.value)}
              >
                <option value="">All domains</option>
                {domains.map((d) => (
                  <option key={d}>{d}</option>
                ))}
              </select>
              <select
                className={control}
                aria-label="Filter by status"
                value={filter}
                onChange={(e) => setFilter(e.target.value as Filter)}
              >
                <option value="all">All statuses</option>
                {Object.entries(statuses).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </div>
          </section>
          {!data ? (
            <p role="status">Loading projects…</p>
          ) : !visible.length ? (
            <div className={panel + " text-center p-8"}>
              <p className="font-semibold">
                {projects.length
                  ? "No projects match these filters."
                  : "Create your first project to start planning sprints."}
              </p>
              {!!projects.length && (
                <button className={secondary + " mt-3"} onClick={reset}>
                  Clear filters
                </button>
              )}
            </div>
          ) : (
            <div
              data-testid="project-list"
              className={"grid gap-4 " + (!list && visible.length > 1 ? "lg:grid-cols-2 2xl:grid-cols-3" : "")}
            >
              {visible.map((p) => (
                <ProjectCard key={p.id} p={p} list={list} expanded={visible.length === 1} open={setModal} />
              ))}
            </div>
          )}
          <PortfolioReviews projects={projects} refresh={load} onOtherReviews={setOtherReviews} />
          {data && (modal?.kind === "create" || modal?.kind === "edit") && (
            <Editor
              data={data}
              project={modal.kind === "edit" ? modal.project : undefined}
              draft={modal.kind === "create" ? modal.draft : undefined}
              close={close}
              saved={saved}
            />
          )}
          {(modal?.kind === "delete" || modal?.kind === "discard") && (
            <ConfirmDelete
              itemName={modal.kind === "delete" ? modal.project.project_title : modal.draft.plan.project_title}
              note={
                modal.kind === "delete"
                  ? "This will delete the project, its sprints and tasks."
                  : "This will remove the saved plan."
              }
              onConfirm={async () => {
                await fetchApi(
                  base + "/" + (modal.kind === "delete" ? modal.project.id : "drafts/" + modal.draft.id),
                  { method: "DELETE" },
                );
                saved("Removed successfully.");
              }}
              onClose={close}
            />
          )}
          {modal?.kind === "next" && (
            <Dialog title="Start next sprint" close={close} busy={busy}>
              <p>
                Unfinished tasks will move to {upcoming?.name || "the next sprint"}. Completed work stays in its
                original sprint.
              </p>
              <form
                className="space-y-3"
                onSubmit={async (e) => {
                  e.preventDefault();
                  setBusy(true);
                  try {
                    await fetchApi(base + "/" + modal.project.id + "/next-sprint", {
                      method: "POST",
                      body: JSON.stringify({ goal: new FormData(e.currentTarget).get("goal") }),
                    });
                    saved("Next sprint started.");
                  } catch (e) {
                    setError(errorText(e));
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                <label>
                  Sprint objective
                  <input className={control} name="goal" defaultValue={upcoming?.goal || ""} maxLength={1000} />
                </label>
                {error && (
                  <p role="alert" className="text-danger">
                    {error}
                  </p>
                )}
                <button disabled={busy} className={primary}>
                  Start sprint
                </button>
              </form>
            </Dialog>
          )}
        </div>
      </AppShell>
    </RoleGuard>
  );
}

function ProjectCard({
  p,
  list,
  expanded,
  open,
}: {
  p: Project;
  list: boolean;
  expanded: boolean;
  open: (m: Modal) => void;
}) {
  const path = base + "/" + p.id;
  const active = p.sprint?.status === "active";
  const wide = list || expanded;
  return (
    <article
      data-testid="project-card"
      className={panel + " p-4 sm:p-5 flex flex-col gap-4 min-w-0 [overflow-wrap:anywhere]"}
    >
      <div
        className={"grid gap-4 flex-1 " + (wide ? "xl:grid-cols-[1.25fr_1fr_auto] xl:items-center xl:gap-7" : "")}
      >
        <div className="space-y-3">
          <div className="flex items-start gap-3">
            <span className="shrink-0 rounded-card p-2.5 text-brand bg-blue-50">
              <FolderKanban size={21} />
            </span>
            <div className="min-w-0 flex-1">
              <h3 className="font-semibold text-base leading-tight">
                <Link href={path} className="hover:text-brand">
                  {p.project_title}
                </Link>
              </h3>
              <p className="text-slate-500 mt-1">{p.domain || "Unspecified domain"}</p>
            </div>
            <details className="relative shrink-0">
              <summary
                className="cursor-pointer list-none rounded-tile hover:bg-slate-100 p-1"
                aria-label="Project actions"
              >
                <Ellipsis size={20} />
              </summary>
              <div
                className={panel + " absolute right-0 top-full z-10 w-48 p-1.5 flex flex-col shadow-pop"}
                onClick={(e) => e.currentTarget.closest("details")?.removeAttribute("open")}
              >
                {active && (
                  <button
                    className={secondary}
                    onClick={() => open({ kind: "edit", project: p })}
                    data-testid="project-edit"
                  >
                    <Pencil size={14} />
                    Edit project
                  </button>
                )}
                {active && p.sprint && p.sprint.number < p.sprint.total && (
                  <button
                    className={secondary}
                    onClick={() => open({ kind: "next", project: p })}
                    data-testid="project-next-sprint"
                  >
                    <SkipForward size={14} />
                    Next sprint
                  </button>
                )}
                <Link className={secondary} href={path + "?tab=evaluation"}>
                  <CheckCheck size={15} />
                  Evaluation
                </Link>
                {!p.has_history && (
                  <button
                    data-testid="project-delete"
                    className={secondary + " text-danger"}
                    onClick={() => open({ kind: "delete", project: p })}
                  >
                    <Trash2 size={14} />
                    Delete project
                  </button>
                )}
              </div>
            </details>
          </div>
          <div className="flex gap-x-4 gap-y-1 flex-wrap text-slate-600">
            <span className="flex items-center gap-1.5">
              <Users size={15} />
              {p.name}
            </span>
            <span className="flex items-center gap-1.5">
              <GraduationCap size={16} />
              {p.groups.join(", ")}
            </span>
          </div>
          <div className="flex justify-between items-center gap-2">
            <Avatars project={p} />
            <Status project={p} />
          </div>
        </div>
        <div className="space-y-3">
          <div className="flex justify-between gap-2 font-semibold">
            <span>
              {p.sprint ? `Sprint ${p.sprint.number} of ${p.sprint.total}` : "No sprint"}{" "}
              {p.sprint?.name && p.sprint.name !== "Sprint " + p.sprint.number && " · " + p.sprint.name}
            </span>
            <span>{p.progress_pct}%</span>
          </div>
          <Progress value={p.progress_pct} />
          <div className="flex gap-3 flex-wrap justify-between text-slate-600 text-xs">
            <span className="flex items-center gap-1.5">
              <CheckCheck size={15} />
              {p.completed}/{p.total_tasks} tasks complete
            </span>
            <span className="flex items-center gap-1.5">
              <CalendarDays size={15} />
              {p.deadline ? "Due " + date(p.deadline) : "No deadline"}
            </span>
          </div>
        </div>
        <div className={"flex gap-2 self-end " + (wide ? "xl:flex-col xl:self-center" : "")}>
          <Link className={primary + " flex-1"} data-testid="project-open-board" href={path + "?tab=board"}>
            <Kanban size={16} />
            Open Board
          </Link>
          <Link className={secondary + " flex-1"} href={path}>
            View Details
            <ArrowRight size={14} />
          </Link>
        </div>
      </div>
      {expanded && (
        <div className="grid md:grid-cols-2 gap-5 pt-4 border-t border-line">
          <div className="space-y-2">
            <h4 className="font-semibold">Team progress</h4>
            {p.members.map((m) => (
              <div key={m.student_id} className="grid grid-cols-[1fr_1fr_auto] gap-3 items-center">
                <span>{m.name}</span>
                <Progress value={m.progress} />
                <span className="tabular-nums text-slate-600">
                  {m.completed}/{m.assigned} tasks
                </span>
              </div>
            ))}
          </div>
          <div className="space-y-2">
            <h4 className="font-semibold">Project progress · {p.project_progress}%</h4>
            <p className="text-slate-600">{p.sprint?.goal || "No sprint objective recorded"}</p>
            <div className="flex flex-wrap gap-4 font-semibold text-brand">
              <Link href={path + "?tab=board"}>{p.task_reviews} task reviews</Link>
              <Link href={path + "?tab=evaluation"}>{p.pending_reviews} student submissions pending</Link>
            </div>
          </div>
        </div>
      )}
    </article>
  );
}
