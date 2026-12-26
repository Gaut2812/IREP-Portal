"use client";
import { Suspense } from "react";
import { AppShell } from "@/components/AppShell";
import { RoleGuard } from "@/components/RoleGuard";
import ReviewWorkspace from "@/app/trainer/reviews/Workspace";

export default function ReviewPage() {
  return (
    <RoleGuard allowedRoles={["trainer"]}>
      <AppShell pageTitle="Trainer Code Reviews">
        <Suspense fallback={<p>Loading review…</p>}>
          <ReviewWorkspace />
        </Suspense>
      </AppShell>
    </RoleGuard>
  );
}
