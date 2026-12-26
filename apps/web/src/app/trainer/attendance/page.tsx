"use client";

/** Screen 09 · Attendance (trainer). Spec: docs/screens/09-trainer-attendance.md */
import React, { useCallback, useEffect, useState } from "react";
import { AppShell } from "@/components/AppShell";
import { HowItWorks } from "@/components/ui/HowItWorks";
import { RoleGuard } from "@/components/RoleGuard";
import { useLanguage } from "@/lib/LanguageContext";
import { ApiError, fetchApi } from "@/lib/api";
import { CalendarCheck, KeyRound } from "lucide-react";
import { cn } from "@/lib/cn";
import { Avatar, BTN, BTN_SOFT, Empty, FIELD, FyCard, Page, Pill, SectionHead, type Tone } from "@/components/trainer/fernly";
import { TR, fmt } from "@/components/trainer/copy";
import { clock, dayLabel, instantOf, useTrainerTimeZone, zoneShort } from "@/components/trainer/timezone";

interface Sess { id: string; title: string; batch: string | null; start: string; end: string; session_type: string; checkin_open: boolean; past: boolean; students: number; present: number; absent: number; unmarked: number }
interface Row { student_id: string; name: string; register_no: string; status: string | null; minutes_present: number; source: string | null; override_reason: string | null }
interface Detail { session: Sess & { duration_min: number }; roster: Row[] }

const STATUS: Record<string, Tone> = { Present: "success", Absent: "danger" };

export default function TrainerAttendancePage() {
  const { t } = useLanguage();
  const { tz } = useTrainerTimeZone();
  const when = (iso: string) => { const ms = instantOf(iso); return `${dayLabel(ms, tz)} · ${clock(ms, tz)}`; };
  const [sessions, setSessions] = useState<Sess[] | null>(null);
  const [selected, setSelected] = useState("");
  const [detail, setDetail] = useState<Detail | null>(null);
  const [code, setCode] = useState<{ code: string; expires_in: number } | null>(null);
  const [editing, setEditing] = useState<{ student_id: string; status: string; reason: string } | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    fetchApi<{ sessions: Sess[] }>("/trainer/attendance/sessions")
      .then((r) => { setSessions(r.sessions); if (r.sessions[0]) setSelected((s) => s || r.sessions[0].id); })
      .catch((e) => setError(e instanceof ApiError ? e.detail : t("attendance.load_failed")));
  }, [t]);

  const load = useCallback(async () => {
    if (!selected) return;
    try {
      setDetail(await fetchApi<Detail>(`/trainer/attendance/${selected}`));
      setError("");
    } catch (e) {
      setError(e instanceof ApiError ? e.detail : t("attendance.load_failed"));
    }
  }, [selected, t]);

  useEffect(() => { load(); setCode(null); }, [load]);

  // keep the check-in code current while it is shown (it rotates every minute)
  useEffect(() => {
    if (!code || !selected) return;
    const id = setTimeout(() => {
      fetchApi<{ code: string; expires_in: number }>(`/trainer/attendance/${selected}/checkin-code`).then(setCode).catch(() => setCode(null));
    }, Math.max(2, code.expires_in) * 1000);
    return () => clearTimeout(id);
  }, [code, selected]);

  const showCode = () => fetchApi<{ code: string; expires_in: number }>(`/trainer/attendance/${selected}/checkin-code`).then(setCode)
    .catch((e) => setError(e instanceof ApiError ? e.detail : t("attendance.load_failed")));

  const saveOverride = async () => {
    if (!editing) return;
    if (editing.reason.trim().length < 5) return setError(t("attendance.err_reason"));
    try {
      await fetchApi(`/trainer/attendance/${selected}/override`, { method: "POST", body: JSON.stringify({ ...editing, reason: editing.reason.trim() }) });
      setEditing(null);
      await load();
    } catch (e) {
      setError(e instanceof ApiError ? e.detail : t("attendance.save_failed"));
    }
  };

  const pct = detail && detail.session.students ? Math.round((detail.session.present / detail.session.students) * 100) : null;

  return (
    <RoleGuard allowedRoles={["trainer"]}>
      <AppShell pageTitle={t("attendance.title")}>
        <Page>
          <HowItWorks topic="attendance" steps={5} />
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-[340px_minmax(0,1fr)]">
            <FyCard labelledBy="att-sessions-h" className="self-start" testId="att-sessions">
              <SectionHead icon={CalendarCheck} id="att-sessions-h" title="Sessions" sub={fmt(TR.tz_times_in, { zone: zoneShort(tz) })} />
              {error && <p className="mt-3 rounded-tile bg-danger-soft px-3 py-2 text-label text-danger" role="alert" data-testid="att-error">{error}</p>}
              {sessions?.length === 0 && <Empty icon={CalendarCheck} title={t("attendance.no_sessions")} />}
              <ul className="tr-scroll mt-3 grid max-h-[640px] gap-1.5 overflow-y-auto pr-1">
                {sessions?.map((s) => {
                  const on = selected === s.id;
                  const share = s.students ? s.present / s.students : 0;
                  return (
                    <li key={s.id}>
                      <button type="button" onClick={() => setSelected(s.id)} data-testid="att-session" aria-pressed={on}
                        className={cn("tr-focus w-full rounded-[14px] p-3 text-left transition-colors", on ? "bg-[var(--tr-soft)] shadow-[inset_0_0_0_2px_var(--tr-600)]" : "bg-surface-2 hover:bg-[var(--tr-soft)]")}>
                        <div className="flex items-start justify-between gap-2">
                          <span className="min-w-0 truncate text-label font-semibold text-ink">{s.title}</span>
                          {s.checkin_open && <Pill tone="success">{t("attendance.checkin_open")}</Pill>}
                        </div>
                        <div className="mt-0.5 text-caption text-muted">{when(s.start)} · {s.batch}</div>
                        <div className="mt-2 flex items-center gap-2">
                          <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface"><span className="block h-full rounded-full bg-[var(--tr-600)]" style={{ width: `${Math.round(share * 100)}%` }} /></span>
                          <span className="text-caption font-semibold text-ink-soft">{s.present}/{s.students}</span>
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </FyCard>

            <div className="min-w-0 space-y-4">
              {detail && (
                <>
                  <FyCard labelledBy="att-title">
                    <div className="flex flex-wrap items-center justify-between gap-4">
                      <div className="min-w-0">
                        <h2 id="att-title" className="text-[22px] font-semibold tracking-[-0.03em] text-ink" data-testid="att-title">{detail.session.title}</h2>
                        <p className="mt-0.5 text-label text-muted">{when(detail.session.start)} · {detail.session.duration_min} min</p>
                        <p className="mt-1 text-caption text-muted">{t("attendance.rule_note")}</p>
                      </div>
                      {detail.session.checkin_open && (code ? (
                        <div className="tr-swirl rounded-[18px] px-6 py-4 text-center" data-testid="checkin-code-panel">
                          <div className="text-caption text-[var(--tr-mint-soft)]">{t("attendance.code_label")}</div>
                          <div className="text-[34px] font-semibold tracking-[0.3em]" data-testid="checkin-code">{code.code}</div>
                          <div className="text-caption text-[var(--tr-mint-soft)]">{t("attendance.code_help")}</div>
                        </div>
                      ) : (
                        <button type="button" onClick={showCode} data-testid="checkin-show" className={BTN}><KeyRound className="h-4 w-4" />{t("attendance.show_code")}</button>
                      ))}
                    </div>
                    <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                      {[
                        { label: t("attendance.present"), v: detail.session.present, tone: "text-success" },
                        { label: t("attendance.absent"), v: detail.session.absent, tone: "text-danger" },
                        { label: t("attendance.unmarked"), v: detail.session.unmarked, tone: "text-muted" },
                        { label: "Rate", v: pct === null ? "—" : `${pct}%`, tone: "text-[var(--tr-text)]" },
                      ].map((k) => (
                        <div key={k.label} className="rounded-[14px] bg-surface-2 px-3.5 py-2.5">
                          <div className="text-caption text-muted">{k.label}</div>
                          <div className={cn("text-[22px] font-semibold tracking-[-0.03em]", k.tone)}>{k.v}</div>
                        </div>
                      ))}
                    </div>
                  </FyCard>

                  <FyCard label={t("attendance.student")}>
                    <div className="overflow-x-auto">
                      <table className="w-full text-label" data-testid="att-roster">
                        <thead className="text-muted">
                          <tr className="border-b border-line">
                            <th className="px-3 pb-2.5 text-left font-medium">{t("attendance.student")}</th>
                            <th className="px-3 pb-2.5 text-left font-medium">{t("attendance.status")}</th>
                            <th className="px-3 pb-2.5 text-left font-medium">{t("attendance.minutes")}</th>
                            <th className="px-3 pb-2.5 text-left font-medium">{t("attendance.source")}</th>
                            <th className="px-3 pb-2.5" />
                          </tr>
                        </thead>
                        <tbody>
                          {detail.roster.map((r) => (
                            <React.Fragment key={r.student_id}>
                              <tr className="border-b border-line-soft transition-colors hover:bg-surface-2" data-testid="att-row">
                                <td className="px-3 py-2.5">
                                  <div className="flex items-center gap-3">
                                    <Avatar name={r.name} size={32} />
                                    <div className="min-w-0"><span className="font-semibold">{r.name}</span><div className="text-caption text-muted">{r.register_no}</div></div>
                                  </div>
                                </td>
                                <td className="px-3 py-2.5">{r.status ? <Pill tone={STATUS[r.status] ?? "muted"} testId="att-status">{t(`attendance.status_${r.status}`)}</Pill> : <span className="text-subtle">—</span>}</td>
                                <td className="px-3 py-2.5">{r.minutes_present}</td>
                                <td className="px-3 py-2.5 text-caption text-muted">{r.source ? t(`attendance.source_${r.source}`) : ""}{r.override_reason ? ` · ${r.override_reason}` : ""}</td>
                                <td className="px-3 py-2.5 text-right">
                                  <button type="button" onClick={() => setEditing({ student_id: r.student_id, status: r.status === "Present" ? "Absent" : "Present", reason: "" })}
                                    data-testid="att-override" className="tr-focus rounded-full px-3 py-1 text-caption font-semibold text-[var(--tr-text)] hover:bg-[var(--tr-soft)]">{t("attendance.override")}</button>
                                </td>
                              </tr>
                              {editing?.student_id === r.student_id && (
                                <tr className="bg-surface-2"><td colSpan={5} className="px-3 py-3">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <select value={editing.status} onChange={(e) => setEditing({ ...editing, status: e.target.value })} data-testid="override-status" className={cn(FIELD, "w-36 bg-surface")} aria-label={t("attendance.status")}>
                                      <option value="Present">{t("attendance.status_Present")}</option>
                                      <option value="Absent">{t("attendance.status_Absent")}</option>
                                    </select>
                                    <input value={editing.reason} onChange={(e) => setEditing({ ...editing, reason: e.target.value })} placeholder={t("attendance.reason")} aria-label={t("attendance.reason")} data-testid="override-reason" className={cn(FIELD, "min-w-[200px] flex-1 bg-surface")} />
                                    <button type="button" onClick={saveOverride} data-testid="override-save" className={BTN}>{t("attendance.save")}</button>
                                    <button type="button" onClick={() => setEditing(null)} className={BTN_SOFT}>{t("attendance.cancel")}</button>
                                  </div>
                                </td></tr>
                              )}
                            </React.Fragment>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </FyCard>
                </>
              )}
            </div>
          </div>
        </Page>
      </AppShell>
    </RoleGuard>
  );
}
