import { useCallback, useEffect, useState } from "react";
import { Badge, Button, Field, Input, Select } from "@/components/ui";
import { cloud, rupees, type Cloud, type CloudRequest } from "./access";
import { message } from "./model";

const states: Record<string, string> = {
  ready: "Available",
  blocked_by_credentials: "No account configured",
  blocked_by_limit: "No budget",
  not_implemented: "Not available",
};
const labels: Record<CloudRequest["status"], string> = {
  pending: "Waiting for approval",
  denied: "Declined",
  active: "Active",
  cleaning: "Removing resources",
  cleaned: "Ended and removed",
};

/** Real company cloud accounts: students ask, IREP staff decide. Local practice needs none of this. */
export default function CloudAccess({ staff = false }: { staff?: boolean }) {
  const [data, setData] = useState<Cloud>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(() => cloud.get().then(setData), []);
  useEffect(() => {
    Promise.resolve()
      .then(refresh)
      .catch((e) => setError(message(e)));
  }, [refresh]);
  async function act(work: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try {
      await work();
      await refresh();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  const ready = data?.providers.filter((p) => p.state === "ready") ?? [];
  const open = data?.requests.some((r) => ["pending", "active", "cleaning"].includes(r.status));
  return (
    <section className="p-5 space-y-3 bg-white rounded-card border border-line" data-testid="cloud-access">
      <h2 className="text-heading font-semibold">Real cloud accounts</h2>
      <p className="text-muted">
        The Cloud lab works without an account, on emulators that cost nothing. Real accounts need approval, have a time
        limit, and everything created in them is removed at the end.
      </p>
      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
      {!data && !error && <p role="status">Checking cloud accounts…</p>}
      {data && (
        <>
          <ul className="grid gap-2 sm:grid-cols-2">
            {data.providers.map((p) => (
              <li key={p.key}>
                <strong>{p.name}</strong>{" "}
                <Badge tone={p.state === "ready" ? "success" : "warning"}>{states[p.state] ?? p.state}</Badge>
                {p.detail && <p className="text-label text-muted">{p.detail}</p>}
              </li>
            ))}
          </ul>
          {staff && (
            <p>
              Reserved this month: {rupees(data.reserved_paise ?? 0)} of {rupees(data.limit_paise ?? 0)}. This is the
              approved budget, not the provider’s invoice.
            </p>
          )}
          {!staff && ready.length > 0 && !open && (
            <form
              className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 items-end"
              onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                const get = (k: string) => String(f.get(k)).trim();
                void act(() =>
                  cloud.request({
                    provider: get("provider"),
                    template: get("template"),
                    region: get("region"),
                    hours: Number(get("hours")),
                    reason: get("reason"),
                  }),
                );
              }}
            >
              <Field label="Provider">
                <Select name="provider">
                  {ready.map((p) => (
                    <option key={p.key} value={p.key}>
                      {p.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Resource">
                <Select name="template">
                  {data.templates.map((t) => (
                    <option key={t.key} value={t.key}>
                      {t.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Region">
                <Select name="region">
                  {data.regions.map((r) => (
                    <option key={r}>{r}</option>
                  ))}
                </Select>
              </Field>
              <Field label={"Hours (1 to " + data.max_hours + ")"}>
                <Input name="hours" type="number" min={1} max={data.max_hours} defaultValue={1} required />
              </Field>
              <Field label="What will you practise?">
                <Input name="reason" minLength={5} maxLength={300} required />
              </Field>
              <Button type="submit" disabled={busy}>
                Request access
              </Button>
            </form>
          )}
          {staff && !data.requests.length && <p>No requests.</p>}
          {data.requests.slice(0, staff ? 100 : 5).map((r) => (
            <div key={r.id} className="flex flex-wrap items-center gap-3 border-t border-line pt-3">
              <div className="mr-auto min-w-0">
                <strong>
                  {data.templates.find((t) => t.key === r.template)?.name ?? r.template} · {r.region} · {r.hours} h
                </strong>
                <p className="text-label text-muted">
                  {staff && r.student + " · "}
                  {rupees(r.budget_paise)} · {r.reason}
                  {r.expires_at && " · Until " + new Date(r.expires_at).toLocaleString("en-GB")}
                  {r.note && " · " + r.note}
                </p>
                {r.cleanup?.error && <p className="text-danger">Cleanup failed ({r.cleanup.error}). It is tried again.</p>}
              </div>
              <Badge tone={r.status === "active" ? "success" : r.status === "denied" ? "danger" : "warning"}>
                {labels[r.status]}
              </Badge>
              {staff && r.status === "pending" && (
                <>
                  <Button size="sm" disabled={busy} onClick={() => void act(() => cloud.decide(r.id, true, ""))}>
                    Approve
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={busy}
                    onClick={() => {
                      const note = prompt("Reason for declining");
                      if (note?.trim()) void act(() => cloud.decide(r.id, false, note.trim()));
                    }}
                  >
                    Decline
                  </Button>
                </>
              )}
              {(r.status === "active" || (!staff && r.status === "pending")) && (
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={busy}
                  onClick={() => {
                    if (confirm("End this cloud access? Everything created with it is deleted.")) void act(() => cloud.end(r.id));
                  }}
                >
                  End now
                </Button>
              )}
            </div>
          ))}
        </>
      )}
    </section>
  );
}
