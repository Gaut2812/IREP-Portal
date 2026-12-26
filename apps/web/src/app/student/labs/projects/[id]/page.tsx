"use client";
import { useParams } from "next/navigation";
import { RoleGuard } from "@/components/RoleGuard";
import Studio from "@/features/labs/projects/Studio";

export default function ProjectPage() {
  const { id } = useParams<{ id: string }>();
  return (
    <RoleGuard allowedRoles={["student"]}>
      <Studio id={id} />
    </RoleGuard>
  );
}
