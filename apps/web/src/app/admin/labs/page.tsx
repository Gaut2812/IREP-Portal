"use client";
import { AppShell } from "@/components/AppShell";
import { RoleGuard } from "@/components/RoleGuard";
import { useAuth } from "@/lib/AuthContext";
import Management from "@/features/labs/projects/Management";

export default function Page() {
  const { user } = useAuth();
  return (
    <RoleGuard allowedRoles={["admin"]}>
      <AppShell pageTitle="Virtual Lab Management">
        <Management key={user?.id} />
      </AppShell>
    </RoleGuard>
  );
}
