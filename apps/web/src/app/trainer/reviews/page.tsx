"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import {
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  CircleHelp,
  Clock3,
  GitPullRequest,
  MessageSquareDiff,
  Search,
  SlidersHorizontal,
} from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { RoleGuard } from "@/components/RoleGuard";
import { Dialog } from "@/components/portfolio/Showcase";
import { fetchApi } from "@/lib/api";
import {
  Badge,
  base,
  CheckStatus,
  errorText,
  field,
  labels,
  origins,
  panel,
  primary,
  secondary,
  tabStyle,
  time,
  workspace,
  type Queue,
} from "./model";

export default function ReviewsPage() {
  return (
    <RoleGuard allowedRoles={["trainer"]}>
      <AppShell pageTitle="Trainer Code Reviews">
        <Suspense fallback={<p>Loading reviews…</p>}>
          <Dashboard />
        </Suspense>
      </AppShell>
    </RoleGuard>
  );
}

const metrics = [
  ["total", "Total Submissions", GitPullRequest, "bg-[var(--tr-soft)] text-brand"],
  ["pending", "Pending Reviews", Clock3, "bg-warning-soft text-warning"],
  ["approved", "Approved Reviews", CircleCheck, "bg-[var(--tr-soft)] text-[var(--tr-text)]"],
  ["changes_requested", "Changes Requested", MessageSquareDiff, "bg-warning-faint text-warning"],
] as const;

function Dashboard() {
  const params = useSearchParams();
  const query = params.toString();
  const [data, setData] = useState<Queue>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const [help, setHelp] = useState(false);
  const [filters, setFilters] = useState(
    () => !!(params.get("batch_id") || params.get("team") || params.get("project") || params.get("submitted")),
  );
  const get = (key: string) => params.get(key) || "";
  const status = get("status") || "all";
  function set(key: string, value: string) {
    const updated = new URLSearchParams(query);
    if (key !== "page") updated.delete("page");
    if (value && value !== "all") updated.set(key, value);
    else updated.delete(key);
    window.history.replaceState(null, "", base + "?" + updated.toString());
  }
  useEffect(() => {
    let live = true;
    async function load() {
      try {
        const result = await fetchApi<Queue>(base + "?" + query);
        if (live) {
          setData(result);
          setError("");
        }
      } catch (e) {
        if (live) setError(errorText(e));
      } finally {
        if (live) setLoading(false);
      }
    }
    setLoading(true);
    const timer = setTimeout(load, 180);
    const refresh = setInterval(load, 20000);
    window.addEventListener("focus", load);
    return () => {
      live = false;
      clearTimeout(timer);
      clearInterval(refresh);
      window.removeEventListener("focus", load);
    };
  }, [query, reload]);
  const opt = data?.options;
  const pages = data ? Math.max(1, Math.ceil(data.matched / data.page_size)) : 1;
  const page = data?.page || 1;
  const clear = () => window.history.replaceState(null, "", base);
  const select = (name: string, title: string, values: Record<string, string>) => (
    <select aria-label={title} className={field} value={get(name)} onChange={(e) => set(name, e.target.value)}>
      <option value="">{title}</option>
      {Object.entries(values).map(([v, t]) => (
        <option key={v} value={v}>
          {t}
        </option>
      ))}
    </select>
  );
  return (
    <div className={workspace}>
      <div className="flex items-center gap-2">
        <h2 className="font-semibold tracking-tight text-[22px]">Code reviews</h2>
        <button
          onClick={() => setHelp(true)}
          className="p-1 text-muted hover:text-brand"
          aria-label="How code review works"
        >
          <CircleHelp size={18} />
        </button>
      </div>
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
        {metrics.map(([key, name, Icon, color]) => (
          <div className={panel + " p-3 sm:p-4 flex gap-3 items-center"} key={key}>
            <div className={"hidden sm:grid place-items-center size-11 shrink-0 rounded-card " + color}>
              <Icon size={22} />
            </div>
            <div>
              <div className="text-ink-soft font-medium">{name}</div>
              <strong className="text-2xl tabular-nums">{data?.counts[key] ?? "—"}</strong>
            </div>
          </div>
        ))}
      </div>
      <section className={panel}>
        <div className="mx-4 grid grid-cols-2 sm:flex sm:flex-wrap gap-x-5 border-b border-line">
          {Object.entries({ all: "All Reviews", ...labels }).map(([key, name]) => (
            <button
              key={key}
              aria-pressed={status === key}
              onClick={() => set("status", key)}
              className={tabStyle(status === key)}
            >
              {name}
            </button>
          ))}
        </div>
        <div className="p-4 space-y-3">
          <div className="flex flex-wrap gap-2">
            {(["student", "title"] as const).map((k) => (
              <label className="flex-1 relative min-w-[165px]" key={k}>
                <Search size={16} className="absolute left-3 top-3 text-muted" />
                <input
                  type="search"
                  className={field + " pl-9"}
                  aria-label={k === "title" ? "Submission title" : "Student name"}
                  placeholder={k === "title" ? "Search submission title" : "Search student name"}
                  value={get(k)}
                  onChange={(e) => set(k, e.target.value)}
                />
              </label>
            ))}
            <div className="grow sm:grow-0">{select("status", "All statuses", labels)}</div>
            <button className={secondary} aria-expanded={filters} onClick={() => setFilters(!filters)}>
              <SlidersHorizontal size={15} />
              Filters
            </button>
            {query && (
              <button className="font-semibold text-brand px-2" onClick={clear}>
                Reset
              </button>
            )}
          </div>
          {filters && (
            <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
              {select("batch_id", "All learning groups", opt?.groups || {})}
              {select("project", "All projects", Object.fromEntries((opt?.projects || []).map((v) => [v, v])))}
              {select("team", "All teams", Object.fromEntries((opt?.teams || []).map((v) => [v, v])))}
              <label className="flex items-center gap-2 text-ink-soft">
                Submitted
                <input
                  aria-label="Submission date"
                  type="date"
                  value={get("submitted")}
                  onChange={(e) => set("submitted", e.target.value)}
                  className={field}
                />
              </label>
            </div>
          )}
        </div>
        {error ? (
          <p className="p-5 text-danger" role="alert">
            {error}{" "}
            <button className={secondary} onClick={() => setReload(reload + 1)}>
              Retry
            </button>
          </p>
        ) : !data ? (
          <p role="status" className="p-6">
            Loading submissions…
          </p>
        ) : (
          <>
            {data.prs.length ? (
              <table className="block xl:table w-full text-left xl:table-fixed" aria-busy={loading}>
                <caption className="sr-only">Pull request queue</caption>
                <thead className="hidden xl:table-header-group bg-surface-2 text-ink-soft text-xs">
                  <tr>
                    {["Submission", "Student", "Project / team", "Checks", "Submitted", "Status", "Action"].map(
                      (h, i) => (
                        <th
                          key={h}
                          className="px-3 py-3 font-semibold"
                          style={{ width: [21, 15, 17, 10, 12, 14, 11][i] + "%" }}
                        >
                          {h}
                        </th>
                      ),
                    )}
                  </tr>
                </thead>
                <tbody className="block xl:table-row-group">
                  {data.prs.map((pr) => (
                    <tr
                      key={pr.id}
                      className="grid grid-cols-2 md:grid-cols-3 gap-3 xl:table-row p-4 border-t border-line hover:bg-surface-2"
                    >
                      <td className="col-span-2 md:col-span-3 xl:p-3">
                        <div className="flex gap-2 items-center text-xs mb-1 font-semibold text-brand">
                          <GitPullRequest size={15} />
                          {pr.pr_number}
                          <span className="font-medium text-muted">{origins[pr.origin]}</span>
                        </div>
                        <strong>{pr.title}</strong>
                      </td>
                      <td className="xl:p-3">
                        <p className="font-medium">{pr.author_name}</p>
                        <p className="text-xs text-muted mt-1">{pr.group}</p>
                      </td>
                      <td className="xl:p-3">
                        <p>{pr.project_name}</p>
                        <p className="text-xs text-muted mt-1">{pr.team_name}</p>
                      </td>
                      <td className="xl:p-3">
                        <span className="xl:hidden block text-xs text-muted">Checks</span>
                        <CheckStatus pr={pr} />
                      </td>
                      <td className="xl:p-3 text-xs text-ink-soft">{time(pr.submitted_at)}</td>
                      <td className="xl:p-3">
                        <Badge state={pr.status} />
                      </td>
                      <td className="xl:pr-3">
                        <Link
                          href={base + "/" + pr.id + "?" + query}
                          className={(pr.status === "pending" ? primary : secondary) + " w-full whitespace-nowrap px-1.5!"}
                        >
                          {pr.status === "pending" ? "Review" : "View"}
                          <ArrowRight size={13} />
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <div className="text-center space-y-2 py-10">
                <GitPullRequest className="mx-auto text-subtle" />
                <h3 className="font-semibold">
                  {data.counts.total ? "No reviews match these filters" : "No submissions yet"}
                </h3>
                {data.counts.total ? (
                  <button className={secondary} onClick={clear}>
                    Clear filters
                  </button>
                ) : (
                  <p className="text-muted">Code submitted from assigned project tasks will appear here.</p>
                )}
              </div>
            )}
            <div className="flex flex-wrap gap-3 items-center p-4 border-t border-line text-xs text-ink-soft">
              <span className="mr-auto">{data.matched} submissions</span>
              <label>
                Per page{" "}
                <select
                  className="border border-line rounded-tile p-1"
                  value={data.page_size}
                  onChange={(e) => set("page_size", e.target.value)}
                >
                  {[5, 10, 20, 50].map((v) => (
                    <option key={v}>{v}</option>
                  ))}
                </select>
              </label>
              <button
                className={secondary}
                aria-label="Previous page"
                disabled={page <= 1}
                onClick={() => set("page", String(page - 1))}
              >
                <ChevronLeft size={15} />
              </button>
              {page} / {pages}
              <button
                className={secondary}
                aria-label="Next page"
                disabled={page >= pages}
                onClick={() => set("page", String(page + 1))}
              >
                <ChevronRight size={15} />
              </button>
            </div>
          </>
        )}
      </section>
      {help && (
        <Dialog title="How code review works" close={() => setHelp(false)}>
          <ol className="list-decimal pl-5 space-y-3">
            <li>
              Students submit code from assigned Sprint Board tasks. Demo pull requests are labelled in the queue.
            </li>
            <li>Review the changed files and recorded checks. Select a line to leave a comment in IREP.</li>
            <li>
              Save feedback privately, send a comment, approve the revision or request changes. Students receive a
              notification.
            </li>
            <li>
              Changes return the task to In Progress. A GitHub pull request needs a separately verified merge to
              finish the task. Project approval happens in Projects.
            </li>
          </ol>
        </Dialog>
      )}
    </div>
  );
}
