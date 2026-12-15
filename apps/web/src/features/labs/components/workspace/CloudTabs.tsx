"use client";

/**
 * Cloud Lab tabs (docs/labs/AI_NOTEBOOK_AND_CLOUD_LABS_PLAN.md §5.5): Console, Credentials and Cost.
 *
 * - Console: the lab's cloud resources grouped by service, with flag chips. A bucket always shows whether it is
 *   public: red "Public", or green "Not public" once the fix is in. It is read-only: changes happen in the terminal
 *   or with Terraform, because that is the skill being taught. It refreshes every 5 s while shown, and at once when
 *   the session events say the cloud changed (`useSessionEvents`).
 * - Credentials: the lab's emulator keys, the secret masked as on Qwiklabs (the habit matters), with Show and Copy.
 * - Cost: a teaching estimate from a dated ap-south-1 price list (practice only; hidden in assessments).
 */
import { Fragment, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Copy, Eye, EyeOff, HelpCircle } from "lucide-react";
import { Badge } from "@/components/ui";
import { fill, labsCopy } from "@/components/labs/copy";
import { cn } from "@/lib/cn";
import { labsApi } from "../../api/endpoints";
import { labsKeys } from "../../api/queries";
import type { CloudResource, CloudResourceFlag } from "../../api/schemas";

const t = labsCopy.cloud;
type Say = (text: string, tone?: "info" | "error") => void;

export const inr = (n: number) => Math.round(n).toLocaleString("en-IN");

const SERVICE_ORDER = ["s3", "iam", "lambda", "dynamodb", "ec2", "vpc"] as const;
/** Red for what exposes data or the account, amber for what costs or risks it (plan §5.5). */
const FLAG_TONE: Record<CloudResourceFlag, "danger" | "warning"> = {
  public: "danger", admin_access: "danger", unencrypted: "warning", no_versioning: "warning", no_lifecycle: "warning", costly: "warning",
};

export function groupResources(rs: CloudResource[]): { service: string; items: CloudResource[] }[] {
  const order = (s: string) => { const i = SERVICE_ORDER.indexOf(s as (typeof SERVICE_ORDER)[number]); return i < 0 ? SERVICE_ORDER.length : i; };
  const by = new Map<string, CloudResource[]>();
  for (const r of rs) by.set(r.service, [...(by.get(r.service) ?? []), r]);
  return [...by.entries()].sort(([a], [b]) => order(a) - order(b)).map(([service, items]) => ({ service, items }));
}

/** The short facts after a resource's name: "3 objects · Website on", "python3.12 · Function URL". */
export function detailLine(r: CloudResource): string {
  const d = r.details ?? {};
  const parts: string[] = [];
  if (r.type === "bucket") {
    if (d.objects !== undefined) parts.push(d.objects === "1" ? t.detail.objects_one : fill(t.detail.objects, { n: d.objects }));
    if (d.website === "on") parts.push(t.detail.website_on);
    if (d.lifecycle) parts.push(d.lifecycle);
  } else if (r.type === "user") {
    if (d.policies) parts.push(d.policies);
  } else if (r.type === "function") {
    if (d.runtime) parts.push(d.runtime);
    if (d.url) parts.push(t.detail.url);
  } else if (r.type === "table") {
    if (d.items !== undefined) parts.push(fill(t.detail.items, { n: d.items }));
    if (d.key) parts.push(fill(t.detail.key, { key: d.key }));
  } else {
    parts.push(...Object.values(d));
  }
  return parts.join(" · ");
}

export function ConsoleTab({ sessionId, active }: { sessionId: string; active: boolean }) {
  const q = useQuery({
    queryKey: labsKeys.cloudResources(sessionId),
    queryFn: () => labsApi.cloudResources(sessionId),
    refetchInterval: active ? 5000 : false,
    enabled: active,
  });
  const [open, setOpen] = useState<string | null>(null);
  return (
    <div className="h-full overflow-y-auto bg-surface text-ink" data-testid="cloud-console">
      <p className="border-b border-line px-4 py-2 text-caption text-muted">{t.console_note}</p>
      {!q.data && <p className="px-4 py-6 text-body text-muted">{q.isError ? labsCopy.common.something_wrong : t.loading}</p>}
      {q.data?.length === 0 && <p className="px-4 py-6 text-body text-muted" data-testid="cloud-console-empty">{t.console_empty}</p>}
      {q.data && q.data.length > 0 && (
        <div className="divide-y divide-line">
          {groupResources(q.data).map((g) => (
            <section key={g.service} className="grid grid-cols-[120px_1fr] gap-x-4 px-4 py-3" aria-label={t.services[g.service] ?? g.service} data-testid={`cloud-service-${g.service}`}>
              <h3 className="pt-1 text-label font-medium text-ink-soft">{t.services[g.service] ?? g.service} ({g.items.length})</h3>
              <ul className="space-y-2">
                {g.items.map((r) => {
                  const warn = r.flags;
                  const isOpen = open === r.id;
                  return (
                    <li key={r.id} data-testid={`cloud-resource-${r.name}`}>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-body text-ink">{r.name}</span>
                        {detailLine(r) && <span className="text-label text-muted">{detailLine(r)}</span>}
                        {r.type === "bucket" && (
                          r.flags.includes("public")
                            ? <Badge tone="danger" data-testid="cloud-public" data-public="true">{t.flags.public}</Badge>
                            : <Badge tone="success" data-testid="cloud-public" data-public="false">{t.not_public}</Badge>
                        )}
                        {warn.filter((f) => !(r.type === "bucket" && f === "public")).map((f) => (
                          <Badge key={f} tone={FLAG_TONE[f]} data-testid={`cloud-flag-${f}`}>{t.flags[f] ?? f}</Badge>
                        ))}
                        {warn.length > 0 && (
                          <button type="button" onClick={() => setOpen(isOpen ? null : r.id)} aria-expanded={isOpen}
                            className="inline-flex items-center gap-1 text-label text-brand hover:underline" data-testid="cloud-whats-wrong">
                            <HelpCircle className="h-3.5 w-3.5" aria-hidden />{isOpen ? t.hide_help : t.whats_wrong}
                          </button>
                        )}
                      </div>
                      {isOpen && (
                        <ul className="mt-1.5 space-y-1 rounded-tile bg-surface-2 px-3 py-2 text-label text-ink-soft" data-testid="cloud-why">
                          {warn.map((f) => <li key={f}><span className="font-medium text-ink">{t.flags[f] ?? f}:</span> {t.why[f]}</li>)}
                        </ul>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

export function CredentialsTab({ sessionId, onMessage }: { sessionId: string; onMessage: Say }) {
  const q = useQuery({ queryKey: labsKeys.cloudCredentials(sessionId), queryFn: () => labsApi.cloudCredentials(sessionId), staleTime: Infinity });
  const [shown, setShown] = useState(false);
  const copy = async (value: string) => {
    try { await navigator.clipboard.writeText(value); } catch { /* no clipboard (an http page) */ }
    onMessage(t.copied);
  };
  const k = q.data;
  const rows: { label: string; value: string; secret?: boolean; copy?: boolean; id: string }[] = k ? [
    { id: "access", label: t.access_key, value: k.accessKeyId, copy: true },
    { id: "secret", label: t.secret_key, value: k.secretAccessKey, secret: true, copy: true },
    { id: "region", label: t.region, value: k.region },
    { id: "endpoint", label: t.endpoint, value: k.endpointUrl },
  ] : [];
  return (
    <div className="h-full overflow-y-auto bg-surface px-4 py-4 text-ink" data-testid="cloud-credentials">
      {!k && <p className="text-body text-muted">{q.isError ? labsCopy.common.something_wrong : t.loading}</p>}
      {k && (
        <>
          <dl className="grid max-w-2xl grid-cols-[160px_1fr] items-center gap-x-4 gap-y-3">
            {rows.map((r) => (
              <Fragment key={r.id}>
                <dt className="text-label text-muted">{r.label}</dt>
                <dd className="flex min-w-0 items-center gap-2">
                  <code className="truncate rounded-tile bg-surface-2 px-2 py-1 font-mono text-label" data-testid={`cloud-cred-${r.id}`}>
                    {r.secret && !shown ? "•".repeat(24) : r.value}
                  </code>
                  {r.secret && (
                    <button type="button" onClick={() => setShown((v) => !v)} className="inline-flex items-center gap-1 text-label text-brand hover:underline" data-testid="cloud-cred-show">
                      {shown ? <EyeOff className="h-3.5 w-3.5" aria-hidden /> : <Eye className="h-3.5 w-3.5" aria-hidden />}{shown ? t.hide : t.show}
                    </button>
                  )}
                  {r.copy && (
                    <button type="button" onClick={() => copy(r.value)} aria-label={fill(t.copy_label, { name: r.label })} title={t.copy}
                      className="rounded-tile p-1 text-muted hover:bg-line-soft hover:text-ink" data-testid={`cloud-copy-${r.id}`}>
                      <Copy className="h-3.5 w-3.5" aria-hidden />
                    </button>
                  )}
                </dd>
              </Fragment>
            ))}
          </dl>
          <p className="mt-5 max-w-2xl rounded-tile bg-warning-soft px-3 py-2 text-label text-warning" data-testid="cloud-keys-note">{k.consoleNote ?? t.keys_only} {t.keys_note}</p>
          <p className="mt-2 text-label text-muted">{t.env_hint}</p>
        </>
      )}
    </div>
  );
}

export function CostTab({ sessionId, active }: { sessionId: string; active: boolean }) {
  const q = useQuery({ queryKey: labsKeys.cloudCost(sessionId), queryFn: () => labsApi.cloudCost(sessionId), refetchInterval: active ? 5000 : false });
  const c = q.data;
  return (
    <div className="h-full overflow-y-auto bg-surface px-4 py-4 text-ink" data-testid="cloud-cost">
      {!c && <p className="text-body text-muted">{q.isError ? labsCopy.common.something_wrong : t.loading}</p>}
      {c && (
        <div className="max-w-2xl">
          <p className="text-title font-semibold text-ink" data-testid="cloud-cost-total">{fill(t.cost_total, { inr: inr(c.monthlyInr) })}</p>
          {c.lines.length === 0 ? <p className="mt-3 text-body text-muted">{t.cost_none}</p> : (
            <ul className="mt-3 divide-y divide-line rounded-card border border-line">
              {c.lines.map((l) => {
                const big = l.monthlyInr >= 1000;
                return (
                  <li key={l.resource} className={cn("px-3 py-2", big && "bg-warning-soft")} data-testid="cloud-cost-line" data-costly={big ? "true" : "false"}>
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="font-mono text-label text-ink">{l.resource}</span>
                      <span className={cn("text-body font-semibold tabular-nums", big ? "text-warning" : "text-ink")}>{l.monthlyInr ? `₹${inr(l.monthlyInr)}` : t.cost_free}</span>
                    </div>
                    {l.note && <p className={cn("mt-0.5 text-caption", big ? "text-warning" : "text-muted")}>{l.note}</p>}
                  </li>
                );
              })}
            </ul>
          )}
          <p className="mt-3 text-caption text-muted">{fill(t.cost_footer, { date: c.priceDate })}</p>
        </div>
      )}
    </div>
  );
}
