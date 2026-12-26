import { useEffect, useState } from "react";
import { Button, Field, Input, Select } from "@/components/ui";
import { report, adminStop, setLimits, type Limits, type Report } from "./workspaces";
import { message, pretty } from "./model";
import { duration } from "./runtime";
import { csv, download } from "./storage";

const limitFields: [keyof Limits, string, number][] = [
  ["seats", "Workspaces at once", 1],
  ["quota", "CPU minutes per student and day", 60],
  ["gpu_quota", "GPU minutes per student and day", 60],
  ["idle", "Stop when idle after (min)", 60],
  ["lifetime", "Session limit (min)", 60],
  ["disk", "Storage per project (MB)", 1],
];

export default function LiveManagement() {
  const [data, setData] = useState<Report>();
  const [error, setError] = useState("");
  const [fetched, setFetched] = useState(0);
  const [group, setGroup] = useState<"student" | "batch" | "program">("student");
  async function refresh(id?: string) {
    try {
      setData(await (id ? adminStop(id) : report(true)));
      setFetched(Date.now());
      setError("");
    } catch (e) {
      setError(message(e));
    }
  }
  useEffect(() => {
    const timer = setInterval(() => void refresh(), 20000);
    const first = setTimeout(() => void refresh(), 0);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, []);
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);
  async function save(form: HTMLFormElement) {
    const f = new FormData(form);
    setNotice("");
    setSaving(true);
    try {
      setData(
        await setLimits(Object.fromEntries(limitFields.map(([k, , unit]) => [k, Math.round(Number(f.get(k)) * unit)]))),
      );
      setNotice("Limits saved. They apply to new workspaces. The idle limit also applies to running ones.");
      setError("");
    } catch (e) {
      setError(message(e));
    } finally {
      setSaving(false);
    }
  }
  const live = data?.sessions ?? [];
  /** Name and register number, from the portal's own records. The id only when the student no longer exists. */
  const who = (id: string) => {
    const p = data?.people?.[id];
    return p ? p.name + (p.register ? ` (${p.register})` : "") : id;
  };
  const sum = (key: "load" | "memory" | "disk") => live.reduce((n, s) => n + (s[key] ?? 0), 0);
  const gpu = live.find((s) => s.gpu_load !== undefined);
  const now = data ? Math.max(0, ...(data.sessions ?? []).map((s) => s.touch ?? 0)) : 0;
  const totals = new Map<string, number>();
  for (const row of data?.history ?? []) {
    const id = group === "student" ? who(row.student) : (row[group] ?? "Independent");
    totals.set(id, (totals.get(id) ?? 0) + Math.max(0, (row.end ?? Math.max(now, row.start)) - row.start));
  }
  return (
    <section className="rounded-card border border-line p-5 bg-white space-y-3">
      <div className="flex items-center gap-3">
        <h2 className="font-semibold text-heading mr-auto">Lab workspaces</h2>
        <Button variant="secondary" size="sm" onClick={() => refresh()}>
          Refresh live data
        </Button>
      </div>
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {!data ? (
        !error && <p>Checking local manager…</p>
      ) : (
        <>
          <div className="grid gap-3 grid-cols-2 md:grid-cols-4">
            {[
              ["Active workspaces", data.used ?? 0],
              ["Can start now", data.free ?? Math.max(0, (data.seats ?? 0) - (data.used ?? 0))],
              ["Waiting in the queue", data.queued ?? 0],
              ["Free memory for labs", data.memory_free === undefined ? "Unknown" : data.memory_free + " MB"],
              ["Free disk", data.host?.disk === undefined ? "Unknown" : (data.host.disk / 1024).toFixed(1) + " GB"],
              ["GPU", data.gpu ? (data.gpuName ?? "Ready") + (data.gpuBusy ? " · in use" : "") : "Unavailable"],
              ["Containers", live.filter((s) => !s.vm).length],
              ["Virtual machines", data.vm ? live.filter((s) => s.vm).length : "Unavailable"],
              ["CPU in use", sum("load").toFixed(1) + " of " + (data.host?.cpus ?? "?") + " CPUs"],
              ["Memory in use", pretty(sum("memory")) + " of " + pretty(data.host?.memory ?? 0)],
              ["GPU load", gpu ? gpu.gpu_load + "% · " + gpu.gpu_memory + " MB" : "—"],
              [
                "Project storage",
                data.metrics?.volume_bytes === undefined
                  ? "Measuring…"
                  : pretty(data.metrics.volume_bytes) + " in " + data.metrics.volumes + " volumes",
              ],
              ["Failed starts, 7 days", data.failures ?? 0],
              ["Leftovers removed", data.metrics?.cleaned ?? 0],
            ].map(([name, value]) => (
              <div key={name} className="bg-slate-50 rounded-tile p-3">
                <div className="text-muted">{name}</div>
                <b>{value}</b>
              </div>
            ))}
          </div>
          <p>
            Installed environments: {data.profiles.join(", ")}. Memory is measured every 3 seconds, processor and
            storage per workspace every 30 seconds, total storage every 10 minutes.
          </p>
          {data.limits && data.bounds && (
            <details>
              <summary>Limits</summary>
              <form
                key={JSON.stringify(data.limits)}
                className="grid grid-cols-2 md:grid-cols-3 gap-3 my-3 items-end"
                onSubmit={(e) => {
                  e.preventDefault();
                  void save(e.currentTarget);
                }}
              >
                {limitFields.map(([k, label, unit]) => (
                  <Field key={k} label={label}>
                    <Input
                      name={k}
                      type="number"
                      required
                      min={Math.ceil(data.bounds![k][0] / unit)}
                      max={Math.floor(data.bounds![k][1] / unit)}
                      defaultValue={data.limits![k] / unit}
                      step="any"
                    />
                  </Field>
                ))}
                <Button type="submit" disabled={saving}>
                  {saving ? "Saving…" : "Save limits"}
                </Button>
              </form>
            </details>
          )}
          {!live.length && <p>No running workspaces.</p>}
          {(data.sessions ?? []).map((active) => (
            <div key={active.session} className="flex flex-wrap items-center gap-3">
              <b className="font-medium">{who(active.student)}</b> · {active.profile} · {active.machine} · {active.state} ·{" "}
              {active.memory == null
                ? `${active.cpu} CPUs and ${active.ram} GB, use not measured yet`
                : `${active.load ?? 0} of ${active.cpu} CPUs · ${pretty(active.memory)} of ${active.ram} GB`}
              {active.disk !== undefined && " · " + active.disk + " of " + active.disk_limit + " MB stored"}
              {" · idle " + duration(Math.max(0, Math.round((fetched - (active.touch ?? fetched / 1000) * 1000) / 1000)))}
              <Button
                size="sm"
                onClick={() => {
                  if (confirm("Stop this local workspace and preserve its files?")) void refresh(active.session);
                }}
              >
                Stop live session
              </Button>
            </div>
          ))}
          {!!data.queue?.length && (
            <div>
              <h3 className="font-semibold">Queue</h3>
              <ol className="list-decimal pl-5">
                {data.queue.map((t) => (
                  <li key={t.student}>
                    {who(t.student)} · {t.profile}{t.gpu ? " · GPU" : ""} · waiting since {new Date(t.since * 1000).toLocaleTimeString()}
                  </li>
                ))}
              </ol>
            </div>
          )}
          <details>
            <summary>Session history and usage reports · {data.history.length} latest</summary>
            <div className="flex gap-3 my-3">
              <Select value={group} onChange={(e) => setGroup(e.target.value as typeof group)}>
                {["student", "batch", "program"].map((k) => (
                  <option key={k}>{k}</option>
                ))}
              </Select>
              <Button
                size="sm"
                onClick={() => download("local-usage.csv", csv([[group, "CPU seconds"], ...Array.from(totals)]))}
              >
                Export usage
              </Button>
            </div>
            <div className="max-h-64 overflow-auto">
              <table className="w-full text-left">
                <thead>
                  <tr>
                    {["Start", "Student", "Batch", "Program", "Profile", "State"].map((h) => (
                      <th key={h}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.history
                    .slice()
                    .reverse()
                    .map((r) => (
                      <tr key={r.session}>
                        <td>{new Date(r.start * 1000).toLocaleString()}</td>
                        <td>{who(r.student)}</td>
                        <td>{r.batch}</td>
                        <td>{r.program}</td>
                        <td>{r.profile}</td>
                        <td>{r.reason ?? "Running"}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </details>
        </>
      )}
    </section>
  );
}
