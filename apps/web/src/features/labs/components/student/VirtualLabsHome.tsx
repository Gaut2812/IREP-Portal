"use client";

/**
 * Screen S1, Virtual Labs (UI reference p2): usage line in the header, maintenance strip, the trainer's lab
 * assessments, then practice labs. Decision 1: the header shows this month's total and this week's limit;
 * only the week has a limit.
 */
import ProjectHome from "@/features/labs/projects/ProjectHome";
import { AppShell } from "@/components/AppShell";
import { fill, labsCopy } from "@/components/labs/copy";
import { useLanguage } from "@/lib/LanguageContext";
import { useLabUsage } from "../../api/queries";
import { fmtInt } from "../../lib/format";
import MaintenanceStrip from "../common/MaintenanceStrip";
import AssignedSection from "./AssignedSection";
import PracticeSection from "./PracticeSection";

const c = labsCopy.home;

export function UsageLine() {
  const { data } = useLabUsage();
  if (!data) return null;
  const month = data.month.practiceMin + data.month.assessmentMin;
  return (
    <p className="text-body text-muted" lang="en" data-testid="labs-usage">
      <span className="font-semibold text-ink">{c.this_month}</span> {fill(c.month_minutes, { n: fmtInt(month) })}
      <span aria-hidden> · </span>
      <span className="font-semibold text-ink">{c.this_week}</span> {fill(c.week_minutes, { used: data.weekly.usedMin, limit: data.weekly.limitMin })}
    </p>
  );
}

export function VirtualLabsBody() {
  return (
    <div className="mx-auto max-w-7xl space-y-8" lang="en" data-testid="virtual-labs-v15">
      <MaintenanceStrip />
      <AssignedSection />
      <PracticeSection />
    </div>
  );
}

export default function VirtualLabsHome() {
  const { t } = useLanguage();
  return (
    <AppShell pageTitle={t("labs.title")} titleInTopBar={false} pageActions={<UsageLine />}>
      <ProjectHome />
      <VirtualLabsBody />
    </AppShell>
  );
}
