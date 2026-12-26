"use client";
import { AppShell } from "@/components/AppShell";
import { RoleGuard } from "@/components/RoleGuard";
import { useAuth } from "@/lib/AuthContext";
import Problems from "@/features/labs/projects/Problems";

export default function Page() {
  const { user } = useAuth();
  return (
    <RoleGuard allowedRoles={["trainer"]}>
      <AppShell pageTitle="Coding problems">
        <Problems key={user?.id} />
      </AppShell>
    </RoleGuard>
  );
}
