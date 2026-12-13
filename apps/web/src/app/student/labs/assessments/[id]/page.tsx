"use client";

import { useParams } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { RoleGuard } from "@/components/RoleGuard";
import { labsCopy } from "@/components/labs/copy";
import LabsProviders from "@/features/labs/LabsProviders";
import AssessmentIntro from "@/features/labs/components/assessment/AssessmentIntro";
import { LABS_V15 } from "@/features/labs/lib/env";

/** Lab assessment intro (plan S5, UI reference p7). Only with the v1.5 labs (LABS_V15). */
export default function LabAssessmentPage() {
  const { id } = useParams<{ id: string }>();
  return (
    <RoleGuard allowedRoles={["student"]}>
      <AppShell pageTitle={labsCopy.assessment.chip} header={false}>
        {LABS_V15 ? <LabsProviders><AssessmentIntro assessmentId={id} /></LabsProviders>
          : <p className="text-body text-muted" lang="en">{labsCopy.common.something_wrong}</p>}
      </AppShell>
    </RoleGuard>
  );
}
