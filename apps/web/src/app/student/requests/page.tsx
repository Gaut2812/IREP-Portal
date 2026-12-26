"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, Send } from "lucide-react";
import { RoleGuard } from "@/components/RoleGuard";
import { AppShell } from "@/components/AppShell";
import { fetchApi } from "@/lib/api";
import { workspace, panel, field, primary, secondary } from "@/components/workspaceStyles";
import {
  Category,
  Details,
  Status,
  local,
  stamp,
  statusError,
  summary,
  types,
  type Item,
  type Kind,
} from "@/components/StudentRequests";

interface Choice {
  kind: Kind;
  target_id: string;
  title: string;
  original_at: string;
  limit?: string;
}
interface Data {
  items: Item[];
  options: Choice[];
}
export default function Page() {
  return (
    <RoleGuard allowedRoles={["student"]}>
      <AppShell pageTitle="My Requests">
        <Requests />
      </AppShell>
    </RoleGuard>
  );
}

function Requests() {
  const [data, setData] = useState<Data>();
  const [reload, setReload] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [kind, setKind] = useState("");
  const [target, setTarget] = useState("");
  const [date, setDate] = useState("");
  const [reason, setReason] = useState("");
  useEffect(() => {
    let live = true;
    const load = async () => {
      try {
        const result = await fetchApi<Data>("/student/requests");
        if (live) {
          setData(result);
          setError("");
        }
      } catch (e) {
        if (live) setError(statusError(e));
      }
    };
    void load();
    window.addEventListener("focus", load);
    return () => {
      live = false;
      window.removeEventListener("focus", load);
    };
  }, [reload]);
  const choices = data?.options || [];
  const options = choices.filter((o) => o.kind === kind);
  const picked = options.find((o) => o.target_id === target);
  const day = kind === "project_extension";
  async function submit() {
    if (!picked || busy) return;
    setBusy(true);
    setError("");
    setSent(false);
    try {
      await fetchApi("/student/requests", {
        method: "POST",
        body: JSON.stringify({
          kind,
          target_id: target,
          reason: reason.trim(),
          requested_for: kind === "leave" ? null : date + (day ? "T00:00:00" : ":00"),
        }),
      });
      setSent(true);
      setKind("");
      setTarget("");
      setDate("");
      setReason("");
      setReload((v) => v + 1);
    } catch (e) {
      setError(statusError(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className={workspace}>
      <section className={panel + " p-5 space-y-4"}>
        <div className="flex flex-wrap gap-2 items-center">
          <h2 className="text-lg font-semibold mr-auto">New request</h2>
          <Link className={secondary} href="/student/labs">
            Virtual lab access <ArrowUpRight size={14} />
          </Link>
          <Link className={secondary} href="/student/certificates">
            Certificate verification <ArrowUpRight size={14} />
          </Link>
        </div>
        {!data && !error ? (
          <p>Loading requests…</p>
        ) : data && !choices.length ? (
          <p>No eligible sessions, deadlines or interviews.</p>
        ) : data ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
            className="space-y-4"
          >
            <div className="grid sm:grid-cols-2 gap-3">
              <label>
                Request type
                <select
                  className={field}
                  required
                  value={kind}
                  onChange={(e) => {
                    setKind(e.target.value);
                    setTarget("");
                    setSent(false);
                    setDate("");
                    setReason("");
                    setError("");
                  }}
                >
                  <option value="">Select request type</option>
                  {[...new Set(choices.map((o) => o.kind))].map((k) => (
                    <option value={k} key={k}>
                      {types[k][0]}
                    </option>
                  ))}
                </select>
              </label>
              {kind && (
                <label>
                  {kind === "leave" ? "Session" : "Assignment"}
                  <select
                    className={field}
                    required
                    value={target}
                    onChange={(e) => {
                      setTarget(e.target.value);
                      setDate("");
                    }}
                  >
                    <option value="">Select an item</option>
                    {options.map((o) => (
                      <option value={o.target_id} key={o.target_id}>
                        {local(o.original_at, day)} · {o.title}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
            {picked && (
              <>
                {kind === "leave" ? (
                  <p>Leave applies to eligible sessions on {local(picked.original_at, true)}.</p>
                ) : (
                  <label className="block max-w-sm">
                    {kind === "interview_reschedule" ? "New interview time" : "New deadline"} (timetable time)
                    <input
                      className={field}
                      type={day ? "date" : "datetime-local"}
                      required
                      max={picked.limit || undefined}
                      value={date}
                      onChange={(e) => setDate(e.target.value)}
                    />
                  </label>
                )}
                <label className="block">
                  Reason
                  <textarea
                    required
                    minLength={5}
                    maxLength={1000}
                    rows={3}
                    className={field}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                  />
                </label>
                <button className={primary} type="submit" disabled={busy || reason.trim().length < 5}>
                  <Send size={15} />
                  {busy ? "Sending…" : "Submit request"}
                </button>
              </>
            )}
          </form>
        ) : null}
        {sent && (
          <p role="status" className="text-green-800">
            Request sent to your trainer.
          </p>
        )}
        {error && (
          <p role="alert" className="text-danger">
            {error}{" "}
            <button className={secondary} onClick={() => setReload((v) => v + 1)}>
              Refresh
            </button>
          </p>
        )}
      </section>
      {data && (
        <section className={panel + " p-5"}>
          <h2 className="text-lg font-semibold pb-3">Request history</h2>
          {!data.items.length && <p>No requests yet.</p>}
          {data.items.map((it) => (
            <details key={it.type + it.id} className="py-4 border-t border-line">
              <summary className="cursor-pointer">
                <span className="inline-flex w-[95%] flex-wrap justify-between gap-2 align-middle">
                  <Category kind={it.type} />
                  <span>{summary(it)}</span>
                  <span>{stamp(it.requested_at)}</span>
                  <Status value={it.status} />
                </span>
              </summary>
              <div className="bg-slate-50 rounded-card p-4 mt-3">
                <p className="font-mono text-slate-500 mb-2">{it.id}</p>
                <Details item={it} />
              </div>
            </details>
          ))}
        </section>
      )}
    </div>
  );
}
