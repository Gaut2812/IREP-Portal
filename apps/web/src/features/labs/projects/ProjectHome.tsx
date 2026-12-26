"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useAuth } from "@/lib/AuthContext";
import { Badge, Button, Input, Select } from "@/components/ui";
import {
  ArrowUpRight,
  LayoutGrid,
  List,
  Plus,
  Upload,
} from "lucide-react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { date, id, message, pretty, type Assignment, type Lab, type Project, type ProjectInfo } from "./model";
import { deleteProject, openProject, saveProject, syncProjects } from "./account";
import { demoAllowed, exportZip, operate, rename, restore, snapshot, type Discovery } from "./workspaces";
import { duration } from "./runtime";
import { examples, ownerKey, quickProject, retireSamples, studentContext, usedBytes, type Context } from "./services";
import { backup, MB, projects, validate } from "./storage";

import Assigned from "./Assigned";
import LabCard, { Mark } from "./LabCard";
const CloudAccess = dynamic(() => import("./CloudAccess"), { ssr: false });
const Create = dynamic(() => import("./Create"), {
  ssr: false,
  loading: () => <p role="status">Opening project setup…</p>,
});
const card = "rounded-card border border-line bg-surface shadow-card p-4 min-w-0";
const route = (key: string) => "/student/labs/projects/" + encodeURIComponent(key);
export default function ProjectHome() {
  const { user } = useAuth();
  return user ? <Dashboard key={ownerKey(user)} owner={ownerKey(user)} /> : null;
}
function Dashboard({ owner }: { owner: string }) {
  const router = useRouter();
  const [ctx, setCtx] = useState<Context>();
  const updateHost = useCallback((result: Discovery) => {
    setCtx((current) => current && { ...current, ...result });
  }, []);
  const [list, setList] = useState<ProjectInfo[]>([]);
  const store = useMemo(() => projects(owner), [owner]);
  const listed = useCallback(async (demo?: boolean) => (await store.list()).filter((p) => demo || !p.sample), [store]);
  const [view, setView] = useState(() => (new URLSearchParams(location.search).get("view") === "assigned" ? "Trainer assigned" : "Available labs"));
  const [launching, setLaunching] = useState("");
  const [grid, setGrid] = useState(false);
  const [sort, setSort] = useState("Last updated");
  const [filter, setFilter] = useState("Active");
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [create, setCreate] = useState<{ lab?: Lab; task?: Assignment; importing?: boolean }>();
  const [page, setPage] = useState(0);
  useEffect(() => {
    let active = true;
    studentContext(owner)
      .then(async (c) => {
        if (!active) return;
        if (c.demo) await examples(c);
        else {
          await retireSamples(owner);
          // The local list still works without the server.
          await Promise.all([c.host && restore(owner, c).catch(() => {}), syncProjects(owner, c).catch(() => {})]);
        }
        const rows = await listed(c.demo);
        if (active) {
          setCtx(c);
          setList(rows);
        }
      })
      .catch((e) => {
        if (active) setError(message(e));
      });
    return () => {
      active = false;
    };
  }, [owner, retry, listed]);
  const fail = (e: unknown) => setError(message(e));
  async function save(p: Project, open = false) {
    if (!ctx) return;
    validate(p.files, ctx.config.policy.storage * MB - usedBytes(list.filter((r) => r.id !== p.id)));
    await saveProject(owner, p);
    if (open) router.push(route(p.id));
    else setList(await listed(ctx.demo));
  }
  async function act(key: string, action: string) {
    let p = (await openProject(owner, key)).p;
    if (!p) throw new Error("Project no longer available. Refresh this page.");
    if (p.volume && action === "Download") return exportZip(p);
    if (p.volume && action === "Duplicate") p = await snapshot(p);
    if (action === "Download") return backup(p);
    if (action === "Delete") {
      if (!confirm("Delete " + p.name + "? Its files are removed from the lab server and from this browser. Work that you submitted to a trainer stays with the trainer. This cannot be undone.")) return;
      if (p.volume || (p.mode === "SQL Workspace" && !ctx?.demo && ctx?.host)) await operate("delete", key);
      await deleteProject(owner, p);
      await store.remove(key);
      setList(await listed(ctx?.demo));
      return;
    }
    if (action === "Rename") {
      const name = prompt("Project name", p.name)?.trim();
      if (!name) return;
      if (name.length > 100) throw new Error("Choose a name under 101 characters.");
      if (p.volume) await rename(p.id, name);
      p.name = name;
    } else if (action === "Duplicate") {
      p.id = id();
      p.volume = false;
      p.version = 0;
      p.name = p.name.slice(0, 93) + " (copy)";
      p.assignment = undefined;
      p.sample = false;
      p.status = "Draft";
      p.archived = false;
      p.opened = 0;
    } else p.archived = !p.archived;
    p.updated = new Date().getTime();
    await save(p);
  }
  /** A new workspace with the usual settings. It opens at once and starts there. */
  async function launch(lab: Lab, task?: Assignment) {
    if (!ctx || launching) return;
    setLaunching(task?.id ?? lab.id);
    try {
      await save(await quickProject(ctx, lab, task), true);
    } catch (e) {
      fail(e);
      setLaunching("");
    }
  }
  const alert = error && (
    <div className="p-3 text-danger bg-danger-soft rounded-tile" role="alert">
      {error}{" "}
      <Button
        variant="secondary"
        onClick={() => {
          setError("");
          setRetry((n) => n + 1);
        }}
      >
        Retry
      </Button>
    </div>
  );
  if (!ctx)
    return (
      alert || (
        <div
          aria-label="Loading lab projects"
          aria-busy
          className="rounded-card h-52 bg-white animate-pulse mb-6"
        />
      )
    );
  const match = (s: string) => s.toLowerCase().includes(query.trim().toLowerCase());
  const recent = list
    .filter((p) => !p.archived && p.opened)
    .sort((a, b) => b.opened - a.opened)
    .slice(0, 3);
  const versions = ctx.board?.progress.flatMap((p) => p.versions) ?? [];
  const status = (p: ProjectInfo) => versions.filter((v) => v.project === p.id).at(-1)?.status ?? p.status;
  const rows = list
    .filter(
      (p) =>
        match([p.name, p.tech, p.lab.name, p.batch, p.program].join(" ")) &&
        (filter === "Archived" ? p.archived : !p.archived && (filter === "Active" || filter === status(p))),
    )
    .sort((a, b) =>
      sort === "Name"
        ? a.name.localeCompare(b.name)
        : sort === "Storage"
          ? b.bytes - a.bytes
          : b.updated - a.updated,
    );
  const labs = ctx.labs.filter((l) => match(l.name + " " + l.tech.join(" ")));
  const tasks = ctx.tasks.filter((a) => match(a.title + " " + a.trainer));
  const policy = ctx.config.policy;
  const capacity = ctx.config.machines.filter((m) => m.seats > 0);
  const availability =
    [capacity.some((m) => !m.gpu) ? "CPU" : "", capacity.some((m) => m.gpu) ? "GPU queue" : ""]
      .filter(Boolean)
      .join(" · ") || "Unavailable";
  const pageIndex = Math.min(page, Math.max(0, Math.ceil(rows.length / 12) - 1));
  return (
    <section className="mx-auto max-w-7xl mb-7 space-y-5 text-body text-ink" data-testid="project-home">
      <div className="flex flex-wrap items-center gap-3">
        <div className="mr-auto">
          <div className="flex items-center gap-2">
            <h2 className="text-heading font-semibold">Project workspace</h2>
            <Badge tone="warning">
              {ctx.demo ? "Runtime simulation" : ctx.host ? "Manager online" : "Runtime unknown"}
            </Badge>
            {demoAllowed && <button
              className="text-caption text-brand"
              onClick={() => {
                sessionStorage.setItem("irep-lab-demo", ctx.demo ? "no" : "yes");
                location.reload();
              }}
            >
              {ctx.demo ? "Use live tools" : "Simulation"}
            </button>}
          </div>
          <p className="text-muted mt-1">
            Build, save and submit practical work in {ctx.program} · {ctx.batch}
          </p>
        </div>
        <Button variant="secondary" onClick={() => setCreate({ importing: true })}>
          <Upload size={16} /> Import Project
        </Button>
        <Button onClick={() => setCreate({})} disabled={!ctx.labs.length}>
          <Plus size={17} /> Create Project
        </Button>
      </div>
      {alert}
      {ctx.discoveryError && !create && (
        <div role="status" className="flex items-center gap-3">
          {ctx.discoveryError}
          <Button variant="secondary" onClick={() => setRetry((n) => n + 1)}>Retry connection</Button>
        </div>
      )}
      <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 rounded-card border border-line bg-white shadow-card">
        {(ctx.demo
          ? [
              ["CPU usage", "0%"],
              ["GPU usage", "0%"],
              ["GPU time left", duration(policy.gpu * 60 - ctx.usage.gpu)],
              ["Local storage", pretty(usedBytes(list)) + " / " + policy.storage + " MB"],
              ["Active runtime", "Disconnected"],
              ["Availability", availability],
            ]
          : [
              ["CPU time left", ctx.host ? duration(ctx.host.remaining) : "Unavailable"],
              ["GPU time left", ctx.host?.gpu ? duration(ctx.host.gpuRemaining ?? 0) : "Unavailable"],
              ["Browser storage", pretty(usedBytes(list))],
              ["Active sessions", ctx.host ? String(Number(!!ctx.host.active)) : "—"],
              [
                "Running project",
                ctx.host?.active ? (list.find((l) => l.id === ctx.host?.active?.project)?.name ?? "Active") : "—",
              ],
              [
                "Lab server",
                !ctx.host?.seats ? "Unknown" : ctx.host.free ? ctx.host.free + " of " + ctx.host.seats + " seats free" : ctx.host.queued ? "Full, " + ctx.host.queued + " waiting" : "Full now",
              ],
            ]
        ).map(([label, value]) => (
          <div className="p-3.5" key={label}>
            <p className="text-label text-muted">{label}</p>
            <strong className="font-semibold tabular-nums">{value}</strong>
          </div>
        ))}
      </div>
      {!ctx.demo && (
        <div className="flex flex-wrap items-center gap-2">
          {ctx.host?.active && (
            <Button
              onClick={() =>
                operate("stop", ctx.host!.active!.project)
                  .then(() => setRetry((n) => n + 1))
                  .catch(fail)
              }
            >
              Stop active workspace
            </Button>
          )}
        </div>
      )}
      {ctx.tasks.some((t) => !t.sample) && (
        <button
          className="text-brand font-medium"
          onClick={() => {
            setView("Trainer assigned");
            setQuery("");
          }}
        >
          Trainer updates · {ctx.tasks.filter((t) => !t.sample).length} assigned ·{" "}
          {versions.filter((v) => v.feedback).length} reviews with feedback →
        </button>
      )}
      {recent.length > 0 && (
        <div>
          <h3 className="font-semibold text-heading mb-2">Continue working</h3>
          <div className="grid gap-3 md:grid-cols-3">
            {recent.map((p) => (
              <Link
                href={route(p.id)}
                key={p.id}
                className={card + " group hover:border-brand-line hover:shadow-pop"}
              >
                <div className="flex items-center gap-3">
                  <Mark lab={p.lab} />
                  <div className="min-w-0">
                    <div className="font-semibold truncate" title={p.name}>
                      {p.name}
                    </div>
                    <div className="text-label text-muted">
                      {p.tech} · {p.mode} · {date(p.updated)}
                    </div>
                  </div>
                </div>
                <div className="mt-4 flex justify-between text-label text-muted">
                  <span>
                    {p.sample ? "Demo · " : ""}
                    {ctx.host?.active?.project === p.id ? "Running" : "Offline"}
                  </span>
                  <span className="inline-flex items-center gap-1 text-brand font-medium">
                    Resume <ArrowUpRight size={15} />
                  </span>
                </div>
              </Link>
            ))}
          </div>
        </div>
      )}
      <div className="space-y-3">
        <div className="flex gap-4 border-b border-line-strong overflow-x-auto">
          {["Available labs", "My projects", "Trainer assigned"].map((v, i) => (
            <button
              key={v}
              aria-pressed={v === view}
              onClick={() => {
                setView(v);
                setQuery("");
                setPage(0);
              }}
              className={
                "py-2 font-semibold whitespace-nowrap border-b-2 " +
                (v === view ? "text-brand border-brand" : "border-transparent text-ink-soft")
              }
            >
              {v} · {[ctx.labs.length, list.length, ctx.tasks.length][i]}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          <Input
            aria-label="Search labs and projects"
            placeholder="Search by name or technology"
            className="max-w-xs mr-auto"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPage(0);
            }}
          />
          {view === "My projects" && (
            <>
              <Select
                aria-label="Filter projects"
                value={filter}
                onChange={(e) => {
                  setFilter(e.target.value);
                  setPage(0);
                }}
              >
                {["Active", "Archived", ...new Set(list.map(status))].map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </Select>
              <Select aria-label="Sort projects" value={sort} onChange={(e) => setSort(e.target.value)}>
                {["Last updated", "Name", "Storage"].map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </Select>
              <Button
                variant="secondary"
                aria-label={grid ? "List view" : "Grid view"}
                onClick={() => setGrid(!grid)}
              >
                {grid ? <List size={17} /> : <LayoutGrid size={17} />}
              </Button>
            </>
          )}
        </div>
        {view === "My projects" ? (
          <>
            <div
              className={
                grid
                  ? "grid gap-3 md:grid-cols-2 xl:grid-cols-3"
                  : "bg-white divide-y divide-line rounded-card border border-line"
              }
            >
              {rows.slice(pageIndex * 12, pageIndex * 12 + 12).map((p) => (
                <div key={p.id} className={grid ? card + " space-y-3" : "p-3 flex items-center gap-3 flex-wrap"}>
                  <div className="flex gap-3 items-center flex-1 min-w-44">
                    <Mark lab={p.lab} />
                    <div className="min-w-0">
                      <Link href={route(p.id)} className="block font-semibold truncate hover:text-brand">
                        {p.name}
                      </Link>
                      <p className="text-caption text-muted">
                        {p.sample ? "Demo · " : ""}
                        {p.tech} · {p.program} · {p.batch}
                      </p>
                    </div>
                  </div>
                  <div className="text-label text-muted">
                    {date(p.updated)} · {pretty(p.bytes)}
                  </div>
                  <Badge tone={status(p) === "Approved" ? "success" : "brand"}>{status(p)}</Badge>
                  <div className="flex gap-2">
                    <Button size="sm" variant="secondary" onClick={() => router.push(route(p.id))}>
                      Open
                    </Button>
                    <Select
                      className="h-8 text-label"
                      aria-label={"Actions for " + p.name}
                      value=""
                      onChange={(e) => void act(p.id, e.target.value).catch(fail)}
                    >
                      <option value="" disabled>
                        Actions
                      </option>
                      {["Rename", "Duplicate", "Download", p.archived ? "Restore" : "Archive", "Delete"].map(
                        (x) => (
                          <option key={x}>{x}</option>
                        ),
                      )}
                    </Select>
                  </div>
                </div>
              ))}
            </div>
            {rows.length > 12 && (
              <div className="flex gap-2">
                <Button disabled={!pageIndex} onClick={() => setPage(pageIndex - 1)}>
                  Previous
                </Button>
                <Button disabled={(pageIndex + 1) * 12 >= rows.length} onClick={() => setPage(pageIndex + 1)}>
                  Next
                </Button>
              </div>
            )}
          </>
        ) : view === "Available labs" ? (
          <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-3">
            {labs.map((l) => (
              <LabCard key={l.id} lab={l} ctx={ctx} list={list} busy={launching} launch={launch} resume={(p) => router.push(route(p.id))} create={() => setCreate({ lab: l })} />
            ))}
          </div>
        ) : (
          <div className="space-y-3">
            {!ctx.board && (
              <p role="alert">Assignment exchange unavailable. Local projects are still available.</p>
            )}
            {tasks.map((a) => {
              const p = list.find((p) => p.assignment === a.id);
              return (
                <Assigned
                  key={a.id}
                  task={a}
                  versions={versions.filter((v) => v.assignment === a.id)}
                  started={!!p}
                  busy={launching === a.id}
                  disabled={!!launching || (!ctx.demo && !ctx.host)}
                  open={() => router.push(route(p!.id))}
                  submit={() => router.push(route(p!.id) + "?submit=1")}
                  start={() => {
                    const lab = ctx.config.labs.find((l) => l.id === a.lab)!;
                    if (ctx.demo) setCreate({ task: a, lab });
                    else void launch(lab, a);
                  }}
                />
              );
            })}
          </div>
        )}
        {!(view === "My projects" ? rows : view === "Available labs" ? labs : tasks).length && (
          <p className={card}>Nothing here yet. Try a different filter or create a project.</p>
        )}
        {view === "Available labs" && !ctx.demo && ctx.labs.some((l) => l.id === "cloud") && <CloudAccess />}
        <p className="text-caption text-muted">
          {ctx.demo
            ? "Simulation: drafts stay in this browser and do not affect readiness."
            : "Workspace files and coding projects are saved to your account on the IREP server, so you find them in every browser. SQL practice projects stay in this browser. Download a copy before you clear its data."}{" "}
          {ctx.team && (
            <Link className="text-brand underline" href={"/student/projects/" + ctx.team + "/board"}>
              Open team board
            </Link>
          )}
        </p>
      </div>
      {create && (
        <Create {...create} ctx={ctx} updateHost={updateHost} onClose={() => setCreate(undefined)} onCreate={(p) => save(p, true)} />
      )}
    </section>
  );
}
