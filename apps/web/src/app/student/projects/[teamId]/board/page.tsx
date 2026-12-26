"use client";

import { RoleGuard } from "@/components/RoleGuard";
import SprintBoard from "@/components/SprintBoard";

export default function SprintBoardPage() {
  return <RoleGuard allowedRoles={["student","trainer"]}><SprintBoard/></RoleGuard>;
}
