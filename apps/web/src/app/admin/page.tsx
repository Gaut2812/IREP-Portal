"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { RoleGuard } from "@/components/RoleGuard";
import { Card } from "@/components/ui";
import { fetchApi } from "@/lib/api";

const metrics = [
  ["colleges", "Colleges", "/admin/colleges"],
  ["students", "Students", "/admin/training/students"],
  ["trainers", "Trainers", "/admin/training/trainers"],
  ["programs", "Training programs", "/admin/training/programs"],
  ["program_batches", "Program batches", "/admin/training/batches"],
  ["pending_applications", "Pending student applications", "/admin/student-applications"],
  ["pending_employers", "Pending employer reviews", "/admin/employers"],
] as const;
type Summary = Record<(typeof metrics)[number][0], number>;

function Overview() {
  const [summary, setSummary] = useState<Summary>();
  const [error, setError] = useState("");
  useEffect(() => {
    let current = true;
    fetchApi<Summary>("/admin/training/overview")
      .then((data) => { if (current) setSummary(data); })
      .catch(() => { if (current) setError("Unable to load the administration dashboard."); });
    return () => { current = false; };
  }, []);
  if (error) return <p role="alert" className="text-danger">{error}</p>;
  if (!summary) return <p role="status">Loading administration totals…</p>;
  return <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
    {metrics.map(([key, label, href]) => (
      <Link key={key} href={href} className="group rounded-card focus-visible:outline-brand">
        <Card className="h-full transition hover:border-brand hover:shadow-pop group-focus-visible:border-brand">
          <h2 className="flex items-center justify-between gap-2 text-body font-semibold">{label}
            <ArrowUpRight size={18} aria-hidden className="text-brand transition-transform motion-safe:group-hover:translate-x-0.5" />
          </h2>
          <p className="mt-2 text-2xl font-semibold text-brand">{summary[key]}</p>
        </Card>
      </Link>
    ))}
  </div>;
}

export default function AdminDashboard() {
  return <RoleGuard allowedRoles={["admin"]}>
    <AppShell pageTitle="Administration dashboard"><Overview /></AppShell>
  </RoleGuard>;
}
