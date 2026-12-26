"use client";
import { AppShell } from "@/components/AppShell";
import { RoleGuard } from "@/components/RoleGuard";
import { useAuth } from "@/lib/AuthContext";
import Assignments from "@/features/labs/projects/Assignments";

export default function Page() {
  const { user } = useAuth();
  return (
    <RoleGuard allowedRoles={["trainer"]}>
      <AppShell pageTitle="Practical lab assignments">
        <Assignments key={user?.id} />
      </AppShell>
    </RoleGuard>
  );
}
