"use client";
import CloudAccess from "./CloudAccess";
import Environments from "./Environments";
import LiveManagement from "./LiveManagement";
import ReadinessWeight from "./ReadinessWeight";

/** Real figures and controls only: everything here comes from the workspace manager or the database. */
export default function Management() {
  return (
    <section className="space-y-5 max-w-7xl mx-auto text-body text-ink">
      <LiveManagement />
      <CloudAccess staff />
      <Environments scope="programs" />
      <ReadinessWeight />
    </section>
  );
}
