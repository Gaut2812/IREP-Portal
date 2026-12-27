"use client";

/** Screen 14 · At-risk students (trainer): flags from the nightly readiness run (L34); notifying a parent reaches 18 and 15 (L31).
 *  Trainers also log real phone calls with their outcome, assign a mentor, and see their own mentees. */
import React, { useCallback, useEffect, useState } from "react";
import { AppShell } from "@/components/AppShell";
import { HowItWorks } from "@/components/ui/HowItWorks";
import { RoleGuard } from "@/components/RoleGuard";
import { useLanguage } from "@/lib/LanguageContext";
import { ApiError, fetchApi } from "@/lib/api";
import { motion } from "motion/react";
import { AlertTriangle, CheckCircle2, History, MousePointerClick, Phone, PhoneCall, Siren, UserCheck } from "lucide-react";
import { cn } from "@/lib/cn";
import { AREA, Avatar, BTN, BTN_GHOST, BTN_SOFT, E_OUT, Empty, FIELD, FyCard, Kpi, Page, Pill, rowV, type Tone } from "@/components/trainer/fernly";

interface Mentor { user_id: string; name: string | null; since?: string | null }
interface Flag {
  id: string; student_id: string; name: string; score: number | null; band: string | null; attendance_pct: number | null; batch: string | null;
  issue: string; severity: string; status: string; suggested_action: string; action_label: string; parent_notified: boolean; flagged_on: string | null;
  ai_calls_7d?: number; parent_notified_at?: string | null; mentor?: Mentor | null;
}
interface Detail {
  id: string; name: string | null; batch: string | null; status: string; issue: string; action_label: string; parent_notified: boolean;
  parent_notified_at: string | null; renotify_after_days: number; mentor: Mentor | null;
  actions: { type: string; note: string | null; by: string | null; at: string | null }[];
}
interface Mentee { flag_id: string; student_id: string; name: string; batch: string | null; issue: string; score: number | null; attendance_pct: number | null; since: string | null }
type Tab = "open" | "resolved" | "mentees";

const OUTCOME: Record<string, string> = { sent: "at_risk.call_sent", held: "at_risk.call_held", already: "at_risk.call_already", restricted: "at_risk.call_restricted", no_parent: "at_risk.call_no_parent" };
const CALL_OUTCOMES = ["reached", "no_answer", "call_back"] as const;
const DAY_MS = 86_400_000;

export default function AtRiskPage() {
  const { t, language } = useLanguage();
  const [tab, setTab] = useState<Tab>("open");
  const [data, setData] = useState<{ flags: Flag[]; summary: { open: number; high: number; parents_alerted: number } } | null>(null);
  const [mentees, setMentees] = useState<Mentee[] | null>(null);
  const [mentors, setMentors] = useState<{ user_id: string; name: string; is_me: boolean }[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [note, setNote] = useState("");
  const [callOutcome, setCallOutcome] = useState<string>("");
  const [mentorPick, setMentorPick] = useState("");
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const fmt = (iso: string | null | undefined) =>
    iso ? new Date(iso.endsWith("Z") || iso.includes("+") ? iso : `${iso}Z`).toLocaleDateString(language === "ta" ? "ta-IN" : "en-IN", { day: "numeric", month: "short" }) : "";

  const load = useCallback(async () => {
    try {
      if (tab === "mentees") setMentees((await fetchApi<{ mentees: Mentee[] }>(`/trainer/mentees?lang=${language}`)).mentees);
      else setData(await fetchApi(`/trainer/at-risk?status=${tab}&lang=${language}`));
    } catch (e) {
      setError(e instanceof ApiError ? e.detail : t("at_risk.load_failed"));
    }
  }, [tab, language, t]);

  const loadDetail = useCallback(async (id: string) => {
    try {
      setDetail(await fetchApi<Detail>(`/trainer/flags/${id}?lang=${language}`));
    } catch {
      setDetail(null);
    }
  }, [language]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    fetchApi<{ mentors: { user_id: string; name: string; is_me: boolean }[] }>("/trainer/mentors").then((r) => setMentors(r.mentors)).catch(() => setMentors([]));
  }, []);
  useEffect(() => {
    if (!selectedId) return setDetail(null);
    loadDetail(selectedId);
  }, [selectedId, loadDetail]);
  useEffect(() => { setMentorPick(detail?.mentor?.user_id || ""); }, [detail?.mentor?.user_id]);

  const run = async (fn: () => Promise<string | void>) => {
    setBusy(true);
    setError("");
    setMsg("");
    try {
      const done = await fn();
      if (done) setMsg(done);
      await load();
    } catch (e) {
      setError(e instanceof ApiError ? e.detail : t("at_risk.save_failed"));
    } finally {
      setBusy(false);
    }
  };

  const act = (type: "parent_call" | "extra_saturday" | "note" | "resolve") => {
    if (!selectedId) return;
    if ((type === "resolve" || type === "note") && !note.trim()) return setError(t("at_risk.err_note"));
    return run(async () => {
      if (type === "resolve") {
        await fetchApi(`/trainer/flags/${selectedId}/resolve`, { method: "POST", body: JSON.stringify({ note }) });
        setNote("");
        setSelectedId(null);
        return t("at_risk.resolved");
      }
      const r = await fetchApi<{ parent_call: string | null }>(`/trainer/flags/${selectedId}/actions`, { method: "POST", body: JSON.stringify({ action_type: type, note: note || null }) });
      setNote("");
      await loadDetail(selectedId);
      return r.parent_call ? t(OUTCOME[r.parent_call]) : t("at_risk.action_saved");
    });
  };

  const logCall = () => {
    if (!selectedId) return;
    if (!callOutcome) return setError(t("at_risk.err_outcome"));
    return run(async () => {
      await fetchApi(`/trainer/flags/${selectedId}/actions`, { method: "POST", body: JSON.stringify({ action_type: "phone_call", outcome: callOutcome, note: note || null }) });
      setNote("");
      setCallOutcome("");
      await loadDetail(selectedId);
      return t("at_risk.call_logged");
    });
  };

  const setMentor = (userId: string | null) => {
    if (!selectedId) return;
    return run(async () => {
      await fetchApi(`/trainer/flags/${selectedId}/mentor`, { method: "POST", body: JSON.stringify({ user_id: userId }) });
      await loadDetail(selectedId);
      return userId ? t("at_risk.mentor_saved") : t("at_risk.mentor_removed");
    });
  };

  const sev: Record<string, Tone> = { high: "danger", medium: "warning", low: "muted" };
  const renotifyAt = detail?.parent_notified_at ? new Date(new Date(`${detail.parent_notified_at.replace(/Z$/, "")}Z`).getTime() + detail.renotify_after_days * DAY_MS) : null;

  const row = (key: string, on: boolean, onClick: () => void, testId: string, name: string, line: React.ReactNode, right: React.ReactNode, i: number, icon: React.ReactNode) => (
    <motion.li key={key} custom={i} variants={rowV}>
      <button type="button" onClick={onClick} aria-pressed={on} data-testid={testId}
        className={cn("tr-focus flex w-full items-center gap-3 rounded-[16px] p-3 text-left transition-colors", on ? "bg-[var(--tr-soft)] shadow-[inset_0_0_0_2px_var(--tr-600)]" : "bg-surface-2 hover:bg-[var(--tr-soft)]")}>
        <span className="relative flex-none"><Avatar name={name} size={40} />{icon}</span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-body font-semibold text-ink">{name}</div>
          <div className="text-caption text-muted">{line}</div>
        </div>
        <div className="flex flex-none items-center gap-2">{right}</div>
      </button>
    </motion.li>
  );

  return (
    <RoleGuard allowedRoles={["trainer"]}>
      <AppShell pageTitle={t("at_risk.title")}>
        <Page>
          <HowItWorks topic="at_risk" steps={5} />
          {data && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3" data-testid="risk-summary">
              <Kpi icon={AlertTriangle} tone="warning" label={t("at_risk.sum_open")} value={data.summary.open} />
              <Kpi icon={Siren} tone="danger" label={t("at_risk.sum_high")} value={data.summary.high} />
              <Kpi icon={Phone} tone="accent" label={t("at_risk.sum_parents_alerted")} value={data.summary.parents_alerted} />
            </div>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <div role="tablist" aria-label={t("at_risk.title")} className="inline-flex gap-1 rounded-full bg-surface p-1 shadow-card">
              {(["open", "resolved", "mentees"] as const).map((s) => {
                const on = tab === s;
                return (
                  <button key={s} type="button" role="tab" aria-selected={on} onClick={() => { setTab(s); setSelectedId(null); }} data-testid={`risk-tab-${s}`}
                    className={cn("tr-focus relative h-9 rounded-full px-4 text-label font-medium transition-colors", on ? "text-[var(--tr-on)]" : "text-muted hover:text-ink")}>
                    {on && <motion.span layoutId="tr-risk-tab" aria-hidden className="tr-primary absolute inset-0 rounded-full" transition={{ type: "spring", bounce: 0, duration: 0.4 }} />}
                    <span className="relative">{t(`at_risk.tab_${s}`)}</span>
                  </button>
                );
              })}
            </div>
            {msg && <p className="rounded-full bg-success-soft px-3 py-1.5 text-label font-semibold text-success" role="status" data-testid="risk-msg">{msg}</p>}
            {error && <p className="rounded-full bg-danger-soft px-3 py-1.5 text-label text-danger" role="alert" data-testid="risk-error">{error}</p>}
          </div>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_420px]">
            <FyCard label={t(`at_risk.tab_${tab}`)}>
              {tab === "mentees" ? (
                <ul className="grid gap-2" data-testid="mentee-list">
                  {mentees?.length === 0 && <li><Empty icon={UserCheck} title={t("at_risk.mentees_none")} /></li>}
                  {mentees?.map((m, i) => row(m.flag_id, selectedId === m.flag_id, () => setSelectedId(m.flag_id), "mentee-row", m.name,
                    <>{m.issue} · {t("at_risk.score")} {m.score ?? "—"} · {t("at_risk.attendance")} {m.attendance_pct ?? "—"}%{m.batch ? ` · ${m.batch}` : ""}</>,
                    m.since ? <span className="text-caption text-muted">{t("at_risk.mentor_since").replace("{d}", fmt(m.since))}</span> : null, i,
                    <UserCheck className="absolute -bottom-1 -right-1 h-4 w-4 rounded-full bg-surface p-0.5 text-[var(--tr-text)]" />))}
                </ul>
              ) : (
                <ul className="grid gap-2" data-testid="risk-list">
                  {data?.flags.length === 0 && <li><Empty icon={CheckCircle2} title={t("at_risk.none")} /></li>}
                  {data?.flags.map((f, i) => row(f.id, selectedId === f.id, () => setSelectedId(f.id), "risk-row", f.name,
                    <>
                      {f.issue} · {t("at_risk.score")} {f.score ?? "—"} · {t("at_risk.attendance")} {f.attendance_pct ?? "—"}%{f.batch ? ` · ${f.batch}` : ""}{` · ${t("at_risk.ai_calls")} ${f.ai_calls_7d ?? 0}`}
                      {f.mentor?.name ? ` · ${t("at_risk.mentor_title")}: ${f.mentor.name}` : ""}
                    </>,
                    <>
                      {f.parent_notified && <Phone className="h-4 w-4 text-[var(--tr-text)]" aria-label={t("at_risk.parent_alerted")} />}
                      <Pill tone={sev[f.severity] ?? "muted"}>{t(`at_risk.sev_${f.severity}`)}</Pill>
                    </>, i,
                    <AlertTriangle className={cn("absolute -bottom-1 -right-1 h-4 w-4 rounded-full bg-surface p-0.5", f.severity === "high" ? "text-danger" : "text-warning")} />))}
                </ul>
              )}
            </FyCard>

            {selectedId && detail ? (
              <motion.section key={detail.id} initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.45, ease: E_OUT }}
                className="h-fit space-y-4 rounded-[20px] bg-surface p-5 shadow-card xl:sticky xl:top-0" data-testid="risk-detail" aria-labelledby="risk-detail-h">
                <div className="flex items-start gap-3">
                  <Avatar name={detail.name ?? ""} size={48} />
                  <div className="min-w-0">
                    <h2 id="risk-detail-h" className="text-[18px] font-semibold tracking-[-0.02em] text-ink">{detail.name}</h2>
                    <p className="text-label text-ink-soft">{detail.issue}{detail.batch ? ` · ${detail.batch}` : ""}</p>
                    <p className="mt-1 text-label text-muted">{t("at_risk.suggested")}: <span className="font-semibold text-ink">{detail.action_label}</span></p>
                  </div>
                </div>
                {detail.parent_notified_at && (
                  <p className="rounded-tile bg-[var(--tr-soft)] px-3 py-2 text-caption font-semibold text-[var(--tr-text)]" data-testid="parent-notified-at">
                    {t("at_risk.notified_on").replace("{d}", fmt(detail.parent_notified_at))}{" "}
                    {renotifyAt && renotifyAt.getTime() > Date.now()
                      ? t("at_risk.renotify_from").replace("{d}", fmt(renotifyAt.toISOString()))
                      : t("at_risk.renotify_now")}
                  </p>
                )}
                {detail.status !== "resolved" && (
                  <>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                      <button type="button" disabled={busy} onClick={() => act("parent_call")} data-testid="act-parent-call" className={BTN}>
                        <Phone className="h-4 w-4" />{t("at_risk.parent_call")}
                      </button>
                      <button type="button" disabled={busy} onClick={() => act("extra_saturday")} className={BTN_GHOST}>{t("at_risk.extra_saturday")}</button>
                      <button type="button" disabled={busy} onClick={() => act("note")} className={BTN_GHOST}>{t("at_risk.add_note")}</button>
                    </div>
                    <textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder={t("at_risk.note_ph")} aria-label={t("at_risk.note_ph")} data-testid="risk-note" className={AREA} />

                    <fieldset className="space-y-2.5 rounded-[16px] bg-surface-2 p-3.5" data-testid="log-call">
                      <legend className="sr-only">{t("at_risk.call_outcome")}</legend>
                      <p aria-hidden className="text-label font-semibold text-ink-soft">{t("at_risk.call_outcome")}</p>
                      <div className="flex flex-wrap gap-1.5">
                        {CALL_OUTCOMES.map((o) => (
                          <button key={o} type="button" aria-pressed={callOutcome === o} onClick={() => setCallOutcome(o)} data-testid={`call-outcome-${o}`}
                            className={cn("tr-focus rounded-full px-3 py-1.5 text-caption font-semibold transition-colors", callOutcome === o ? "tr-primary" : "bg-surface text-ink-soft hover:bg-[var(--tr-soft)]")}>
                            {t(`at_risk.out_${o}`)}
                          </button>
                        ))}
                      </div>
                      <button type="button" disabled={busy} onClick={logCall} data-testid="act-log-call" className={cn(BTN_SOFT, "w-full bg-surface")}>
                        <PhoneCall className="h-4 w-4" />{t("at_risk.log_call")}
                      </button>
                    </fieldset>

                    <div className="space-y-2.5 rounded-[16px] bg-surface-2 p-3.5" data-testid="mentor-box">
                      <div className="text-label font-semibold text-ink-soft">{t("at_risk.mentor_title")}</div>
                      <p className="text-label text-ink" data-testid="mentor-current">
                        {detail.mentor ? `${detail.mentor.name ?? ""}${detail.mentor.since ? ` · ${t("at_risk.mentor_since").replace("{d}", fmt(detail.mentor.since))}` : ""}` : t("at_risk.mentor_none")}
                      </p>
                      <div className="flex flex-wrap gap-2">
                        <select value={mentorPick} onChange={(e) => setMentorPick(e.target.value)} data-testid="mentor-select" aria-label={t("at_risk.mentor_pick")} className={cn(FIELD, "min-w-[160px] flex-1 bg-surface")}>
                          <option value="">{t("at_risk.mentor_pick")}</option>
                          {mentors.map((m) => <option key={m.user_id} value={m.user_id}>{m.name}{m.is_me ? ` ${t("at_risk.mentor_me")}` : ""}</option>)}
                        </select>
                        <button type="button" disabled={busy || !mentorPick || mentorPick === detail.mentor?.user_id} onClick={() => setMentor(mentorPick)} data-testid="act-mentor" className={BTN}>{t("at_risk.mentor_assign")}</button>
                        {detail.mentor && (
                          <button type="button" disabled={busy} onClick={() => setMentor(null)} data-testid="act-mentor-remove" className={cn(BTN_SOFT, "bg-surface")}>{t("at_risk.mentor_remove")}</button>
                        )}
                      </div>
                    </div>

                    <button type="button" disabled={busy} onClick={() => act("resolve")} data-testid="act-resolve"
                      className="tr-focus inline-flex h-11 w-full items-center justify-center gap-2 rounded-full bg-success text-label font-semibold text-white disabled:opacity-50">
                      <CheckCircle2 className="h-4 w-4" />{t("at_risk.resolve")}
                    </button>
                  </>
                )}
                <div>
                  <h3 className="flex items-center gap-1.5 text-label font-semibold text-ink-soft"><History className="h-4 w-4" />{t("at_risk.history")}</h3>
                  <ol className="mt-2 grid gap-1.5 border-l-2 border-line pl-3" data-testid="risk-history">
                    {detail.actions.length === 0 && <li className="text-caption text-subtle">{t("at_risk.no_history")}</li>}
                    {detail.actions.map((a, i) => (
                      <li key={i} className="text-caption text-ink-soft">
                        <span className="font-semibold text-ink">{t(`at_risk.act_${a.type}`)}</span>{a.by ? ` · ${a.by}` : ""}{a.at ? ` · ${fmt(a.at)}` : ""}{a.note ? `: ${a.note}` : ""}
                      </li>
                    ))}
                  </ol>
                </div>
              </motion.section>
            ) : (
              <FyCard className="hidden h-fit xl:block"><Empty icon={MousePointerClick} title="Select a student" body="Pick a flag on the left to call a parent, log a call, assign a mentor or resolve it." /></FyCard>
            )}
          </div>
        </Page>
      </AppShell>
    </RoleGuard>
  );
}
