"use client";
import { Suspense } from "react";
import { AppShell } from "@/components/AppShell";
import { RoleGuard } from "@/components/RoleGuard";
import ReviewWorkspace from "@/app/trainer/reviews/Workspace";

export default function ReviewPage() {
  return (
    <RoleGuard allowedRoles={["student"]}>
      <AppShell pageTitle="Code Review">
        <Suspense fallback={<p>Loading review…</p>}>
          <ReviewWorkspace student />
        </Suspense>
      </AppShell>
    </RoleGuard>
  );
}
