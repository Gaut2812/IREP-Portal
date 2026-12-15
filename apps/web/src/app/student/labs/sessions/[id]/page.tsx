"use client";

import type { ReactNode } from "react";
import { useParams } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { RoleGuard } from "@/components/RoleGuard";
import LabsProviders from "@/features/labs/LabsProviders";
import { useLabSession } from "@/features/labs/api/queries";
import SessionScreen from "@/features/labs/components/workspace/SessionScreen";
import { LABS_V15 } from "@/features/labs/lib/env";
import { labsCopy } from "@/components/labs/copy";

/** Lab session (plan S2 launch, S3 workspace, S4 end states). Only with the v1.5 labs (LABS_V15). */
export default function LabSessionPage() {
  const { id } = useParams<{ id: string }>();
  if (!LABS_V15) {
    return (
      <RoleGuard allowedRoles={["student"]}>
        <AppShell pageTitle={labsCopy.kinds.linux} header={false} workspace>
          <p className="text-body text-muted" lang="en">{labsCopy.common.something_wrong}</p>
        </AppShell>
      </RoleGuard>
    );
  }
  return (
    <RoleGuard allowedRoles={["student"]}>
      <LabsProviders>
        <Shell sessionId={id}>
          <SessionScreen sessionId={id} />
        </Shell>
      </LabsProviders>
    </RoleGuard>
  );
}

/** The running lab gets the workspace frame (icon rail, no top bar, p4); launch progress and end states keep the
 * portal frame (p3, p6). An assessment runs in focus mode (p8): the rail keeps only Virtual Labs. Reads the same
 * cached session query that SessionScreen polls, so it adds no request. */
function Shell({ sessionId, children }: { sessionId: string; children: ReactNode }) {
  const s = useLabSession(sessionId);
  const live = s.data?.state === "running" || s.data?.state === "idle";
  return (
    <AppShell pageTitle={labsCopy.kinds.linux} header={false} workspace={live} focus={live && s.data?.mode === "assessment"}>
      {children}
    </AppShell>
  );
}
