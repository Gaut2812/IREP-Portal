"use client";

/**
 * T1 Live sessions (UI reference p10): filter chips with counts, "+15 min for all", "Message all", the table, and
 * the side panel with the read-only view, message, +15 min and Stop lab. Practice labs need the student's yes
 * first ("Ask to view", decision 4); assessments open directly. The portal's other labs follow (decision 3).
 */
import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Square, X } from "lucide-react";
import { Badge } from "@/components/ui";
import { fill, labError, labsCopy } from "@/components/labs/copy";
import { OtherLabSessions } from "@/components/labs/LegacyLabBoard";
import { cn } from "@/lib/cn";
import { LabsApiError } from "../../api/client";
import { labsApi } from "../../api/endpoints";
import { labsKeys, useLiveRows, useTrainerAssessments } from "../../api/queries";
import type { Batch, LiveRow, SpectateLink } from "../../api/schemas";
import { labButton } from "../common/buttons";
import LabDialog from "../common/LabDialog";

const b = labsCopy.board;
const SpectateTerminal = dynamic(() => import("./SpectateTerminal"), { ssr: false, loading: () => <div className="h-64 rounded-tile bg-term-bg" /> });
type Filter = "all" | "assessment" | "practice" | "idle";
type Say = (text: string, tone?: "info" | "error") => void;

/** One "Ask to view" per lab session at a time: the panel's effect can run twice (React Strict Mode, a quick reopen),
 * and two requests sent together both reach the API before either is saved, so the student could answer one while
 * the panel waits on the other. Callers share the request in flight. */
const asksInFlight = new Map<string, Promise<{ requestId: string } | null>>();
function askOnce(sessionId: string) {
  let p = asksInFlight.get(sessionId);
  if (!p) {
    p = labsApi.askToView(sessionId).catch(() => null).finally(() => asksInFlight.delete(sessionId));
    asksInFlight.set(sessionId, p);
  }
  return p;
}

const isLost = (r: LiveRow) => r.attemptState === "interrupted" || r.failReason === "host_lost";
const isDone = (r: LiveRow) => r.attemptState === "submitted" || r.attemptState === "graded";

export default function LiveTab({ batch, onResults, say }: { batch?: Batch; onResults: (assessmentId: string, studentId: string) => void; say: Say }) {
  const qc = useQueryClient();
  const rows = useLiveRows(batch?.batchId);
  const assessments = useTrainerAssessments(batch?.batchId);
  const [filter, setFilter] = useState<Filter>("all");
  const [selected, setSelected] = useState<string | null>(null);
  const [confirmAll, setConfirmAll] = useState(false);
  const [messageAll, setMessageAll] = useState<string | null>(null);
  const [retryFor, setRetryFor] = useState<LiveRow | null>(null);
  const list = rows.data ?? [];
  const counts = {
    all: list.length,
    assessment: list.filter((r) => r.mode === "assessment").length,
    practice: list.filter((r) => r.mode === "practice").length,
    idle: list.filter((r) => r.idleMin >= 15).length,
  };
  const shown = list.filter((r) => filter === "all" || (filter === "idle" ? r.idleMin >= 15 : r.mode === filter));
  const current = list.find((r) => r.sessionId === selected) ?? null;
  const refresh = () => qc.invalidateQueries({ queryKey: labsKeys.live(batch?.batchId) });

  const broadcast = useMutation({
    mutationFn: (body: { text?: string; addMinutes?: number }) => labsApi.broadcast(batch!.batchId, body),
    onSuccess: (_d, body) => { say(body.addMinutes ? b.added_all : b.sent); refresh(); },
    onError: (e) => say(e instanceof LabsApiError ? labError(e.code) : labsCopy.common.something_wrong, "error"),
  });
  const resolve = useMutation({
    mutationFn: (v: { attemptId: string; action: "retry" | "grade_last_check" }) => labsApi.resolveAttempt(v.attemptId, { action: v.action }),
    onSuccess: () => { setRetryFor(null); refresh(); },
    onError: () => say(labsCopy.common.something_wrong, "error"),
  });
  const resultsFor = (r: LiveRow) => assessments.data?.find((a) => a.title === r.assessmentTitle)?.assessmentId;

  const chip = (f: Filter, label: string, warn = false) => (
    <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)} data-testid={`live-filter-${f}`}
      className={cn("rounded-full px-3 py-1.5 text-label font-medium", filter === f ? "bg-brand text-white" : warn ? "border border-warning-line bg-warning-soft text-warning" : "border border-line bg-surface text-muted hover:bg-surface-2")}>
      {label}
    </button>
  );

  return (
    <div className="space-y-6">
      <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {chip("all", fill(b.f_all, { n: counts.all }))}
        {chip("assessment", fill(b.f_assessment, { n: counts.assessment }))}
        {chip("practice", fill(b.f_practice, { n: counts.practice }))}
        {chip("idle", fill(b.f_idle, { n: counts.idle }), true)}
        <div className="ml-auto flex gap-2">
          <button type="button" className={labButton.secondary} disabled={!batch || !list.length} onClick={() => setConfirmAll(true)} data-testid="plus15-all">{b.plus15_all}</button>
          <button type="button" className={labButton.primary} disabled={!batch} onClick={() => setMessageAll((m) => (m === null ? "" : null))} data-testid="message-all">{b.message_all}</button>
        </div>
      </div>
      {messageAll !== null && batch && (
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (messageAll.trim()) { broadcast.mutate({ text: messageAll.trim() }); setMessageAll(null); } }}>
          <input autoFocus value={messageAll} onChange={(e) => setMessageAll(e.target.value)} maxLength={500} placeholder={fill(b.message_all_ph, { batch: batch.name })}
            aria-label={fill(b.message_all_ph, { batch: batch.name })} className="flex-1 rounded-tile border border-line bg-surface px-3 py-2 text-body" data-testid="message-all-text" />
          <button type="submit" className={labButton.primary} disabled={!messageAll.trim()}>{b.send}</button>
        </form>
      )}
      </div>
      <div className={cn("grid gap-4", current && "xl:grid-cols-[1fr_380px]")}>
        <section className="min-w-0 space-y-3">
          <div className="overflow-x-auto rounded-card border border-line bg-surface shadow-card">
            <table className="w-full text-body" data-testid="live-table">
              <thead>
                <tr className="border-b border-line text-left text-label text-muted">
                  <th className="px-4 py-2.5 font-medium">{b.col_student}</th><th className="font-medium">{b.col_lab}</th><th className="font-medium">{b.col_doing}</th>
                  <th className="font-medium">{b.col_idle}</th><th className="font-medium">{b.col_left}</th><th className="pr-4 text-right font-medium">{b.col_actions}</th>
                </tr>
              </thead>
              <tbody>
                {rows.data && !shown.length && <tr><td colSpan={6} className="px-4 py-8 text-center text-muted">{b.none_live}</td></tr>}
                {shown.map((r) => {
                  const done = isDone(r);
                  const lost = isLost(r);
                  const sel = r.sessionId === selected;
                  const quiet = done || lost;
                  return (
                    <tr key={r.sessionId} className={cn("border-b border-line-soft", sel && "bg-brand-soft")} data-testid={`live-row-${r.studentId}`}>
                      <td className="px-4 py-2.5">
                        <p className="font-semibold text-ink">{r.name}</p>
                        {sel && <p className="text-caption text-brand">{b.selected}</p>}
                      </td>
                      <td className="whitespace-nowrap text-ink-soft">{r.kind === "linux" ? b.env_linux : b.docker}</td>
                      <td className="whitespace-nowrap">
                        {lost ? <Badge tone="danger">{b.doing_lost}</Badge>
                          : done ? <span className="inline-flex items-center gap-2"><Badge tone="success">{b.doing_submitted}</Badge><span className="text-label text-muted">{r.score ?? "–"} / {r.totalPoints ?? "–"}</span></span>
                          : r.mode === "assessment" ? <span className="inline-flex items-center gap-2"><Badge tone="violet">{b.doing_assessment}</Badge><span className="text-label text-muted">{fill(b.tasks, { done: r.tasksPassed ?? 0, total: r.tasksTotal ?? 0 })}</span></span>
                          : <Badge tone="neutral">{b.doing_practice}</Badge>}
                      </td>
                      <td className={cn("whitespace-nowrap", !quiet && r.idleMin >= 15 && "text-warning")}>{quiet ? "—" : fill(b.min, { n: r.idleMin })}</td>
                      <td className="whitespace-nowrap">{quiet ? "—" : fill(b.min, { n: r.leftMin })}</td>
                      <td className="pr-4 text-right">
                        {lost && r.attemptId ? <button type="button" className={labButton.row} onClick={() => setRetryFor(r)} data-testid="give-retry">{b.give_retry}</button>
                          : done ? <button type="button" className={labButton.row} disabled={!resultsFor(r)} onClick={() => onResults(resultsFor(r)!, r.studentId)}>{b.result}</button>
                          : <button type="button" className={cn(labButton.row, "whitespace-nowrap")} onClick={() => setSelected(r.sessionId)} data-testid="live-view">{r.mode === "practice" ? b.ask_view : b.view}
                            </button>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
        {current && <SidePanel key={current.sessionId} row={current} onClose={() => setSelected(null)} say={say} onChanged={refresh} />}
      </div>

      <OtherLabSessions hideWhenEmpty title={b.other_labs} />

      {confirmAll && batch && (
        <LabDialog title={b.plus15_title} onClose={() => setConfirmAll(false)} testId="plus15-dialog"
          actions={<>
            <button type="button" className={labButton.secondary} onClick={() => setConfirmAll(false)}>{labsCopy.common.cancel}</button>
            <button type="button" className={labButton.action} onClick={() => { setConfirmAll(false); broadcast.mutate({ addMinutes: 15 }); }} data-testid="plus15-confirm">{b.plus15_all}</button>
          </>}>
          <p>{fill(b.plus15_body, { batch: batch.name })}</p>
        </LabDialog>
      )}
      {retryFor && (
        <LabDialog title={fill(b.retry_title, { name: retryFor.name })} onClose={() => setRetryFor(null)} testId="retry-dialog"
          actions={<>
            <button type="button" className={labButton.secondary} disabled={resolve.isPending} onClick={() => resolve.mutate({ attemptId: retryFor.attemptId!, action: "grade_last_check" })}>{b.grade_last}</button>
            <button type="button" className={labButton.action} disabled={resolve.isPending} onClick={() => resolve.mutate({ attemptId: retryFor.attemptId!, action: "retry" })} data-testid="retry-confirm">{b.retry}</button>
          </>}>
          <p>{fill(b.retry_body, { id: retryFor.attemptId ?? "" })}</p>
        </LabDialog>
      )}
    </div>
  );
}

/** The selected student: read-only view, message, +15 min, Stop lab. */
function SidePanel({ row, onClose, say, onChanged }: { row: LiveRow; onClose: () => void; say: Say; onChanged: () => void }) {
  const [link, setLink] = useState<SpectateLink | null>(null);
  const [asking, setAsking] = useState<string | null>(null);   // view request id
  const [askState, setAskState] = useState<"pending" | "declined" | "expired" | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [text, setText] = useState("");
  const [stopping, setStopping] = useState(false);
  const [note, setNote] = useState("");

  // open the view: directly for assessments; practice labs ask the student first (decision 4)
  useEffect(() => {
    let alive = true;
    let opened: SpectateLink | null = null;
    const ask = async () => {
      const req = await askOnce(row.sessionId);
      if (alive && req) { setAsking(req.requestId); setAskState("pending"); }
    };
    (async () => {
      if (row.mode === "practice") { await ask(); return; }
      try {
        opened = await labsApi.spectate(row.sessionId);
        if (alive) setLink(opened); else labsApi.endSpectate(row.sessionId, opened.linkId).catch(() => {});
      } catch (e) {
        if (!alive) return;
        const code = e instanceof LabsApiError ? e.code : undefined;
        if (code === "VIEW_REQUEST_NEEDED") await ask();
        else if (code === "SPECTATE_READONLY_UNAVAILABLE") setUnavailable(true);
        else say(labsCopy.common.something_wrong, "error");
      }
    })();
    return () => {
      alive = false;
      if (opened) labsApi.endSpectate(row.sessionId, opened.linkId).catch(() => {});
    };
  }, [row.sessionId, row.mode, say]);

  // wait for the student's answer
  useEffect(() => {
    if (!asking) return;
    const id = setInterval(async () => {
      const r = await labsApi.viewRequest(row.sessionId, asking).catch(() => null);
      if (!r || r.status === "pending") return;
      clearInterval(id);
      setAsking(null);
      if (r.status === "accepted" && r.link) { setLink(r.link); setAskState(null); }
      else setAskState(r.status === "declined" ? "declined" : "expired");
    }, 2000);
    return () => clearInterval(id);
  }, [asking, row.sessionId]);

  // close the view when the panel goes
  useEffect(() => () => { if (link?.linkId && row.mode === "practice") labsApi.endSpectate(row.sessionId, link.linkId).catch(() => {}); }, [link, row.sessionId, row.mode]);

  const send = useMutation({ mutationFn: () => labsApi.message(row.sessionId, text.trim()), onSuccess: () => { setText(""); say(b.sent); } });
  const extend = useMutation({ mutationFn: () => labsApi.extendByTrainer(row.sessionId, 15), onSuccess: () => onChanged() });
  const stop = useMutation({
    mutationFn: () => labsApi.stopByTrainer(row.sessionId, note.trim() || undefined),
    onSuccess: () => { setStopping(false); onClose(); onChanged(); },
  });
  const first = row.name.split(" ")[0];

  return (
    <aside className="flex flex-col gap-3 rounded-card border border-line bg-surface p-4 shadow-card" lang="en" data-testid="live-panel">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <h2 className="text-heading font-semibold text-ink">{row.name}</h2>
          <p className="text-label text-muted">{row.mode === "assessment" && row.assessmentTitle ? fill(b.panel_left, { title: row.assessmentTitle, min: row.leftMin }) : fill(b.panel_practice, { min: row.leftMin })}</p>
        </div>
        <Badge tone="neutral">{b.view_only}</Badge>
        <button type="button" onClick={onClose} aria-label={b.close_panel} className="rounded-tile p-1 text-muted hover:bg-line-soft"><X className="h-4 w-4" aria-hidden /></button>
      </div>
      <div className="h-72">
        {unavailable
          ? <p role="alert" className="h-full rounded-tile bg-term-bg p-4 text-body text-term-text" data-testid="view-unavailable">{b.view_unavailable}</p>
          : link ? <SpectateTerminal link={link} />
          : <p className="flex h-full items-center justify-center rounded-tile bg-term-bg p-4 text-center text-body text-term-text" data-testid="view-asking">
              {askState === "declined" ? fill(b.declined, { name: first }) : askState === "expired" ? fill(b.expired, { name: first }) : askState === "pending" ? fill(b.asking, { name: first }) : b.connecting_view}
            </p>}
      </div>
      <label className="text-label text-muted" htmlFor="live-message">{fill(b.message_to, { name: first })}</label>
      <textarea id="live-message" value={text} onChange={(e) => setText(e.target.value)} rows={2} maxLength={500}
        className="rounded-tile border border-line bg-surface px-3 py-2 text-body" data-testid="live-message" />
      <div className="flex flex-wrap gap-2">
        <button type="button" className={labButton.secondary} disabled={extend.isPending} onClick={() => extend.mutate()} data-testid="live-plus15">{b.plus15}</button>
        <button type="button" className={labButton.danger} onClick={() => setStopping(true)} data-testid="live-stop"><Square className="h-3.5 w-3.5" aria-hidden />{b.stop_lab}</button>
        <button type="button" className={cn(labButton.primary, "ml-auto")} disabled={!text.trim() || send.isPending} onClick={() => send.mutate()} data-testid="live-send">{b.send}</button>
      </div>
      <p className="text-caption text-muted">{b.panel_foot}</p>
      {stopping && (
        <LabDialog title={fill(b.stop_title, { name: first })} onClose={() => setStopping(false)} testId="live-stop-dialog"
          actions={<>
            <button type="button" className={labButton.secondary} onClick={() => setStopping(false)}>{labsCopy.common.cancel}</button>
            <button type="button" className={labButton.danger} disabled={stop.isPending} onClick={() => stop.mutate()} data-testid="live-stop-confirm">{b.stop_lab}</button>
          </>}>
          <label className="text-label text-muted" htmlFor="stop-note">{b.stop_note}</label>
          <textarea id="stop-note" value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={300} placeholder={b.stop_note_ph}
            className="mt-1 w-full rounded-tile border border-line bg-surface px-3 py-2 text-body" />
        </LabDialog>
      )}
    </aside>
  );
}
