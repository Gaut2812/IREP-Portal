"use client";

import { useParams } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { RoleGuard } from "@/components/RoleGuard";
import { labsCopy } from "@/components/labs/copy";
import LabsProviders from "@/features/labs/LabsProviders";
import AssessmentResult from "@/features/labs/components/assessment/AssessmentResult";
import { LABS_V15 } from "@/features/labs/lib/env";

/** Lab assessment result (plan S7, UI reference p9). Only with the v1.5 labs (LABS_V15). */
export default function LabAssessmentResultPage() {
  const { id } = useParams<{ id: string }>();
  return (
    <RoleGuard allowedRoles={["student"]}>
      <AppShell pageTitle={labsCopy.assessment.chip} header={false}>
        {LABS_V15 ? <LabsProviders><AssessmentResult assessmentId={id} /></LabsProviders>
          : <p className="text-body text-muted" lang="en">{labsCopy.common.something_wrong}</p>}
      </AppShell>
    </RoleGuard>
  );
}
