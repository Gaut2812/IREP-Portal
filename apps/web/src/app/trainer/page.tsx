"use client";

/**
 * Screen 13: Trainer dashboard, in the Fernly design (components/trainer).
 * Data: GET /trainer/dashboard and /trainer/coding-problems; actions: flag actions and resolve.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "motion/react";
import {
  AlertCircle, ArrowRight, ArrowUpRight, CalendarCheck, CheckCircle2, ClipboardCheck, Code2, ExternalLink, FileCheck2,
  GitPullRequest, Mail, Plus, Radio, RefreshCw, Video, X, BarChart3, type LucideIcon,
} from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { RoleGuard } from "@/components/RoleGuard";
import { Badge, EmptyState, Table, THead, Th, Tr, Td, type Tone } from "@/components/ui";
import { LabApprovalsCard } from "@/components/LabApprovalsCard";
import { useLanguage } from "@/lib/LanguageContext";
import { useAuth } from "@/lib/AuthContext";
import { fetchApi } from "@/lib/api";
import { cn } from "@/lib/cn";
import { TR, fmt } from "@/components/trainer/copy";
import { DashboardBackdrop } from "@/components/trainer/DashboardBackdrop";
import { COLLEGE_TZ, shiftClock, useTrainerTimeZone, zoneShort } from "@/components/trainer/timezone";
import {
  Avatar, CardTitle, ChipLink, E_OUT, FyCard, Gauge, MagneticLink, ReadinessCard, RiseText, StatCard, Toast,
  cardV, fadeV, rowV, viewV,
} from "@/components/trainer/fernly";

interface CodingProblemSummary {
  id: string; slug?: string; title: string; difficulty: string; topic: string; week_info: string;
  total_submissions: number; accepted_submissions: number; solved_percentage: number;
}
interface SupportRow {
  flag_id: string; student_id: string; name: string; batch: string; score: number; issue: string; reason_key: string;
  severity: string; action: string; action_label: string; parent_notified: boolean; status: string;
}
interface ScheduleItem { id: string; time: string; batch: string; topic: string; status: string; status_label: string; can_enter: boolean; room: string }
interface DashboardData {
  trainer: { name: string; designation: string };
  kpis: {
    active_batches: { value: number; students: number; colleges: number };
    today_attendance: { value: number | null; delta_vs_last_week: number | null; sessions: number; day: string };
    pending_code_reviews: { value: number; older_than_2_days: number };
    at_risk_students: { value: number; parents_notified: number; open_flags: number };
  };
  batch_readiness: { batch_id: string; batch: string; score: number; color: string }[];
  today_schedule: { date: string; label: string; is_today: boolean; items: ScheduleItem[] };
  students_needing_support: SupportRow[];
  thresholds: { score_below: number; attendance_below: number };
  quick_actions: { key: string; href: string; variant: string }[];
}

/** Action chips: the flag's suggested action, coloured by how strong it is. */
const ACTION_CLS: Record<string, string> = {
  parent_call: "text-danger bg-danger-soft",
  extra_saturday: "text-warning bg-warning-soft",
  mentor: "text-info bg-info-soft",
};
/** Schedule rows: the left edge colour and the status pill. */
const STATUS_KIND: Record<string, string> = { Live: "tr-k-live", Next: "tr-k-next", Later: "tr-k-later", Done: "tr-k-done" };
const STATUS_PILL: Record<string, string> = {
  Live: "text-[var(--tr-text)] bg-[var(--tr-soft)]",
  Next: "text-info bg-info-soft",
  Later: "text-warning bg-warning-soft",
  Done: "text-muted bg-[var(--color-line-soft)]",
};
const DIFFICULTY_TONE: Record<string, Tone> = { Easy: "success", Medium: "warning", Hard: "danger" };
const QUICK_ICON: Record<string, LucideIcon> = {
  mark_attendance: ClipboardCheck, create_test: FileCheck2, review_prs: GitPullRequest,
  send_parent_update: Mail, schedule_mock: Video, monthly_report: BarChart3,
};

function greeting(now = new Date()) {
  const h = now.getHours();
  return h < 12 ? TR.greet_morning : h < 17 ? TR.greet_afternoon : TR.greet_evening;
}

export default function TrainerDashboardPage() {
  const { t, language } = useLanguage();
  const { user } = useAuth();
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [acting, setActing] = useState<string | null>(null);
  const [resolving, setResolving] = useState<SupportRow | null>(null);
  const [resolveNote, setResolveNote] = useState("");
  const [hello, setHello] = useState<string>(TR.greet_morning);

  const [codingProblems, setCodingProblems] = useState<CodingProblemSummary[]>([]);
  const [loadingProblems, setLoadingProblems] = useState(true);
  const [selectedWeek, setSelectedWeek] = useState("All");
  const { tz } = useTrainerTimeZone();

  // class times arrive in college time; show them in the trainer's zone
  const sched = useMemo(() => {
    if (!data) return null;
    const d = data.today_schedule;
    return { ...d, items: d.items.map((i) => ({ ...i, time: shiftClock(d.date, i.time, tz) })) };
  }, [data, tz]);

  useEffect(() => { setHello(greeting()); }, []);   // client clock, after hydration

  // only the latest request may set state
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
    (async () => {
      try {
        const res = await fetchApi<{ problems: CodingProblemSummary[] } | CodingProblemSummary[]>("/trainer/coding-problems");
        setCodingProblems(Array.isArray(res) ? res : res.problems || []);
      } catch {
        setCodingProblems([]);
      } finally {
        setLoadingProblems(false);
      }
    })();
  }, []);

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
      setToast(fmt(t("trainer_dashboard.action_recorded"), { a: row.action_label, n: row.name }) + (res.notified_now ? ` · ${t("trainer_dashboard.parent_alerted")}` : ""));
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

  const filteredProblems = selectedWeek === "All" ? codingProblems : codingProblems.filter((p) => p.week_info?.includes(`Week ${selectedWeek}`));
  const firstName = (data?.trainer.name || user?.name || "").split(" ")[0];
  const quick = (key: string) => data?.quick_actions.find((q) => q.key === key);

  return (
    <RoleGuard allowedRoles={["trainer"]}>
      <AppShell pageTitle={t("trainer_dashboard.title")} titleInTopBar>
        <div data-testid="trainer-dashboard" className="relative isolate lg:flex lg:min-h-full lg:flex-col">
          <DashboardBackdrop />
          {loading && !data && (
            <div className="space-y-4 animate-pulse" aria-busy="true" aria-label={t("trainer_dashboard.loading")}>
              <div className="h-16 w-72 rounded-[20px] bg-surface" />
              <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">{[1, 2, 3, 4].map((i) => <div key={i} className="h-[150px] rounded-[20px] bg-surface" />)}</div>
              <div className="grid gap-4 xl:grid-cols-2"><div className="h-72 rounded-[20px] bg-surface" /><div className="h-72 rounded-[20px] bg-surface" /></div>
            </div>
          )}

          {!loading && error && (
            <div className="mx-auto mt-10 grid max-w-md justify-items-center gap-3 rounded-[20px] bg-surface p-8 text-center shadow-card">
              <AlertCircle className="h-8 w-8 text-danger" />
              <h2 className="text-[20px] font-semibold tracking-[-0.02em]">{t("trainer_dashboard.error_title")}</h2>
              <p className="text-body text-muted">{error}</p>
              <button type="button" onClick={load} className="tr-primary tr-focus inline-flex h-11 items-center gap-2 rounded-full px-5 text-[15px] font-medium">
                <RefreshCw className="h-4 w-4" /> {t("trainer_dashboard.retry")}
              </button>
            </div>
          )}

          {data && !error && (
            <motion.div key="ready" variants={viewV} initial="hidden" animate="show" className="lg:flex lg:flex-1 lg:flex-col">
              {/* greeting and the two most used actions */}
              <div className="mb-5 flex flex-wrap items-end justify-between gap-x-6 gap-y-4 px-1 sm:mb-6 sm:px-0">
                <div>
                  <RiseText text={firstName ? `${hello}, ${firstName}` : hello} />
                  <motion.p variants={fadeV} className="mt-1.5 text-[15px] text-muted">
                    {data.trainer.designation ? `${data.trainer.designation} · ` : ""}{TR.greet_sub}
                  </motion.p>
                </div>
                <motion.div variants={fadeV} className="flex w-full flex-wrap gap-3 sm:w-auto [&>*]:flex-1 sm:[&>*]:flex-none">
                  <MagneticLink href={quick("mark_attendance")?.href ?? "/trainer/attendance"} className="tr-primary">
                    <ClipboardCheck className="h-5 w-5" /> {t("trainer_dashboard.mark_attendance")}
                  </MagneticLink>
                  <MagneticLink href={quick("create_test")?.href ?? "/trainer/assessments"} className="tr-ghost">
                    <Plus className="h-5 w-5" /> {t("trainer_dashboard.create_test")}
                  </MagneticLink>
                </motion.div>
              </div>

              <motion.div variants={fadeV} className="mb-4 empty:hidden [&>*]:rounded-[20px]">
                <LabApprovalsCard />
              </motion.div>

              <div className="tr-grid lg:flex-1">
                {/* Row 1: KPIs */}
                <div data-testid="trainer-kpis" className="contents">
                  <StatCard area="s1" hero title={t("trainer_dashboard.active_batches")} value={data.kpis.active_batches.value}
                    href="/trainer/batches"
                    note={fmt(t(data.kpis.active_batches.colleges === 1 ? "trainer_dashboard.students_colleges" : "trainer_dashboard.students_colleges_plural"),
                      { s: data.kpis.active_batches.students, c: data.kpis.active_batches.colleges })} />
                  <StatCard area="s2" title={t("trainer_dashboard.today_attendance")} value={data.kpis.today_attendance.value} suffix="%"
                    href="/trainer/attendance"
                    trend={data.kpis.today_attendance.delta_vs_last_week === null ? null
                      : { value: Math.abs(data.kpis.today_attendance.delta_vs_last_week), up: data.kpis.today_attendance.delta_vs_last_week >= 0 }}
                    note={<>
                      {data.kpis.today_attendance.value === null ? `${t("trainer_dashboard.no_attendance")} · ` : ""}
                      {fmt(t("trainer_dashboard.sessions_today"), { n: data.kpis.today_attendance.sessions })} · {data.kpis.today_attendance.day}
                      {data.kpis.today_attendance.delta_vs_last_week !== null && <span className="sr-only"> {t("trainer_dashboard.vs_last_week")}</span>}
                    </>} />
                  <StatCard area="s3" title={t("trainer_dashboard.pending_reviews")} value={data.kpis.pending_code_reviews.value}
                    href="/trainer/reviews" linkLabel={t("trainer_dashboard.review_prs")}
                    note={data.kpis.pending_code_reviews.older_than_2_days > 0
                      ? <span className="font-medium text-danger">{fmt(t("trainer_dashboard.older_than"), { n: data.kpis.pending_code_reviews.older_than_2_days })}</span>
                      : <span className="font-medium text-[var(--tr-text)]">{t("trainer_dashboard.queue_clear")}</span>} />
                  <StatCard area="s4" title={t("trainer_dashboard.at_risk")} value={data.kpis.at_risk_students.value}
                    href="/trainer/at-risk" linkLabel={TR.at_risk_open}
                    note={fmt(t("trainer_dashboard.parents_notified"), { n: data.kpis.at_risk_students.parents_notified })} />
                </div>

                {/* Row 2: readiness bars, schedule, side column */}
                <div className="tr-main">
                <ReadinessCard area="an" title={t("trainer_dashboard.batch_readiness")} subtitle={t("trainer_dashboard.average_semester")} batches={data.batch_readiness} />

                <FyCard area="sc" className="flex flex-col" labelledBy="tr-sched-h">
                  <div className="flex items-baseline justify-between gap-3">
                    <CardTitle id="tr-sched-h">{sched!.is_today ? t("trainer_dashboard.today_schedule") : t("trainer_dashboard.next_day_schedule")}</CardTitle>
                    <Link href="/trainer/schedule" className="tr-focus rounded-tile text-label font-semibold text-[var(--tr-text)] hover:underline hover:underline-offset-[3px]">{TR.view_all}</Link>
                  </div>
                  <p className="mt-0.5 text-label text-muted">{sched!.label}{tz !== COLLEGE_TZ ? ` · ${fmt(TR.tz_times_in, { zone: zoneShort(tz) })}` : ""}</p>
                  {sched!.items.length === 0 ? (
                    <p className="mt-4 text-body text-[var(--tr-faint)]">{t("trainer_dashboard.no_schedule")}</p>
                  ) : (
                    <ol className="mt-4 grid gap-2.5" data-testid="today-schedule">
                      {sched!.items.map((item, i) => (
                        <motion.li key={item.id} custom={i} variants={rowV}
                          className={cn("tr-agenda grid grid-cols-[64px_minmax(0,1fr)] gap-3 rounded-[14px] bg-surface-2 p-3", STATUS_KIND[item.status] ?? "tr-k-done")}>
                          <span className="pt-px text-label font-semibold leading-[1.4] text-muted">{item.time}</span>
                          <span className="min-w-0">
                            <span className="block truncate text-[15px] font-semibold leading-[1.3]" title={item.topic}>{item.topic}</span>
                            <span className="mt-1 flex items-center justify-between gap-2">
                              <span className="min-w-0 truncate text-caption text-muted">{item.batch}</span>
                              {item.can_enter ? (
                                <Link href={item.room} className="tr-primary tr-focus inline-flex h-8 flex-none items-center rounded-full px-3.5 text-label font-medium">
                                  {t("trainer_dashboard.enter_room")}
                                </Link>
                              ) : (
                                <span className={cn("flex-none rounded-tile px-2 py-0.5 text-caption font-medium", STATUS_PILL[item.status] ?? STATUS_PILL.Done)}>{item.status_label}</span>
                              )}
                            </span>
                          </span>
                        </motion.li>
                      ))}
                    </ol>
                  )}
                </FyCard>

                {/* Row 3: students needing support (top 5; View all opens the full list) */}
                <FyCard area="su" labelledBy="tr-su-h">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <CardTitle id="tr-su-h">{t("trainer_dashboard.needing_support")}</CardTitle>
                      <p className="mt-0.5 text-label text-danger">{fmt(t("trainer_dashboard.score_below"), { n: data.thresholds.score_below })}</p>
                    </div>
                    <ChipLink href="/trainer/at-risk" icon={ArrowRight}>{TR.view_all}</ChipLink>
                  </div>
                  {data.students_needing_support.length === 0 ? (
                    <p className="mt-4 text-body text-[var(--tr-faint)]">{t("trainer_dashboard.no_support")}</p>
                  ) : (
                    <ul className="mt-4 grid gap-3" data-testid="support-table">
                      {data.students_needing_support.slice(0, 5).map((st, i) => (
                        <motion.li key={st.flag_id} custom={i + 3} variants={rowV} className="flex flex-wrap items-center gap-x-3.5 gap-y-2 sm:flex-nowrap">
                          <Avatar name={st.name} />
                          <span className="grid min-w-0 flex-1">
                            <span className="truncate text-[15px] font-medium">
                              {st.name}
                              {st.parent_notified && <span className="ml-1.5 text-[var(--tr-text)]" title={t("trainer_dashboard.notified")}>✓</span>}
                            </span>
                            <span className="truncate text-caption text-[var(--tr-faint)]">{st.batch} · {st.issue}</span>
                          </span>
                          <span className="flex flex-none items-center gap-2">
                            <span className="rounded-tile px-2 py-0.5 text-caption font-semibold text-danger shadow-[inset_0_0_0_1px_currentColor]" title={t("trainer_dashboard.score")}>{st.score}</span>
                            <button type="button" disabled={acting === st.flag_id} onClick={() => runAction(st)} data-testid="support-action"
                              className={cn("tr-focus rounded-full px-2.5 py-1 text-caption font-medium transition-opacity hover:opacity-80 disabled:opacity-50", ACTION_CLS[st.action] ?? ACTION_CLS.mentor)}>
                              {st.action_label}
                            </button>
                            <button type="button" onClick={() => { setResolving(st); setResolveNote(""); }}
                              aria-label={`${t("trainer_dashboard.resolve")} ${st.name}`}
                              className="tr-focus rounded-tile text-caption text-muted underline underline-offset-2 hover:text-ink">
                              {t("trainer_dashboard.resolve")}
                            </button>
                          </span>
                        </motion.li>
                      ))}
                    </ul>
                  )}
                </FyCard>


                </div>

                <div className="tr-side">
                  <FyCard area="qa" labelledBy="tr-qa-h">
                    <CardTitle id="tr-qa-h">{t("trainer_dashboard.quick_actions")}</CardTitle>
                    <ul className="mt-3 grid gap-1" data-testid="quick-actions">
                      {data.quick_actions.map((qa, i) => {
                        const Icon = QUICK_ICON[qa.key] ?? ArrowRight;
                        return (
                          <motion.li key={qa.key} custom={i} variants={rowV}>
                            <Link href={qa.href}
                              className="tr-focus group flex items-center gap-3 rounded-[14px] p-2 transition-colors hover:bg-surface-2">
                              <span aria-hidden className="grid h-9 w-9 flex-none place-items-center rounded-[10px] bg-[var(--tr-soft)] text-[var(--tr-text)]">
                                <Icon className="h-[18px] w-[18px]" strokeWidth={1.9} />
                              </span>
                              <span className="min-w-0 flex-1 truncate text-[15px] font-medium">{t(`trainer_dashboard.${qa.key}`)}</span>
                              <ArrowUpRight aria-hidden className="h-4 w-4 flex-none text-muted transition-transform duration-300 group-hover:rotate-45 group-hover:text-ink" />
                            </Link>
                          </motion.li>
                        );
                      })}
                    </ul>
                  </FyCard>
                  <LiveCard items={sched!.items} isToday={sched!.is_today} enterLabel={t("trainer_dashboard.enter_room")} />
                  <FyCard area="pg" className="flex flex-col" labelledBy="tr-pg-h">
                    <CardTitle id="tr-pg-h">{TR.avg_title}</CardTitle>
                    <ReadinessGauge batches={data.batch_readiness} />
                  </FyCard>
                </div>


                {/* Row 4: weekly DSA curriculum */}
                <FyCard area="ds" className="!p-0" testId="trainer-dsa-widget" labelledBy="tr-ds-h">
                  <div className="flex flex-wrap items-center justify-between gap-3 px-[18px] pt-[18px] sm:px-5 sm:pt-5">
                    <CardTitle id="tr-ds-h" className="inline-flex items-center gap-2"><Code2 className="h-5 w-5 text-[var(--tr-text)]" />{t("trainer_dashboard.dsa_widget")}</CardTitle>
                    <label className="inline-flex items-center gap-2 text-label text-muted">
                      {t("trainer_dashboard.dsa_week")}
                      <select value={selectedWeek} onChange={(e) => setSelectedWeek(e.target.value)} aria-label={TR.week_filter}
                        className="tr-focus h-10 rounded-full border-0 bg-surface-2 pl-4 pr-9 text-body font-medium text-ink shadow-[inset_0_0_0_1.5px_var(--color-line)]">
                        <option value="All">{t("trainer_dashboard.dsa_all_weeks")}</option>
                        {[1, 2, 3, 4, 5, 6, 7, 8].map((w) => <option key={w} value={String(w)}>{fmt(t("trainer_dashboard.dsa_week_n"), { n: w })}</option>)}
                      </select>
                    </label>
                  </div>
                  <div className="mt-3">
                    <Table>
                      <THead>
                        <tr>
                          <Th>{t("trainer_dashboard.dsa_problem")}</Th><Th>{t("trainer_dashboard.dsa_schedule")}</Th>
                          <Th>{t("trainer_dashboard.dsa_topic")}</Th><Th>{t("trainer_dashboard.dsa_difficulty")}</Th>
                          <Th align="right">{t("trainer_dashboard.dsa_submissions")}</Th><Th align="right">{t("trainer_dashboard.dsa_solved")}</Th>
                          <Th align="right"><span className="sr-only">{t("trainer_dashboard.dsa_open")}</span></Th>
                        </tr>
                      </THead>
                      <tbody>
                        {loadingProblems ? (
                          <Tr><Td colSpan={7} className="text-center text-muted">{TR.loading}…</Td></Tr>
                        ) : filteredProblems.length === 0 ? (
                          <Tr><Td colSpan={7}><EmptyState title={t("trainer_dashboard.dsa_none")} className="py-4" /></Td></Tr>
                        ) : filteredProblems.map((prob) => (
                          <Tr key={prob.id} className="hover:bg-surface-2">
                            <Td className="font-medium">{prob.title}</Td>
                            <Td className="text-muted">{prob.week_info}</Td>
                            <Td><Badge tone="info">{prob.topic}</Badge></Td>
                            <Td><Badge tone={DIFFICULTY_TONE[prob.difficulty] ?? "neutral"}>
                              {DIFFICULTY_TONE[prob.difficulty] ? t(`trainer_dashboard.dsa_${prob.difficulty.toLowerCase()}`) : prob.difficulty}
                            </Badge></Td>
                            <Td align="right">{prob.total_submissions}</Td>
                            <Td align="right" className="font-medium text-[var(--tr-text)]">{prob.solved_percentage}%</Td>
                            <Td align="right">
                              <Link href={`/trainer/assessments?problem=${prob.id}`}
                                className="tr-chip tr-focus inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-label font-medium transition-colors">
                                <span>{t("trainer_dashboard.dsa_open")}</span><ExternalLink className="h-3.5 w-3.5" />
                              </Link>
                            </Td>
                          </Tr>
                        ))}
                      </tbody>
                    </Table>
                  </div>
                </FyCard>
              </div>
            </motion.div>
          )}
        </div>

        <Toast message={toast} />

        <AnimatePresence>
          {resolving && (
            <motion.div className="fixed inset-0 z-[60] grid place-items-center p-4" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
              <button type="button" tabIndex={-1} aria-label={t("trainer_dashboard.cancel")} onClick={() => setResolving(null)}
                className="absolute inset-0 cursor-default bg-[rgb(13_24_17/0.4)] backdrop-blur-[3px]" />
              <motion.div role="dialog" aria-modal="true" aria-labelledby="tr-resolve-h"
                initial={{ opacity: 0, y: 14, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 8, scale: 0.98, transition: { duration: 0.16 } }}
                transition={{ duration: 0.35, ease: E_OUT }}
                className="relative grid w-full max-w-[420px] gap-4 rounded-[22px] bg-surface p-6 text-ink shadow-pop">
                <div className="flex items-center justify-between gap-3">
                  <h2 id="tr-resolve-h" className="text-[20px] font-semibold tracking-[-0.03em]">{t("trainer_dashboard.resolve")} · {resolving.name}</h2>
                  <button type="button" onClick={() => setResolving(null)} aria-label={t("trainer_dashboard.cancel")}
                    className="tr-focus grid h-9 w-9 place-items-center rounded-full text-muted hover:bg-surface-2 hover:text-ink">
                    <X className="h-5 w-5" />
                  </button>
                </div>
                <label className="grid gap-1.5 text-label font-medium text-muted">
                  {t("trainer_dashboard.resolve_note")}
                  <textarea value={resolveNote} onChange={(e) => setResolveNote(e.target.value)} rows={3} data-testid="resolve-note" autoFocus
                    className="w-full resize-none rounded-[12px] border-[1.5px] border-[var(--color-line)] bg-surface-2 px-3.5 py-3 text-[15px] text-ink outline-none transition-[border-color,box-shadow] focus-visible:border-[var(--tr-600)] focus-visible:shadow-[0_0_0_3px_color-mix(in_srgb,var(--tr-600)_20%,transparent)]" />
                </label>
                <div className="mt-1 flex justify-end gap-2.5">
                  <button type="button" onClick={() => setResolving(null)} className="tr-ghost tr-focus h-11 rounded-full px-5 text-[15px] font-medium">{t("trainer_dashboard.cancel")}</button>
                  <button type="button" onClick={submitResolve} disabled={!resolveNote.trim()}
                    className="tr-primary tr-focus h-11 rounded-full px-5 text-[15px] font-medium disabled:opacity-50">{t("trainer_dashboard.resolve_confirm")}</button>
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>
      </AppShell>
    </RoleGuard>
  );
}

/** The template's dark "time tracker" card, used for the class that is live now or comes next. */
function LiveCard({ items, isToday, enterLabel }: { items: ScheduleItem[]; isToday: boolean; enterLabel: string }) {
  const live = items.find((i) => i.can_enter);
  const next = live ? undefined : items.find((i) => i.status === "Next") ?? items.find((i) => i.status === "Later");
  const item = live ?? next;
  return (
    <motion.section variants={cardV} style={{ gridArea: "lv" }} aria-labelledby="tr-live-h"
      className="tr-swirl flex min-h-[200px] flex-col rounded-[20px] p-[18px] shadow-card sm:p-5">
      <div className="flex items-center justify-between gap-3">
        <h2 id="tr-live-h" className="text-[18px] font-medium tracking-[-0.02em]">{live ? TR.live_now : item ? TR.up_next : TR.no_more_today}</h2>
        <span className="grid h-[26px] w-[26px] place-items-center rounded-full bg-[var(--tr-mint)] text-[var(--tr-950)]">
          {live ? <Radio className="h-[14px] w-[14px]" strokeWidth={2} /> : <CalendarCheck className="h-[14px] w-[14px]" strokeWidth={2} />}
        </span>
      </div>
      {item ? (
        <div className="mt-auto pt-4">
          <p className="text-[38px] font-semibold leading-none tracking-[-0.03em] xl:text-[40px]">{item.time}</p>
          <p className="mt-2 truncate text-[15px] font-medium" title={item.topic}>{item.topic}</p>
          <p className="text-caption text-[var(--tr-mint-soft)]">{item.batch}{!isToday && !live ? ` · ${item.status_label}` : ""}</p>
        </div>
      ) : (
        <p className="mt-auto pt-4 text-body text-[var(--tr-mint-soft)]">{TR.no_more_body}</p>
      )}
      <Link href={live ? live.room : item ? "/trainer/live" : "/trainer/schedule"}
        className="mt-4 block rounded-full bg-[var(--tr-mint)] p-2.5 text-center text-label font-semibold text-[var(--tr-950)] transition-colors hover:bg-[var(--tr-400)] focus-visible:outline-none focus-visible:shadow-[0_0_0_3px_var(--tr-deep),0_0_0_5px_var(--tr-mint)]">
        {live ? enterLabel : item ? TR.open_live : TR.open_schedule}
      </Link>
    </motion.section>
  );
}

/** Average readiness across the trainer's batches, with ready / below counts. */
function ReadinessGauge({ batches }: { batches: { score: number }[] }) {
  const avg = batches.length ? batches.reduce((a, b) => a + b.score, 0) / batches.length : 0;
  const ready = batches.filter((b) => b.score >= 75).length;
  return (
    <>
      <Gauge pct={avg} caption={TR.avg_caption} />
      <ul className="mt-5 flex flex-wrap justify-center gap-x-4 gap-y-2 text-label text-muted">
        <li className="inline-flex items-center gap-2"><span aria-hidden className="h-4 w-4 rounded-full bg-[var(--tr-700)]" />{TR.ready_batches}: <b className="font-semibold text-ink">{ready}</b></li>
        <li className="inline-flex items-center gap-2"><span aria-hidden className="tr-sw-hatch h-4 w-4 rounded-full" />{TR.below_batches}: <b className="font-semibold text-ink">{batches.length - ready}</b></li>
      </ul>
    </>
  );
}
