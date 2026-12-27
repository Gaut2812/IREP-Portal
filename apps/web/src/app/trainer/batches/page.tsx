"use client";

/** Screen 04 · Trainer batches: my batches and roster. Spec: docs/screens/04-trainer-batches.md */
import React, { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { RoleGuard } from "@/components/RoleGuard";
import { useLanguage } from "@/lib/LanguageContext";
import { ApiError, fetchApi } from "@/lib/api";
import { motion } from "motion/react";
import { AlertTriangle, CalendarCheck, Gauge, Layers, Search, Users } from "lucide-react";
import { cn } from "@/lib/cn";
import { Avatar, E_OUT, Empty, FIELD, FyCard, Kpi, Page, Pill, SectionHead, cardV, type Tone } from "@/components/trainer/fernly";

interface BatchRow {
  id: string; short_name: string; name: string; semester: number; academic_year: string; role: string; students: number;
  avg_readiness: number | null; avg_attendance: number | null; program: string | null; cohort_reference: string;
}
interface RosterRow { id: string; name: string; register_no: string; readiness_score: number | null; readiness_band: string; attendance_pct: number | null; open_flags: number; pending_roster_request: boolean; can_open_profile: boolean }

const BAND: Record<string, Tone> = { "Placement Ready": "success", "Nearly Ready": "warning", "Needs Support": "danger" };

export default function TrainerBatchesPage() {
  return <Suspense fallback={null}><LearningGroups /></Suspense>;
}

function LearningGroups() {
  const { t } = useLanguage();
  const router = useRouter();
  const requested = useSearchParams().get("batch");
  const [batches, setBatches] = useState<BatchRow[] | null>(null);
  const selected = requested ?? batches?.[0]?.id;
  const [roster, setRoster] = useState<{ batch: string; students?: RosterRow[]; error?: string } | null>(null);
  const [filter, setFilter] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    fetchApi<{ batches: BatchRow[] }>("/trainer/batches")
      .then((r) => setBatches(r.batches))
      .catch((e) => setError(e instanceof ApiError ? e.detail : t("trainer_batches.load_failed")));
  }, [t]);

  useEffect(() => {
    if (!selected) return;
    let active = true;
    fetchApi<{ students: RosterRow[] }>(`/trainer/batches/${encodeURIComponent(selected)}/roster`)
      .then((result) => { if (active) setRoster({ batch: selected, students: result.students }); })
      .catch((e) => { if (active) setRoster({ batch: selected, error: e instanceof ApiError ? e.detail : t("trainer_batches.load_failed") }); });
    return () => { active = false; };
  }, [selected, t]);

  const loaded = roster?.batch === selected ? roster : null;
  const shown = loaded?.students?.filter((s) => !filter.trim() || s.name.toLowerCase().includes(filter.toLowerCase()) || s.register_no.includes(filter.trim()));

  const avg = (k: "avg_readiness" | "avg_attendance") => {
    const v = (batches ?? []).map((b) => b[k]).filter((x): x is number => x !== null);
    return v.length ? Math.round(v.reduce((x, y) => x + y, 0) / v.length) : null;
  };
  const current = batches?.find((b) => b.id === selected);

  return (
    <RoleGuard allowedRoles={["trainer"]}>
      <AppShell pageTitle={t("trainer_batches.title")}>
        <Page>
          {(error || loaded?.error) && <p className="rounded-tile bg-danger-soft px-4 py-2.5 text-label text-danger" role="alert">{error || loaded?.error}</p>}
          {batches && batches.length > 0 && (
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Kpi icon={Layers} label="Learning groups" value={batches.length} note={batches.filter((b) => b.role === "substitute").length ? `${batches.filter((b) => b.role === "substitute").length} as substitute` : "All as lead trainer"} />
              <Kpi icon={Users} label={t("trainer_batches.students")} value={batches.reduce((n, b) => n + b.students, 0)} tone="info" />
              <Kpi icon={Gauge} label={t("trainer_batches.readiness")} value={avg("avg_readiness") ?? "Not Evaluated"} note="Average across groups" tone="violet" />
              <Kpi icon={CalendarCheck} label={t("trainer_batches.attendance")} value={avg("avg_attendance") !== null ? `${avg("avg_attendance")}%` : "—"} note="Average across groups" tone="success" />
            </div>
          )}
          {batches && batches.length === 0 && (
            <FyCard testId="no-batches"><Empty icon={Layers} title={t("trainer_batches.no_batches")} /></FyCard>
          )}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3" data-testid="batch-cards">
            {batches?.map((b) => {
              const on = selected === b.id;
              return (
                <motion.button key={b.id} type="button" variants={cardV} onClick={() => { setFilter(""); router.push(`?batch=${encodeURIComponent(b.id)}`, { scroll: false }); }} data-testid={`batch-card-${b.short_name}`} aria-pressed={on}
                  whileHover={{ y: -3, transition: { duration: 0.35, ease: E_OUT } }}
                  className={cn("tr-focus relative min-w-0 overflow-hidden rounded-[20px] p-4 text-left shadow-card transition-colors",
                    on ? "tr-hero" : "bg-surface text-ink")}>
                  <div className="flex items-start justify-between gap-2">
                    <span className="min-w-0 text-[18px] font-semibold tracking-[-0.02em]">{b.name}</span>
                    {b.role === "substitute" && <Pill tone="warning">{t("trainer_batches.substitute")}</Pill>}
                  </div>
                  {b.cohort_reference && <div className={cn("mt-0.5 text-caption", on ? "opacity-80" : "text-muted")}>{b.cohort_reference}</div>}
                  <div className={cn("mt-0.5 truncate text-caption", on ? "opacity-80" : "text-ink-soft")} title={b.program ?? undefined}>{b.program || "Program unassigned"}</div>
                  <div className={cn("mt-3 text-caption", on ? "opacity-80" : "text-muted")}>{t("trainer_batches.sem")} {b.semester} · {b.academic_year} · {b.students} {t("trainer_batches.students")}</div>
                  <div className="mt-2 grid grid-cols-2 gap-2">
                    <span className={cn("rounded-[12px] px-2.5 py-1.5", on ? "bg-[rgb(255_255_255/0.12)]" : "bg-surface-2")}>
                      <span className={cn("block text-caption", on ? "opacity-80" : "text-muted")}>{t("trainer_batches.readiness")}</span>
                      <span className="text-body font-semibold">{b.avg_readiness ?? "Not Evaluated"}</span>
                    </span>
                    <span className={cn("rounded-[12px] px-2.5 py-1.5", on ? "bg-[rgb(255_255_255/0.12)]" : "bg-surface-2")}>
                      <span className={cn("block text-caption", on ? "opacity-80" : "text-muted")}>{t("trainer_batches.attendance")}</span>
                      <span className="text-body font-semibold">{b.avg_attendance == null ? "—" : `${b.avg_attendance}%`}</span>
                    </span>
                  </div>
                </motion.button>
              );
            })}
          </div>
          {loaded?.students && (
            <FyCard labelledBy="roster-h">
              <SectionHead icon={Users} id="roster-h" title={t("trainer_batches.roster")}
                sub={current ? `${current.name} · ${loaded.students.length} ${t("trainer_batches.students")}` : undefined}
                actions={
                  <label className="relative block w-full sm:w-64">
                    <Search aria-hidden className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-subtle" />
                    <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder={t("trainer_batches.search")} aria-label={t("trainer_batches.search")} data-testid="roster-search"
                      className={cn(FIELD, "pl-10")} />
                  </label>
                } />
              <div className="mt-4 overflow-x-auto">
                <table className="w-full text-label" data-testid="roster-table">
                  <thead className="text-muted">
                    <tr className="border-b border-line">
                      <th className="px-3 pb-2.5 text-left font-medium">{t("trainer_batches.student")}</th>
                      <th className="px-3 pb-2.5 text-left font-medium">{t("trainer_batches.readiness")}</th>
                      <th className="px-3 pb-2.5 text-left font-medium">{t("trainer_batches.attendance")}</th>
                      <th className="px-3 pb-2.5 text-left font-medium">{t("trainer_batches.flags")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown?.map((s) => (
                      <tr key={s.id} className="border-b border-line-soft transition-colors last:border-0 hover:bg-surface-2" data-testid="roster-row">
                        <td className="px-3 py-2.5">
                          <div className="flex items-center gap-3">
                            <Avatar name={s.name} size={34} />
                            <div className="min-w-0">
                              {s.can_open_profile
                                ? <Link href={`/trainer/students/${s.id}`} className="tr-focus rounded-tile font-semibold text-ink hover:text-[var(--tr-text)] hover:underline">{s.name}</Link>
                                : <span className="font-semibold text-ink">{s.name}</span>}
                              <div className="text-caption text-muted">{s.register_no}{s.pending_roster_request ? ` · ${t("trainer_batches.request_pending")}` : ""}</div>
                            </div>
                          </div>
                        </td>
                        <td className="px-3 py-2.5">
                          {s.readiness_score === null ? <span className="text-muted">Not Evaluated</span> : (
                            <div className="flex items-center gap-2">
                              <span className="w-7 font-semibold">{s.readiness_score}</span>
                              <Pill tone={BAND[s.readiness_band] ?? "muted"}>{s.readiness_band}</Pill>
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2.5">
                          {s.attendance_pct == null ? <span className="text-muted">No marks</span> : (
                            <div className="flex items-center gap-2">
                              <span className="h-1.5 w-16 overflow-hidden rounded-full bg-surface-2"><span className="block h-full rounded-full bg-[var(--tr-600)]" style={{ width: `${Math.min(100, s.attendance_pct)}%` }} /></span>
                              {s.attendance_pct}%
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2.5">{s.open_flags > 0 ? <Pill tone="warning"><AlertTriangle className="h-3.5 w-3.5" />{s.open_flags}</Pill> : <span className="text-subtle">—</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {shown && shown.length === 0 && <Empty icon={Search} title="No students match this search." />}
              </div>
            </FyCard>
          )}
        </Page>
      </AppShell>
    </RoleGuard>
  );
}
