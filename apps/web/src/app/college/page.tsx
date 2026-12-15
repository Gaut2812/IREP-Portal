"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { AppShell } from "@/components/AppShell";
import { RoleGuard } from "@/components/RoleGuard";
import { Badge, Button, Card, CardHeader, Select, StatTile, Table, THead, Th, Tr, Td, type Tone } from "@/components/ui";
import { useLanguage } from "@/lib/LanguageContext";
import { fetchApi } from "@/lib/api";
import Link from "next/link";
import { AlertCircle, RefreshCw } from "lucide-react";
import { PieChart, Pie, Cell, ResponsiveContainer, Tooltip } from "recharts";

interface Overview {
  college: { name: string; title: string };
  filters: { semester: number | null; semesters: number[] };
  kpis: {
    students_enrolled: { value: number; semesters: string; branches: number };
    avg_attendance: { value: number; target: number; above_target: boolean };
    certifications: { value: number; this_semester: number };
    internships: { value: number; sem6_pct: number; sem6_total: number };
  };
  readiness_distribution: { band: string; label: string; count: number; percentage: number; color: string }[];
  readiness_total: number;
  branch_readiness: { branch_id: string; branch: string; students: number; attendance: number; avg_score: number | null; trend: number | null }[];
  cumulative_certifications: { month: string; year: number; count: number; new: number }[];
  upcoming_events: { id: string; title: string; kind: string; date: string }[];
  mou_reports: { id: string; title: string; type: string; period: string; generated_at: string | null; data_as_of: string | null; size_kb: number; download_url: string }[];
}

// chart colours match the status fills in globals.css (recharts needs literal values)
const BAND_HEX: Record<string, string> = { green: "#1F9D6B", amber: "#E6A23C", red: "#E05252", neutral: "#94A3B8" };
const BAND_TONE: Record<string, Tone> = { green: "success", amber: "warning", red: "danger" };

function fill(template: string, vars: Record<string, string | number>) {
  return Object.entries(vars).reduce((acc, [k, v]) => acc.replace(`{${k}}`, String(v)), template);
}

export default function CollegeDashboardPage() {
  const { t, language } = useLanguage();
  const [data, setData] = useState<Overview | null>(null);
  const [semester, setSemester] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // only the latest request may set state: a slower reply for the old language must not overwrite the new one
  const latest = useRef(0);
  const load = useCallback(async () => {
    const req = ++latest.current;
    setLoading(true);
    setError(null);
    try {
      const q = semester ? `&semester=${semester}` : "";
      const res = await fetchApi<Overview>(`/college/overview?lang=${language}${q}`);
      if (req === latest.current) setData(res);
    } catch (err: any) {
      if (req === latest.current) setError(err?.detail || err?.message || "error");
    } finally {
      if (req === latest.current) setLoading(false);
    }
  }, [language, semester]);

  useEffect(() => { load(); }, [load]);
  const semesterLabel = semester ? `${t("college_dashboard.semester_filter")} ${semester}` : t("college_dashboard.all_semesters");
  const filter = (
    <div className="flex items-center gap-2">
      <label className="text-label font-medium text-muted" htmlFor="semester-filter">{t("college_dashboard.semester_filter")}</label>
      <Select id="semester-filter" value={semester} onChange={(e) => setSemester(e.target.value)} data-testid="semester-filter">
        <option value="">{t("college_dashboard.all_semesters")}</option>
        {(data?.filters.semesters || [2, 3, 4, 5, 6, 7]).map((s) => <option key={s} value={s}>{t("college_dashboard.semester_filter")} {s}</option>)}
      </Select>
    </div>
  );

  return (
    <RoleGuard allowedRoles={["college"]}>
      <AppShell pageTitle={t("college_dashboard.title")} pageActions={filter} titleInTopBar>
        <div className="space-y-6 max-w-7xl" data-testid="college-dashboard">
          {loading && (
            <div className="space-y-6 animate-pulse" aria-busy="true" aria-label={t("college_dashboard.loading")}>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">{[1, 2, 3, 4].map((i) => <div key={i} className="h-32 bg-surface rounded-card border border-line" />)}</div>
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6"><div className="lg:col-span-5 h-72 bg-surface rounded-card border border-line" /><div className="lg:col-span-7 h-72 bg-surface rounded-card border border-line" /></div>
            </div>
          )}

          {!loading && error && (
            <Card className="text-center space-y-3 max-w-md mx-auto border-danger-line">
              <AlertCircle className="w-8 h-8 text-danger mx-auto" />
              <h2 className="text-heading font-semibold text-ink">{t("college_dashboard.error_title")}</h2>
              <p className="text-body text-muted">{error}</p>
              <Button onClick={load}><RefreshCw className="w-4 h-4" /> {t("college_dashboard.retry")}</Button>
            </Card>
          )}

          {!loading && !error && data && (
            <>
              {/* Row 1 KPIs (PDF 9) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4" data-testid="college-kpis">
                <StatTile label={t("college_dashboard.students_enrolled")} value={data.kpis.students_enrolled.value}
                  hint={fill(t("college_dashboard.sem_branches"), { s: data.kpis.students_enrolled.semesters, b: data.kpis.students_enrolled.branches })} />
                {data.readiness_distribution.map(b => (
                  <StatTile key={b.band} label={b.label} value={b.count}
                    hint={b.percentage + "% of enrolled students"} tone={BAND_TONE[b.color] ?? "neutral"} />
                ))}
              </div>

              {/* Row 2 donut + branch table */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                <Card className="lg:col-span-5" data-testid="readiness-donut">
                  <CardHeader title={t("college_dashboard.placement_readiness")} subtitle={semesterLabel} />
                  <div className="relative h-52 w-full flex items-center justify-center">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie data={data.readiness_distribution} cx="50%" cy="50%" innerRadius={62} outerRadius={86} paddingAngle={2} stroke="none" dataKey="count" nameKey="label">
                          {data.readiness_distribution.map((entry) => <Cell key={entry.band} fill={BAND_HEX[entry.color]} />)}
                        </Pie>
                        <Tooltip />
                      </PieChart>
                    </ResponsiveContainer>
                    <div className="absolute text-center pointer-events-none">
                      <div className="text-kpi font-semibold text-ink tabular">{data.readiness_total}</div>
                      <div className="text-caption text-muted">{t("college_dashboard.students")}</div>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2 pt-4">
                    {data.readiness_distribution.map((b) => <Badge key={b.band} tone={BAND_TONE[b.color] ?? "neutral"}>{b.label} {b.percentage}%</Badge>)}
                  </div>
                </Card>

                <Card padded={false} className="lg:col-span-7">
                  <CardHeader className="px-5 pt-5" title={t("college_dashboard.branch_readiness")}
                    subtitle={fill(t("college_dashboard.branch_count"), { n: data.branch_readiness.length })} />
                  <Table data-testid="branch-table">
                    <THead>
                      <tr>
                        <Th>{t("college_dashboard.branch")}</Th>
                        <Th align="right">{t("college_dashboard.students_col")}</Th>
                        <Th align="right">{t("college_dashboard.attendance")}</Th>
                        <Th align="right">{t("college_dashboard.avg_score")}</Th>
                        <Th align="right">{t("college_dashboard.trend")}</Th>
                      </tr>
                    </THead>
                    <tbody>
                      {data.branch_readiness.map((b) => (
                        <Tr key={b.branch_id} className="hover:bg-surface-2">
                          <Td className="font-medium">{b.branch}</Td>
                          <Td align="right">{b.students}</Td>
                          <Td align="right">{b.attendance}%</Td>
                          <Td align="right" className="font-medium">{b.avg_score ?? "Not evaluated"}</Td>
                          <Td align="right" className={`font-medium ${b.trend === null ? "text-muted" : b.trend >= 0 ? "text-success" : "text-danger"}`}>{b.trend === null ? "—" : `${b.trend >= 0 ? "▲" : "▼"} ${Math.abs(b.trend)}`}</Td>
                        </Tr>
                      ))}
                    </tbody>
                  </Table>
                </Card>
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <Card>
                  <CardHeader title="Placement readiness" subtitle="View readiness by department, batch and student." />
                  <p className="text-body text-muted">Monitor recorded skills, scores and placement preparation. Training and batch management remain with IREP and its trainers.</p>
                  <Link href="/college/readiness" className="mt-3 inline-flex rounded-tile bg-brand px-4 py-2 text-body font-medium text-white hover:bg-brand-hover">View readiness</Link>
                </Card>
                <Card>
                  <CardHeader title="Recruitment requests" subtitle="Coordinate opportunities with employers and students." />
                  <p className="text-body text-muted">Review incoming recruitment requests, forward suitable opportunities and see student responses.</p>
                  <Link href="/college/recruitment" className="mt-3 inline-flex rounded-tile bg-brand px-4 py-2 text-body font-medium text-white hover:bg-brand-hover">View recruitment requests</Link>
                </Card>
              </div>
            </>
          )}
        </div>
      </AppShell>
    </RoleGuard>
  );
}
