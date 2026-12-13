"use client";

/**
 * T5 Usage (UI reference p14): four tiles, lab hours by day (Linux and Docker & K8s stacked), weekly time by student
 * against the 240-minute limit, then the browser-lab exercise progress from the old board (decision 3).
 */
import { Bar, BarChart, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { StatTile } from "@/components/ui";
import { cn } from "@/lib/cn";
import { fill, labsCopy } from "@/components/labs/copy";
import { ExerciseProgress } from "@/components/labs/LegacyLabBoard";
import { useBatchUsage } from "../../api/queries";
import type { Batch } from "../../api/schemas";
import { fmtWeekdayShort } from "../../lib/format";

const b = labsCopy.board;
const hours = (n: number) => fill(b.h, { n: Math.round(n * 10) / 10 });

export default function UsageTab({ batch }: { batch?: Batch }) {
  const q = useBatchUsage(batch?.batchId);
  if (!q.data) return <div className="h-64 animate-pulse rounded-card border border-line bg-surface" data-testid="usage-loading" />;
  const u = q.data;
  const students = u.byStudent.length || 1;
  const days = u.perDay.map((d) => ({
    day: fmtWeekdayShort(`${d.date}T12:00:00+05:30`), linux: d.linuxHours, docker: d.dockerHours, total: Math.round(d.linuxHours + d.dockerHours),
  }));
  const failedPct = u.launches ? Math.round((u.failedLaunches / u.launches) * 1000) / 10 : 0;
  const rows = [...u.byStudent].sort((x, y) => y.weeklyUsedMin - x.weeklyUsedMin);

  return (
    <div className="space-y-6" data-testid="usage-tab">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatTile label={b.tile_hours} value={hours(u.monthHours)} />
        <StatTile label={b.tile_avg} value={hours(u.monthHours / students)} />
        <StatTile label={fill(b.tile_peak, { day: fmtWeekdayShort(`${u.peak.date}T12:00:00+05:30`) })} value={String(u.peak.count)} />
        <StatTile label={b.tile_failed} value={<>{u.failedLaunches} <span className="text-body font-normal text-muted">{failedPct}%</span></>} />
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <section className="rounded-card border border-line bg-surface p-5 shadow-card">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-heading font-semibold text-ink">{b.hours_by_day}</h3>
            <span className="flex items-center gap-4 text-label text-ink-soft" aria-hidden>
              <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-brand" />{b.linux}</span>
              <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-action" />{b.docker}</span>
            </span>
          </div>
          <div className="h-64" data-testid="usage-chart">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={days} margin={{ top: 20, right: 0, left: 0, bottom: 0 }}>
                <XAxis dataKey="day" tickLine={false} axisLine={{ stroke: "var(--color-line)" }} tick={{ fontSize: 12, fill: "var(--color-muted)" }} />
                <YAxis hide />
                <Tooltip formatter={(v) => hours(Number(v))} cursor={{ fill: "var(--color-line-soft)" }} />
                <Bar dataKey="linux" name={b.linux} stackId="h" fill="var(--color-brand)" />
                <Bar dataKey="docker" name={b.docker} stackId="h" fill="var(--color-action)" radius={[4, 4, 0, 0]}>
                  <LabelList dataKey="total" position="top" style={{ fontSize: 12, fill: "var(--color-ink-soft)" }} />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section className="overflow-x-auto rounded-card border border-line bg-surface shadow-card">
          <h3 className="px-5 pt-4 text-heading font-semibold text-ink">{b.weekly_by_student}</h3>
          <table className="mt-2 w-full text-body">
            <thead>
              <tr className="border-b border-line text-left text-label text-muted">
                <th className="px-5 py-2.5 font-medium">{b.col_student}</th>
                <th className="font-medium">{b.col_used}</th><th className="pr-5 font-medium">{b.col_limit}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.studentId} className="border-b border-line-soft" data-testid={`usage-row-${r.studentId}`}>
                  <td className="px-5 py-2.5 text-ink">{r.name}</td>
                  <td className={cn("whitespace-nowrap", r.weeklyUsedMin >= r.weeklyLimitMin ? "font-semibold text-danger" : r.weeklyUsedMin === 0 ? "text-warning" : "text-ink")}>
                    {fill(b.min, { n: r.weeklyUsedMin })}
                  </td>
                  <td className="whitespace-nowrap pr-5 text-ink-soft">
                    {r.weeklyLimitMin}{r.requestOpen && ` · ${b.request_open}`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="px-5 py-3 text-caption text-muted">{b.at_risk_note}</p>
        </section>
      </div>

      <ExerciseProgress title={b.exercises} />
    </div>
  );
}
