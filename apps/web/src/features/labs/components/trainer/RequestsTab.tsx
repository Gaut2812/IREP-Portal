"use client";

/**
 * T4 Access requests (UI reference p13): a card per open request with its facts (weekly use, size, rules signed,
 * minor and parent co-sign), a validity or extra-minutes choice, Deny (optional note) and Approve; bulk approve of
 * the selected cards; then this week's decisions and the history. Nothing changes until the trainer approves
 * (release rule, INTERCONNECT §5.1).
 */
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Badge, inputClass } from "@/components/ui";
import { fill, labError, labsCopy } from "@/components/labs/copy";
import { cn } from "@/lib/cn";
import { LabsApiError } from "../../api/client";
import { labsApi } from "../../api/endpoints";
import { labsKeys, useLabRequests } from "../../api/queries";
import type { LabRequest } from "../../api/schemas";
import { fmtAgo, fmtDayTime } from "../../lib/format";
import { useNow } from "../../lib/useNow";
import { labButton } from "../common/buttons";
import LabDialog from "../common/LabDialog";
import { fromLocalInput, IST_MS } from "./Builder";

const b = labsCopy.board;
type Say = (text: string, tone?: "info" | "error") => void;
type Until = "today" | "tomorrow" | "week";
type Choice = { until: Until; extraMin: number };
const DAY = 86_400_000;
const EXTRA = [30, 60, 120];
const TYPE_LABEL: Record<LabRequest["type"], string> = { multi_node: b.type_multi_node, extra_time: b.type_extra_time, cyber_range: b.type_cyber_range };

/** End of the IST day that is `days` after today. */
export function untilIso(u: Until, now: number): string {
  const days = u === "today" ? 0 : u === "tomorrow" ? 1 : 7;
  return fromLocalInput(`${new Date(now + IST_MS + days * DAY).toISOString().slice(0, 10)}T23:59`);
}

export function decisionBody(r: LabRequest, c: Choice, now: number) {
  return r.type === "extra_time"
    ? { decision: "approve" as const, extraMin: c.extraMin }
    : { decision: "approve" as const, expiresAt: untilIso(c.until, now) };
}

/** One fact line per card, as p13 writes it: size and duration, weekly use, rules and parent co-sign; then when asked. */
export function metaLine(r: LabRequest, now: number): string {
  const m = r.meta ?? {};
  const out: string[] = [];
  if (m.vcpu !== undefined && m.memGb !== undefined) {
    out.push([fill(b.meta_size, { vcpu: m.vcpu, mem: m.memGb }), m.durationMin !== undefined ? fill(b.meta_duration, { min: m.durationMin }) : ""].filter(Boolean).join(" "));
  }
  if (m.weeklyUsedMin !== undefined && m.weeklyLimitMin !== undefined) out.push(fill(b.meta_week, { used: m.weeklyUsedMin, limit: m.weeklyLimitMin }));
  if (m.rulesSigned) out.push(b.meta_rules);
  if (m.minor) out.push(m.parentCoSigned ? fill(b.meta_parent, { minor: b.meta_minor }) : b.meta_minor);
  out.push(fill(b.asked, { ago: fmtAgo(r.createdAt, now) }));
  return out.join(" · ");
}

export default function RequestsTab({ say }: { say: Say }) {
  const qc = useQueryClient();
  const q = useLabRequests();
  const now = useNow();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [choices, setChoices] = useState<Record<string, Choice>>({});
  const [denyFor, setDenyFor] = useState<LabRequest | null>(null);
  const [history, setHistory] = useState(false);
  const all = q.data ?? [];
  const pending = all.filter((r) => r.status === "pending");
  const weekAgo = now - 7 * DAY;
  const decided = all.filter((r) => r.status !== "pending").sort((x, y) => Date.parse(y.decidedAt ?? y.createdAt) - Date.parse(x.decidedAt ?? x.createdAt));
  const thisWeek = decided.filter((r) => Date.parse(r.decidedAt ?? r.createdAt) >= weekAgo);
  // extra time starts at what the student asked for (p13: "+120 min this week")
  const choice = (r: LabRequest): Choice => choices[r.requestId] ?? { until: "today", extraMin: r.extraMin && EXTRA.includes(r.extraMin) ? r.extraMin : 60 };
  const refresh = () => {
    qc.invalidateQueries({ queryKey: labsKeys.labRequests() });
    qc.invalidateQueries({ queryKey: [...labsKeys.all, "trainer", "usage"] });
  };

  const decide = useMutation({
    mutationFn: async (v: { rows: LabRequest[]; deny?: string }) => {
      for (const r of v.rows) {
        await labsApi.decideLabRequest(r.requestId, v.deny !== undefined
          ? { decision: "deny", ...(v.deny.trim() ? { note: v.deny.trim() } : {}) }
          : decisionBody(r, choice(r), now));
      }
    },
    onSuccess: (_d, v) => {
      for (const r of v.rows) say(fill(v.deny !== undefined ? b.denied_toast : b.approved_toast, { name: r.name }));
      setSelected((s) => { const n = new Set(s); v.rows.forEach((r) => n.delete(r.requestId)); return n; });
      setDenyFor(null);
      refresh();
    },
    onError: (e) => { say(e instanceof LabsApiError ? labError(e.code) : labsCopy.common.something_wrong, "error"); refresh(); },
  });
  const chosen = pending.filter((r) => selected.has(r.requestId));

  return (
    <div className="space-y-5" data-testid="requests-tab">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-body text-muted">{b.requests_intro}</p>
        <button type="button" className={labButton.action} disabled={!chosen.length || decide.isPending}
          onClick={() => decide.mutate({ rows: chosen })} data-testid="approve-selected">{fill(b.approve_selected, { n: chosen.length })}</button>
      </div>

      {pending.length === 0 && <p className="rounded-card border border-line bg-surface p-6 text-center text-body text-muted">{b.no_requests}</p>}
      <div className="space-y-3">
        {pending.map((r) => {
          const c = choice(r);
          const set = (p: Partial<Choice>) => setChoices((m) => ({ ...m, [r.requestId]: { ...c, ...p } }));
          return (
            <article key={r.requestId} className={cn("rounded-card border bg-surface p-4 shadow-card", selected.has(r.requestId) ? "border-brand" : "border-line")}
              data-testid={`request-${r.requestId}`}>
              <div className="flex flex-wrap items-center gap-4">
                <input type="checkbox" className="size-5 accent-brand" aria-label={r.name} checked={selected.has(r.requestId)}
                  onChange={(e) => setSelected((s) => { const n = new Set(s); if (e.target.checked) n.add(r.requestId); else n.delete(r.requestId); return n; })} />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-body font-semibold text-ink">{r.name}</span>
                    <Badge tone={r.type === "cyber_range" ? "danger" : r.type === "multi_node" ? "info" : "warning"}>{TYPE_LABEL[r.type]}</Badge>
                  </div>
                  {r.detail && <p className="mt-1 text-body text-ink-soft">&quot;{r.detail}&quot;</p>}
                  <p className="mt-1 text-label text-muted" data-testid="request-meta">{metaLine(r, now)}</p>
                </div>
                {r.type === "extra_time" ? (
                  <label className="space-y-1"><span className="block text-label text-ink-soft">{b.add_time}</span>
                    <select className={cn(inputClass, "w-48")} value={c.extraMin} onChange={(e) => set({ extraMin: Number(e.target.value) })} data-testid="extra-min">
                      {EXTRA.map((m) => <option key={m} value={m}>{fill(b.add_min, { n: m })}</option>)}
                    </select>
                  </label>
                ) : (
                  <label className="space-y-1"><span className="block text-label text-ink-soft">{b.valid_until}</span>
                    <select className={cn(inputClass, "w-48")} value={c.until} onChange={(e) => set({ until: e.target.value as Until })} data-testid="valid-until">
                      <option value="today">{b.until_today}</option><option value="tomorrow">{b.until_tomorrow}</option><option value="week">{b.until_week}</option>
                    </select>
                  </label>
                )}
                <div className="flex gap-2">
                  <button type="button" className={labButton.secondary} disabled={decide.isPending} onClick={() => setDenyFor(r)} data-testid="deny">{b.deny}</button>
                  <button type="button" className={labButton.action} disabled={decide.isPending} onClick={() => decide.mutate({ rows: [r] })} data-testid="approve">{b.approve}</button>
                </div>
              </div>
            </article>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-1.5 text-body text-muted">
        <span data-testid="decided-line">{fill(b.decided, { a: thisWeek.filter((r) => r.status === "approved").length, d: thisWeek.filter((r) => r.status === "denied").length })}</span>
        {decided.length > 0 && <span aria-hidden>·</span>}
        {decided.length > 0 && (
          <button type="button" className="text-brand underline" onClick={() => setHistory((h) => !h)} data-testid="toggle-history">
            {history ? b.hide_history : b.view_history}
          </button>
        )}
      </div>
      {history && (
        <ul className="divide-y divide-line-soft rounded-card border border-line bg-surface" data-testid="history">
          {decided.map((r) => (
            <li key={r.requestId} className="flex flex-wrap items-center gap-2 px-4 py-2.5 text-body">
              <span className="text-ink">{r.name}</span>
              <span className="text-muted">{TYPE_LABEL[r.type]}</span>
              <Badge tone={r.status === "approved" ? "success" : "neutral"}>{r.status === "approved" ? b.st_approved : b.st_denied}</Badge>
              {r.decidedAt && <span className="ml-auto text-caption text-muted">{fmtDayTime(r.decidedAt, now)}</span>}
            </li>
          ))}
        </ul>
      )}

      {denyFor && <DenyDialog row={denyFor} busy={decide.isPending} onClose={() => setDenyFor(null)} onDeny={(note) => decide.mutate({ rows: [denyFor], deny: note })} />}
    </div>
  );
}

function DenyDialog({ row, busy, onClose, onDeny }: { row: LabRequest; busy: boolean; onClose: () => void; onDeny: (note: string) => void }) {
  const [note, setNote] = useState("");
  return (
    <LabDialog title={`${b.deny}: ${row.name}`} onClose={onClose} testId="deny-dialog"
      actions={<>
        <button type="button" className={labButton.secondary} onClick={onClose}>{labsCopy.common.cancel}</button>
        <button type="button" className={labButton.danger} disabled={busy} onClick={() => onDeny(note)} data-testid="deny-confirm">{b.deny}</button>
      </>}>
      <label className="block space-y-1.5"><span className="block text-label font-medium text-ink-soft">{b.deny_note}</span>
        <textarea rows={3} maxLength={300} className={cn(inputClass, "h-auto py-2")} value={note} onChange={(e) => setNote(e.target.value)} data-testid="deny-note" />
      </label>
    </LabDialog>
  );
}
