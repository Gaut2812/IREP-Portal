"use client";

/** Screen 04 · Trainer batches: my batches and roster. Spec: docs/screens/04-trainer-batches.md */
import React, { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { RoleGuard } from "@/components/RoleGuard";
import { useLanguage } from "@/lib/LanguageContext";
import { ApiError, fetchApi } from "@/lib/api";
import { AlertTriangle, Users } from "lucide-react";

interface BatchRow {
  id: string; short_name: string; name: string; semester: number; academic_year: string; role: string; students: number;
  avg_readiness: number | null; avg_attendance: number | null; program: string | null; cohort_reference: string;
}
interface RosterRow { id: string; name: string; register_no: string; readiness_score: number | null; readiness_band: string; attendance_pct: number | null; open_flags: number; pending_roster_request: boolean; can_open_profile: boolean }

const BAND: Record<string, string> = { "Placement Ready": "bg-success-soft text-success", "Nearly Ready": "bg-warning-soft text-warning", "Needs Support": "bg-danger-soft text-danger" };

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

  const current = roster?.batch === selected ? roster : null;
  const shown = current?.students?.filter((s) => !filter.trim() || s.name.toLowerCase().includes(filter.toLowerCase()) || s.register_no.includes(filter.trim()));

  return (
    <RoleGuard allowedRoles={["trainer"]}>
      <AppShell pageTitle={t("trainer_batches.title")}>
        <div className="space-y-6 max-w-6xl">
          {(error || current?.error) && <p className="text-xs text-red-600" role="alert">{error || current?.error}</p>}
          {batches && batches.length === 0 && (
            <div className="bg-white rounded-card border border-dashed border-line-strong p-6 text-center text-xs text-muted" data-testid="no-batches">{t("trainer_batches.no_batches")}</div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3" data-testid="batch-cards">
            {batches?.map((b) => (
              <button key={b.id} type="button" onClick={() => { setFilter(""); router.push(`?batch=${encodeURIComponent(b.id)}`, { scroll: false }); }} data-testid={`batch-card-${b.short_name}`} aria-pressed={selected === b.id}
                className={`text-left bg-white rounded-card border p-4 ${selected === b.id ? "border-brand ring-1 ring-brand" : "border-line"}`}>
                <div className="text-sm font-semibold text-ink">{b.name}</div>
                {b.cohort_reference && <div className="text-caption text-muted">{b.cohort_reference}</div>}
                <div className="text-caption text-ink-soft truncate" title={b.program ?? undefined}>{b.program || "Program unassigned"}</div>
                <div className="mt-3 flex items-center gap-1.5 text-xs font-medium text-ink"><Users className="w-4 h-4 text-brand" />{b.students} {t("trainer_batches.students")}</div>
                <div className="text-caption text-muted">{t("trainer_batches.sem")} {b.semester} · {b.academic_year}</div>
                <div className="mt-3 grid grid-cols-2 gap-2 border-t border-line-soft pt-2">
                  <div><div className="text-caption text-muted">{t("trainer_batches.readiness")}</div><div className="font-semibold text-ink">{b.avg_readiness ?? "Not Evaluated"}</div></div>
                  <div><div className="text-caption text-muted">{t("trainer_batches.attendance")}</div><div className="font-semibold text-ink">{b.avg_attendance == null ? "—" : `${b.avg_attendance}%`}</div></div>
                </div>
                {b.role === "substitute" && <span className="text-caption text-warning font-semibold">{t("trainer_batches.substitute")}</span>}
              </button>
            ))}
          </div>
          {current?.students && (
            <section className="bg-white rounded-card border border-line p-4 space-y-2">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <h2 className="text-sm font-semibold text-ink flex items-center gap-2"><Users className="w-4 h-4 text-brand" />{t("trainer_batches.roster")}</h2>
                <span className="text-caption text-muted">{batches?.find((b) => b.id === selected)?.name}</span>
                <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder={t("trainer_batches.search")} data-testid="roster-search"
                  className="px-2.5 py-1.5 border border-line rounded-tile text-xs" />
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs" data-testid="roster-table">
                  <thead className="text-muted bg-surface-2">
                    <tr>
                      <th className="text-left font-semibold px-3 py-2">{t("trainer_batches.student")}</th>
                      <th className="text-left font-semibold px-3 py-2">{t("trainer_batches.readiness")}</th>
                      <th className="text-left font-semibold px-3 py-2">{t("trainer_batches.attendance")}</th>
                      <th className="text-left font-semibold px-3 py-2">{t("trainer_batches.flags")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown?.map((s) => (
                      <tr key={s.id} className="border-t border-line-soft" data-testid="roster-row">
                        <td className="px-3 py-2">
                          {s.can_open_profile
                            ? <Link href={`/trainer/students/${s.id}`} className="font-semibold text-brand hover:underline">{s.name}</Link>
                            : <span className="font-semibold text-ink">{s.name}</span>}
                          <div className="text-caption text-muted">{s.register_no}{s.pending_roster_request ? ` · ${t("trainer_batches.request_pending")}` : ""}</div>
                        </td>
                        <td className="px-3 py-2">{s.readiness_score === null ? "Not Evaluated" : <>{s.readiness_score} <span className={`ml-1 px-1.5 py-0.5 rounded-full text-caption font-semibold ${BAND[s.readiness_band] || ""}`}>{s.readiness_band}</span></>}</td>
                        <td className="px-3 py-2">{s.attendance_pct == null ? "No marks" : s.attendance_pct + "%"}</td>
                        <td className="px-3 py-2">{s.open_flags > 0 ? <span className="inline-flex items-center gap-1 text-warning font-semibold"><AlertTriangle className="w-3.5 h-3.5" />{s.open_flags}</span> : "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </div>
      </AppShell>
    </RoleGuard>
  );
}
