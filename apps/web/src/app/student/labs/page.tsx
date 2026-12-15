"use client";

import { RoleGuard } from "@/components/RoleGuard";
import LegacyVirtualLabs from "@/components/labs/LegacyVirtualLabs";
import LabsProviders from "@/features/labs/LabsProviders";
import VirtualLabsHome from "@/features/labs/components/student/VirtualLabsHome";
import { LABS_V15 } from "@/features/labs/lib/env";

/** Screen 29, Virtual Labs. The v1.5 page (UI reference p2) when LABS_V15 is on; otherwise the existing page. */
export default function VirtualLabsPage() {
  if (!LABS_V15) return <LegacyVirtualLabs />;
  return (
    <RoleGuard allowedRoles={["student"]}>
      <LabsProviders>
        <VirtualLabsHome />
      </LabsProviders>
    </RoleGuard>
  );
}
