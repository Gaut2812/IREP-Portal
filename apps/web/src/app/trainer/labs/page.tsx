"use client";

import { RoleGuard } from "@/components/RoleGuard";
import LegacyLabBoard from "@/components/labs/LegacyLabBoard";
import LabsProviders from "@/features/labs/LabsProviders";
import LabBoard from "@/features/labs/components/trainer/LabBoard";
import { LABS_V15 } from "@/features/labs/lib/env";

/** Screen 50, Lab board. The v1.5 board (UI reference p10–p14) when LABS_V15 is on; otherwise the existing board. */
export default function TrainerLabBoardPage() {
  if (!LABS_V15) return <LegacyLabBoard />;
  return (
    <RoleGuard allowedRoles={["trainer"]}>
      <LabsProviders>
        <LabBoard />
      </LabsProviders>
    </RoleGuard>
  );
}
