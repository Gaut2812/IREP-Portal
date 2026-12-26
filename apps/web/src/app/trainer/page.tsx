"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { AppShell } from "@/components/AppShell";
import { RoleGuard } from "@/components/RoleGuard";
import { Badge, Button, Card, CardHeader, EmptyState, Field, StatTile, Table, THead, Th, Tr, Td, buttonClass, inputClass, type Tone } from "@/components/ui";
import { useLanguage } from "@/lib/LanguageContext";
import { fetchApi } from "@/lib/api";
import { LabApprovalsCard } from "@/components/LabApprovalsCard";
import {
  AlertCircle, RefreshCw, CheckCircle2, X, ArrowRight
} from "lucide-react";

interface SupportRow {
  flag_id: string; student_id: string; name: string; batch: string; batch_id?: string; score: number; issue: string; reason_key: string;
  severity: string; action: string; action_label: string; parent_notified: boolean; status: string;
}
interface DashboardData {
  trainer: { name: string; designation: string };
  kpis: {
    active_batches: { value: number; students: number; colleges: number };
    today_attendance: { value: number | null; delta_vs_last_week: number | null; sessions: number; day: string };
    pending_code_reviews: { value: number; older_than_2_days: number };
    at_risk_students: { value: number; parents_notified: number; open_flags: number };
  };
  batch_readiness: { batch_id: string; batch: string; score: number | null; color: string }[];
  today_schedule: { date: string; label: string; is_today: boolean; items: { id: string; time: string; batch: string; batch_id?: string; topic: string; status: string; status_label: string; can_enter: boolean; room: string }[] };
  students_needing_support: SupportRow[];
  thresholds: { score_below: number; attendance_below: number };
  quick_actions: { key: string; href: string; variant: string }[];
}

function fill(template: string, vars: Record<string, string | number>) {
  return Object.entries(vars).reduce((acc, [k, v]) => acc.replace(`{${k}}`, String(v)), template);
}

const ACTION_TONE: Record<string, Tone | "info"> = { parent_call: "danger", extra_saturday: "warning", mentor: "info" };
const STATUS_TONE: Record<string, Tone | "info"> = { Done: "success", Next: "info", Live: "success", Later: "neutral" };
function groupUrl(id: string) {
  return `/trainer/batches?batch=${encodeURIComponent(id)}`;
}

export default function TrainerDashboardPage() {
  const { t, language } = useLanguage();
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [acting, setActing] = useState<string | null>(null);
  const [resolving, setResolving] = useState<SupportRow | null>(null);
  const [resolveNote, setResolveNote] = useState("");

  // only the latest request may set state: a slower reply for the old language must not overwrite the new one
  const latest = useRef(0);
  const load = useCallback(async () => {
    const req = ++latest.current;
    setLoading(true);
    setError(null);
    try {
      const res = await fetchApi<DashboardData>(`/trainer/dashboard?lang=${language}`);
      if (req === latest.current) setData(res);
    } catch (err: any) {
      if (req === latest.current) setError(err?.detail || err?.message || "error");
    } finally {
      if (req === latest.current) setLoading(false);
    }
  }, [language]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(id);
  }, [toast]);

  const runAction = async (row: SupportRow) => {
    setActing(row.flag_id);
    try {
      const res = await fetchApi<{ parent_notified: boolean; notified_now: boolean; status: string }>(`/trainer/flags/${row.flag_id}/actions`, {
        method: "POST", body: JSON.stringify({ action_type: row.action }),
      });
      setToast(fill(t("trainer_dashboard.action_recorded"), { a: row.action_label, n: row.name }) + (res.notified_now ? ` · ${t("trainer_dashboard.parent_alerted")}` : ""));
      setData((prev) => prev ? {
        ...prev,
        students_needing_support: prev.students_needing_support.map((r) => r.flag_id === row.flag_id ? { ...r, parent_notified: res.parent_notified, status: res.status } : r),
      } : prev);
    } catch (err: any) {
      setToast(err?.detail || t("trainer_dashboard.error_title"));
    } finally {
      setActing(null);
    }
  };

  const submitResolve = async () => {
    if (!resolving || !resolveNote.trim()) return;
    try {
      await fetchApi(`/trainer/flags/${resolving.flag_id}/resolve`, { method: "POST", body: JSON.stringify({ note: resolveNote }) });
      setToast(t("trainer_dashboard.resolved"));
      setResolving(null);
      setResolveNote("");
      load();
    } catch (err: any) {
      setToast(err?.detail || t("trainer_dashboard.error_title"));
    }
  };

  const quickLabel = (key: string) => t(`trainer_dashboard.${key}`);
  const quickClass = (variant: string) =>
    variant === "blue" ? buttonClass("primary", "md", "w-full")
      : variant === "teal" ? buttonClass("primary", "md", "w-full bg-teal border-teal hover:bg-teal-hover")
        : buttonClass("secondary", "md", "w-full");

  return (
    <RoleGuard allowedRoles={["trainer"]}>
      <AppShell pageTitle={t("trainer_dashboard.title")} titleInTopBar>
        <div className="space-y-6 max-w-7xl pb-10" data-testid="trainer-dashboard">
          {loading && (
            <div className="space-y-6 animate-pulse" aria-busy="true" aria-label={t("trainer_dashboard.loading")}>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">{[1, 2, 3, 4].map((i) => <div key={i} className="h-32 bg-surface rounded-card border border-line" />)}</div>
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6"><div className="h-72 bg-surface rounded-card border border-line" /><div className="h-72 bg-surface rounded-card border border-line" /></div>
            </div>
          )}

          {!loading && error && (
            <Card className="text-center space-y-3 max-w-md mx-auto border-danger-line">
              <AlertCircle className="w-8 h-8 text-danger mx-auto" />
              <h2 className="text-heading font-semibold text-ink">{t("trainer_dashboard.error_title")}</h2>
              <p className="text-body text-muted">{error}</p>
              <Button onClick={load}><RefreshCw className="w-4 h-4" /> {t("trainer_dashboard.retry")}</Button>
            </Card>
          )}

          {!loading && !error && data && (
            <>
              <LabApprovalsCard />

              {/* Row 1 KPI cards (PDF 8) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4" data-testid="trainer-kpis">
                <Link href="/trainer/batches" data-testid="active-batches-link"
                  className="block min-w-0 rounded-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2">
                  <StatTile className="h-full hover:border-brand transition-colors" label={<span className="flex items-center justify-between gap-2">{t("trainer_dashboard.active_batches")}<ArrowRight className="w-4 h-4 text-brand shrink-0" aria-hidden /></span>} value={data.kpis.active_batches.value}
                    hint={fill(t(data.kpis.active_batches.colleges === 1 ? "trainer_dashboard.students_colleges" : "trainer_dashboard.students_colleges_plural"), { s: data.kpis.active_batches.students, c: data.kpis.active_batches.colleges })} />
                </Link>
                <Link href="/trainer/attendance" className="block min-w-0 rounded-card focus-visible:ring-2 focus-visible:ring-brand">
                  <StatTile className="h-full hover:border-brand" label={t("trainer_dashboard.today_attendance")}
                  value={data.kpis.today_attendance.value === null ? undefined : (
                    <span className="flex items-baseline gap-2">
                      {data.kpis.today_attendance.value}%
                      {data.kpis.today_attendance.delta_vs_last_week !== null && (
                        <span className={`text-label font-medium ${data.kpis.today_attendance.delta_vs_last_week >= 0 ? "text-success" : "text-danger"}`}>
                          {data.kpis.today_attendance.delta_vs_last_week >= 0 ? "▲" : "▼"} {Math.abs(data.kpis.today_attendance.delta_vs_last_week)}% {t("trainer_dashboard.vs_last_week")}
                        </span>
                      )}
                    </span>
                  )}
                  hint={<>
                    {data.kpis.today_attendance.value === null && <span className="block text-body text-muted mt-2 mb-1">{t("trainer_dashboard.no_attendance")}</span>}
                    {fill(t("trainer_dashboard.sessions_today"), { n: data.kpis.today_attendance.sessions })} · {data.kpis.today_attendance.day}
                  </>} />
                </Link>
                <StatTile label={t("trainer_dashboard.pending_reviews")}
                  value={<span className="flex items-baseline gap-2">
                    {data.kpis.pending_code_reviews.value}
                    {data.kpis.pending_code_reviews.older_than_2_days > 0 ? (
                      <span className="text-label font-medium text-danger">{fill(t("trainer_dashboard.older_than"), { n: data.kpis.pending_code_reviews.older_than_2_days })}</span>
                    ) : data.kpis.pending_code_reviews.value === 0 ? (
                      <span className="text-label font-medium text-success">{t("trainer_dashboard.queue_clear")}</span>
                    ) : null}
                  </span>}
                  hint={<Link href="/trainer/reviews" className="text-brand font-medium hover:underline underline-offset-2 inline-flex items-center gap-1">{t("trainer_dashboard.review_prs")}<ArrowRight className="w-4 h-4" aria-hidden /></Link>} />
                <Link href="/trainer/at-risk" className="block min-w-0 rounded-card focus-visible:ring-2 focus-visible:ring-brand">
                  <StatTile className="h-full hover:border-brand" label={t("trainer_dashboard.at_risk")} value={data.kpis.at_risk_students.value} tone="danger"
                  hint={fill(t("trainer_dashboard.parents_notified"), { n: data.kpis.at_risk_students.parents_notified })} />
                </Link>
              </div>

              {/* Row 2 chart + schedule */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <Card>
                  <CardHeader title={t("trainer_dashboard.batch_readiness")} subtitle={t("trainer_dashboard.average_semester")} />
                  <ul className="space-y-1" data-testid="batch-readiness-chart">
                    {data.batch_readiness.map((group) => (
                      <li key={group.batch_id}>
                        <Link href={groupUrl(group.batch_id)} className="grid grid-cols-[minmax(0,1fr)_minmax(32px,1fr)_auto] items-center gap-2 rounded-tile px-2 py-1.5 text-xs hover:bg-surface-2">
                          <span className="font-medium text-brand">{group.batch}</span>
                          <span className="h-2 overflow-hidden rounded-full bg-surface-2" aria-hidden="true">
                            {group.score !== null && <span className={`block h-full rounded-full ${group.color === "teal" ? "bg-success-fill" : "bg-brand"}`} style={{ width: `${group.score}%` }} />}
                          </span>
                          <span className="text-ink-soft">{group.score ?? "Not Evaluated"}</span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                  <div className="flex items-center justify-center gap-4 text-caption text-muted pt-3">
                    <span className="flex items-center gap-1.5"><span className="w-2 h-2 rounded-full bg-success-fill" /> {t("trainer_dashboard.legend_ready")}</span>
                    <span className="flex items-center gap-1.5"><span className="w-2 h-2 rounded-full bg-brand" /> {t("trainer_dashboard.legend_below")}</span>
                  </div>
                </Card>

                <Card>
                  <CardHeader title={data.today_schedule.is_today ? t("trainer_dashboard.today_schedule") : t("trainer_dashboard.next_day_schedule")}
                    subtitle={data.today_schedule.label} />
                  {data.today_schedule.items.length === 0 ? (
                    <EmptyState title={t("trainer_dashboard.no_schedule")} />
                  ) : (
                    <ul className="divide-y divide-line-soft -my-2" data-testid="today-schedule">
                      {data.today_schedule.items.map((item) => (
                        <li key={item.id} className="flex items-center justify-between gap-3 py-3">
                          <div className="flex items-center gap-4 min-w-0">
                            <span className="w-16 text-label font-medium text-ink-soft tabular flex-shrink-0">{item.time}</span>
                            <div className="min-w-0">
                              <div className="text-body font-medium text-ink truncate">{item.topic}</div>
                              <div className="text-label text-muted">{item.batch_id ? <Link href={groupUrl(item.batch_id)} className="hover:underline">{item.batch}</Link> : item.batch}</div>
                            </div>
                          </div>
                          {item.can_enter ? (
                            <Link href={item.room} className={buttonClass("primary", "sm", "flex-shrink-0")}>{t("trainer_dashboard.enter_room")}</Link>
                          ) : (
                            <Badge tone={STATUS_TONE[item.status] ?? "neutral"} className="flex-shrink-0">{item.status_label}</Badge>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </Card>
              </div>

              {/* Row 3 support table + quick actions */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <Card padded={false} className="lg:col-span-2">
                  <CardHeader className="px-5 pt-5" title={t("trainer_dashboard.needing_support")}
                    subtitle={<span className="text-danger">{fill(t("trainer_dashboard.score_below"), { n: data.thresholds.score_below })}</span>} />
                  {data.students_needing_support.length === 0 ? (
                    <EmptyState title={t("trainer_dashboard.no_support")} />
                  ) : (
                    <Table data-testid="support-table">
                      <THead>
                        <tr>
                          <Th>{t("trainer_dashboard.student")}</Th><Th>{t("trainer_dashboard.batch")}</Th>
                          <Th align="right">{t("trainer_dashboard.score")}</Th><Th>{t("trainer_dashboard.issue")}</Th>
                          <Th align="right">{t("trainer_dashboard.action")}</Th>
                        </tr>
                      </THead>
                      <tbody>
                        {data.students_needing_support.map((st) => (
                          <Tr key={st.flag_id} className="hover:bg-surface-2">
                            <Td className="font-medium">{st.name}{st.parent_notified && <span className="ml-1.5 text-success" title={t("trainer_dashboard.notified")}>✓</span>}</Td>
                            <Td className="text-muted">{st.batch_id ? <Link href={groupUrl(st.batch_id)} className="text-brand hover:underline">{st.batch}</Link> : st.batch}</Td>
                            <Td align="right"><Badge tone="danger">{st.score}</Badge></Td>
                            <Td className="text-muted">{st.issue}</Td>
                            <Td align="right" className="whitespace-nowrap">
                              <button type="button" disabled={acting === st.flag_id} onClick={() => runAction(st)} data-testid="support-action"
                                className="cursor-pointer disabled:opacity-50 rounded-full focus-visible:ring-2 focus-visible:ring-brand">
                                <Badge tone={ACTION_TONE[st.action] ?? "info"}>{st.action_label}</Badge>
                              </button>
                              <button type="button" onClick={() => { setResolving(st); setResolveNote(""); }} className="ml-2 text-label text-muted hover:text-ink underline underline-offset-2" aria-label={`${t("trainer_dashboard.resolve")} ${st.name}`}>{t("trainer_dashboard.resolve")}</button>
                            </Td>
                          </Tr>
                        ))}
                      </tbody>
                    </Table>
                  )}
                </Card>

                <Card>
                  <CardHeader title={t("trainer_dashboard.quick_actions")} />
                  <div className="grid grid-cols-2 gap-2.5" data-testid="quick-actions">
                    {data.quick_actions.map((qa) => (
                      <Link key={qa.key} href={qa.href} className={quickClass(qa.variant)}>{quickLabel(qa.key)}</Link>
                    ))}
                  </div>
                </Card>
              </div>
            </>
          )}
        </div>

        {toast && (
          <div role="status" className="fixed bottom-6 right-6 z-50 bg-ink text-white text-body font-medium px-4 py-3 rounded-card shadow-pop flex items-center gap-2" data-testid="toast">
            <CheckCircle2 className="w-4 h-4 text-teal" /> {toast}
          </div>
        )}

        {resolving && (
          <div className="fixed inset-0 bg-ink/50 flex items-center justify-center p-4 z-50" role="dialog" aria-modal="true">
            <div className="bg-surface rounded-card max-w-md w-full p-6 space-y-4 shadow-pop border border-line">
              <div className="flex items-center justify-between">
                <h3 className="text-heading font-semibold text-ink">{t("trainer_dashboard.resolve")} · {resolving.name}</h3>
                <button onClick={() => setResolving(null)} className="p-1.5 rounded-tile hover:bg-line-soft" aria-label={t("trainer_dashboard.cancel")}><X className="w-4 h-4 text-muted" /></button>
              </div>
              <Field label={t("trainer_dashboard.resolve_note")}>
                <textarea value={resolveNote} onChange={(e) => setResolveNote(e.target.value)} rows={3} className={`${inputClass} h-auto py-2`} data-testid="resolve-note" />
              </Field>
              <div className="flex gap-2">
                <Button variant="secondary" className="flex-1" onClick={() => setResolving(null)}>{t("trainer_dashboard.cancel")}</Button>
                <Button className="flex-1" onClick={submitResolve} disabled={!resolveNote.trim()}>{t("trainer_dashboard.resolve_confirm")}</Button>
              </div>
            </div>
          </div>
        )}
      </AppShell>
    </RoleGuard>
  );
}
