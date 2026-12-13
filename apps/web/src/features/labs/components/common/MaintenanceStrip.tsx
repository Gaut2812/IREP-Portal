"use client";

/** "Labs are under maintenance until 2:00 PM. Everything else in the portal works." (UI reference p6). */
import { fill, labsCopy } from "@/components/labs/copy";
import { useLabsStatus } from "../../api/queries";
import { fmtTime } from "../../lib/format";

export function useMaintenance() {
  const { data } = useLabsStatus();
  return data?.maintenance;
}

export default function MaintenanceStrip() {
  const m = useMaintenance();
  if (!m) return null;
  return (
    <p role="status" lang="en" data-testid="labs-maintenance" className="rounded-card bg-danger-faint px-4 py-3 text-body text-danger">
      {fill(labsCopy.states.maintenance, { time: fmtTime(m.until) })}
    </p>
  );
}
