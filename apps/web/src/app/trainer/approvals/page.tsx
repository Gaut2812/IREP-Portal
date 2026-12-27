"use client";
import { Suspense, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  ArrowRight,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  CircleX,
  Clock3,
  History,
  Inbox,
  ListChecks,
  RotateCcw,
  Search,
  SlidersHorizontal,
} from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { RoleGuard } from "@/components/RoleGuard";
import { fetchApi } from "@/lib/api";
import {
  Category,
  Person,
  Status,
  stamp,
  states,
  statusError,
  summary,
  types,
  type Item,
  type State,
} from "@/components/StudentRequests";
import { workspace, panel, field, primary, secondary, tabStyle } from "@/components/trainer/workspaceStyles";
import { Drawer } from "./Drawer";

const metrics = [
  ["all", "Total Requests", ListChecks, "bg-[var(--tr-soft)] text-brand"],
  ["pending", "Pending Requests", Clock3, "bg-warning-soft text-warning"],
  ["approved", "Approved Requests", CircleCheck, "bg-success-soft text-success"],
  ["denied", "Rejected Requests", CircleX, "bg-danger-soft text-danger"],
] as const;
const tabs = { all: "All Requests", ...states };
const size = 10;
const empty = { search: "", group: "", kind: "", from: "", to: "" };
type Tab = State | "all" | "decided";

export default function Page() {
  return (
    <RoleGuard allowedRoles={["trainer"]}>
      <AppShell pageTitle="Student Requests & Approvals">
        <Suspense fallback={<p>Loading requests…</p>}>
          <Dashboard />
        </Suspense>
      </AppShell>
    </RoleGuard>
  );
}

function day(value: string) {
  if (!value) return "";
  const date = new Date(value + "Z");
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}

function Dashboard() {
  const [items, setItems] = useState<Item[]>();
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [reload, setReload] = useState(0);
  const [filters, setFilters] = useState(empty);
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<Tab>("pending");
  const [page, setPage] = useState(1);
  const request = useSearchParams().get("request");
  const [selected, setSelected] = useState<Item>();
  const last = useRef<string | null>(null);
  useEffect(() => {
    let live = true;
    let serial = 0;
    async function load() {
      const ticket = ++serial;
      try {
        const result = await fetchApi<{ items: Item[] }>("/trainer/approvals?status=all");
        if (!live || ticket !== serial) return;
        setItems(result.items);
        setError("");
        if (request && request !== last.current) {
          const match = result.items.find((it) => it.id === request);
          if (match) setSelected(match);
          else setMessage("This request is unavailable.");
          last.current = request;
        }
      } catch (e) {
        if (live && ticket === serial) setError(statusError(e));
      }
    }
    void load();
    const refresh = () => {
      if (!document.hidden) void load();
    };
    const timer = setInterval(refresh, 30000);
    window.addEventListener("focus", refresh);
    return () => {
      live = false;
      clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, [reload, request]);
  function close() {
    setSelected(undefined);
    if (request) {
      last.current = null;
      window.history.replaceState(null, "", "/trainer/approvals");
    }
  }
  function change(t: Tab) {
    setTab(t);
    setPage(1);
    setMessage("");
  }
  function update(part: Partial<typeof empty>) {
    setFilters({ ...filters, ...part });
    setPage(1);
  }
  function reset(t: Tab) {
    change(t);
    setFilters(empty);
  }
  const all = items || [];
  const count = (k: string) => (k === "all" ? all.length : all.filter((i) => i.status === k).length);
  const groups = new Map(all.map((i) => [i.batch_id, i.batch]));
  const search = filters.search.trim().toLowerCase();
  const rows = all.filter(
    (i) =>
      (tab === "all" || (tab === "decided" ? i.status !== "pending" : i.status === tab)) &&
      (!search || (i.student_name + " " + i.id).toLowerCase().includes(search)) &&
      (!filters.group || filters.group === i.batch_id) &&
      (!filters.kind || i.type === filters.kind) &&
      (!filters.from || day(i.requested_at) >= filters.from) &&
      (!filters.to || day(i.requested_at) <= filters.to),
  );
  const decisions = all
    .filter((i) => i.status !== "pending")
    .sort((a, b) => (b.decided_at || "").localeCompare(a.decided_at || ""));
  const pages = Math.max(1, Math.ceil(rows.length / size)),
    current = Math.min(page, pages),
    start = (current - 1) * size;
  const active = Object.values(filters).some(Boolean);
  const caught = !active && (!all.length || (tab === "pending" && !count("pending")));
  const RowButton = ({ it }: { it: Item }) => (
    <button
      className={it.status === "pending" ? primary : secondary}
      data-testid="review"
      onClick={() => setSelected(it)}
    >
      {it.status === "pending" ? "Review" : "View Details"} <ArrowRight size={14} />
    </button>
  );
  return (
    <section className={workspace}>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {metrics.map(([key, name, Icon, color]) => (
          <button
            key={key}
            onClick={() => reset(key)}
            className={
              panel +
              " tr-focus flex items-center gap-3 p-4 text-left transition-shadow sm:p-5 hover:shadow-[0_0_0_2px_var(--tr-400),var(--shadow-card)] " +
              (key === tab ? "shadow-[0_0_0_2px_var(--tr-600),var(--shadow-card)]" : "")
            }
          >
            <span className={"flex size-11 rounded-full items-center justify-center shrink-0 " + color}>
              <Icon size={21} />
            </span>
            <span>
              <span className="block text-muted text-label font-medium">{name}</span>
              <strong className="block text-[28px] font-semibold leading-tight tracking-[-0.03em] tabular-nums" data-testid={"count-" + key}>
                {items ? count(key) : "—"}
              </strong>
            </span>
          </button>
        ))}
      </div>
      {message && (
        <p role="status" className={panel + " px-4 py-3 font-medium"}>
          {message}
        </p>
      )}
      <div className={panel + " overflow-hidden"}>
        <div className="px-4 sm:px-5 flex flex-wrap gap-x-5 border-b border-line">
          {metrics.map(([key]) => (
            <button
              key={key}
              aria-pressed={tab === key}
              className={tabStyle(tab === key)}
              data-testid={"tab-" + key}
              onClick={() => change(key)}
            >
              {tabs[key]}
            </button>
          ))}
          {tab === "decided" && <span className={tabStyle(true)}>Request History</span>}
        </div>
        <div className="p-4 sm:px-5 flex flex-wrap gap-2 items-center">
          <label className="relative flex-1 min-w-[min(100%,225px)]">
            <Search className="absolute left-3 top-2.5 text-subtle" size={17} />
            <input
              type="search"
              className={field + " pl-9"}
              aria-label="Student name or request ID"
              placeholder="Search by student name or request ID"
              value={filters.search}
              onChange={(e) => update({ search: e.target.value })}
            />
          </label>
          <select
            aria-label="Learning group"
            className={field + " sm:w-auto sm:max-w-56"}
            value={filters.group}
            onChange={(e) => update({ group: e.target.value })}
          >
            <option value="">All learning groups</option>
            {[...groups].map(([id, n]) => (
              <option value={id} key={id}>
                {n}
              </option>
            ))}
          </select>
          <select
            aria-label="Request type"
            className={field + " sm:w-auto sm:max-w-56"}
            value={filters.kind}
            onChange={(e) => update({ kind: e.target.value })}
          >
            <option value="">All request types</option>
            {Object.entries(types).map(([id, [name]]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
          <button className={secondary} aria-expanded={open} onClick={() => setOpen(!open)}>
            <SlidersHorizontal size={15} />
            Filters{filters.from || filters.to ? " •" : ""}
          </button>
          {active && (
            <button className={secondary} onClick={() => update(empty)}>
              <RotateCcw size={14} />
              Clear
            </button>
          )}
          {open && (
            <div className="w-full grid sm:grid-cols-3 gap-3 pt-1">
              <label>
                Status
                <select className={field} value={tab} onChange={(e) => change(e.target.value as Tab)}>
                  {Object.entries({ ...tabs, decided: "Request History" }).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Submitted from
                <input
                  className={field}
                  type="date"
                  max={filters.to}
                  value={filters.from}
                  onChange={(e) => update({ from: e.target.value })}
                />
              </label>
              <label>
                Submitted through
                <input
                  className={field}
                  type="date"
                  min={filters.from}
                  value={filters.to}
                  onChange={(e) => update({ to: e.target.value })}
                />
              </label>
            </div>
          )}
        </div>
        {error ? (
          <div className="p-8 text-center">
            <p role="alert" className="text-danger mb-3">
              {error}
            </p>
            <button className={secondary} onClick={() => setReload((v) => v + 1)}>
              Retry
            </button>
          </div>
        ) : !items ? (
          <p className="p-10 text-center">Loading requests…</p>
        ) : !rows.length ? (
          <div className="text-center p-8 border-t border-line">
            {caught ? (
              <>
                <span className="mx-auto flex size-14 rounded-full bg-canvas text-brand items-center justify-center">
                  <CheckCheck size={29} />
                </span>
                <h2 className="text-xl font-semibold mt-3">You&apos;re all caught up!</h2>
                <p className="mb-4 mt-1 text-ink-soft">There are no student requests awaiting your review.</p>
                {tab !== "decided" && (
                  <button className={primary} onClick={() => reset("decided")}>
                    <History size={16} />
                    View Request History
                  </button>
                )}
                {!all.length && <p className="text-muted mt-3">No requests have been submitted yet.</p>}
              </>
            ) : (
              <>
                <Inbox className="mx-auto text-subtle mb-2" />
                <h2 className="font-semibold mb-2">
                  {tab === "decided" && !active ? "No decisions yet" : "No matching requests"}
                </h2>
                <button className={secondary} onClick={() => reset("all")}>
                  Show all requests
                </button>
              </>
            )}
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left max-lg:block">
                <thead className="max-lg:hidden bg-surface-2 text-ink-soft text-xs border-y border-line">
                  <tr>
                    {[
                      "Request ID",
                      "Student",
                      "Learning group",
                      "Request type",
                      "Submitted",
                      "Status",
                      "Action",
                    ].map((h) => (
                      <th key={h} className="px-3 py-3 font-semibold first:pl-5">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-line max-lg:block">
                  {rows.slice(start, start + size).map((it) => (
                    <tr
                      key={it.type + it.id}
                      data-testid={"approval-" + it.type}
                      className="hover:bg-surface-2 max-lg:grid max-lg:grid-cols-2 max-lg:gap-2 max-lg:p-4 lg:[&>td]:px-2.5 lg:[&>td]:py-4"
                    >
                      <td className="text-xs font-mono text-ink-soft lg:pl-5! max-lg:col-span-2 lg:w-32 lg:max-w-32">
                        {it.id}
                      </td>
                      <td>
                        <Person item={it} />
                      </td>
                      <td className="text-ink-soft">{it.batch}</td>
                      <td className="max-lg:col-span-2 lg:min-w-40">
                        <Category kind={it.type} />
                        <p className="text-xs text-muted mt-1">{summary(it)}</p>
                      </td>
                      <td className="text-ink-soft lg:min-w-28">{stamp(it.requested_at)}</td>
                      <td>
                        <Status value={it.status} />
                      </td>
                      <td className="whitespace-nowrap max-lg:col-span-2">
                        <RowButton it={it} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <footer className="flex flex-wrap justify-between items-center gap-3 p-4 border-t border-line text-ink-soft">
              <span>
                {start + 1}–{Math.min(start + size, rows.length)} of {rows.length} requests
              </span>
              <div className="flex items-center gap-2">
                <button
                  aria-label="Previous page"
                  className={secondary}
                  disabled={current === 1}
                  onClick={() => setPage(current - 1)}
                >
                  <ChevronLeft size={15} />
                </button>
                {current} / {pages}
                <button
                  aria-label="Next page"
                  className={secondary}
                  disabled={current === pages}
                  onClick={() => setPage(current + 1)}
                >
                  <ChevronRight size={15} />
                </button>
              </div>
            </footer>
          </>
        )}
      </div>
      {caught && decisions.length > 0 && !error && (
        <div className={panel + " p-5"}>
          <h2 className="font-semibold text-base mb-2">Recent decisions</h2>
          {decisions.slice(0, 3).map((it) => (
            <div key={it.id} className="flex flex-wrap items-center gap-3 border-t border-line py-3">
              <Person item={it} />
              <Category kind={it.type} />
              <span className="ml-auto">{it.decided_at && stamp(it.decided_at)}</span>
              <Status value={it.status} />
              <RowButton it={it} />
            </div>
          ))}
        </div>
      )}
      {selected && (
        <Drawer
          item={selected}
          items={all}
          close={close}
          done={(status) => {
            close();
            setMessage(selected.student_name + " · " + types[selected.type][0] + " " + status);
            setReload((v) => v + 1);
            window.dispatchEvent(new Event("approvals-changed"));
          }}
        />
      )}
    </section>
  );
}
