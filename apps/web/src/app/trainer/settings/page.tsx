"use client";

/** Trainer profile and settings: read-only account details, time zone, and appearance (theme, accent). Both saved in this browser. */
import React, { useEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import { Globe2, Palette, UserRound } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { RoleGuard } from "@/components/RoleGuard";
import { useAuth } from "@/lib/AuthContext";
import { fetchApi } from "@/lib/api";
import { cn } from "@/lib/cn";
import { AppearanceControls } from "@/components/trainer/AppearanceControls";
import { Avatar, CardTitle, FyCard, viewV } from "@/components/trainer/fernly";
import { TR, fmt } from "@/components/trainer/copy";
import { COLLEGE_TZ, TIME_ZONES, clock, deviceZone, useTrainerTimeZone, zoneLabel } from "@/components/trainer/timezone";

type Tab = "profile" | "appearance";
const TABS: { id: Tab; label: string; Icon: typeof UserRound }[] = [
  { id: "profile", label: TR.tab_profile, Icon: UserRound },
  { id: "appearance", label: TR.tab_appearance, Icon: Palette },
];

function TimeZoneCard() {
  const { tz, setTz } = useTrainerTimeZone();
  const [now, setNow] = useState<number | null>(null);
  const [device, setDevice] = useState(COLLEGE_TZ);
  useEffect(() => {
    setDevice(deviceZone());
    setNow(Date.now());
    const t = window.setInterval(() => setNow(Date.now()), 30000);
    return () => window.clearInterval(t);
  }, []);
  const zones = TIME_ZONES.some((z) => z.id === tz) ? TIME_ZONES : [...TIME_ZONES, { id: tz, label: tz }];
  const options = zones.some((z) => z.id === device) ? zones : [...zones, { id: device, label: device }];
  return (
    <FyCard labelledBy="settings-tz-h" testId="settings-timezone" className="mt-5">
      <div className="flex items-start gap-3">
        <span aria-hidden className="grid h-10 w-10 flex-none place-items-center rounded-full bg-[var(--tr-soft)] text-[var(--tr-text)]"><Globe2 className="h-5 w-5" /></span>
        <div className="min-w-0">
          <CardTitle id="settings-tz-h">{TR.tz_heading}</CardTitle>
          <p className="mt-1 text-sm text-muted">{TR.tz_body}</p>
        </div>
      </div>
      <div className="mt-5 flex flex-wrap items-end gap-3">
        <label className="grid min-w-[260px] flex-1 gap-1.5 sm:flex-none">
          <span className="text-xs text-muted">{TR.tz_label}</span>
          <select value={tz} onChange={(e) => setTz(e.target.value)} data-testid="settings-tz"
            className="tr-focus h-11 rounded-full border border-line bg-surface-2 px-4 text-sm text-ink">
            {options.map((z) => <option key={z.id} value={z.id}>{z.id === COLLEGE_TZ ? `${TR.tz_college} · ${zoneLabel(z.id)}` : zoneLabel(z.id)}</option>)}
          </select>
        </label>
        {device !== tz && (
          <button type="button" onClick={() => setTz(device)} data-testid="settings-tz-device"
            className="tr-focus tr-chip inline-flex h-11 items-center rounded-full px-4 text-sm font-medium">
            {fmt(TR.tz_use_device, { zone: zoneLabel(device) })}
          </button>
        )}
      </div>
      {now !== null && (
        <p className="mt-4 text-sm text-ink-soft" data-testid="settings-tz-now">
          {fmt(TR.tz_now, { here: clock(now, tz), college: clock(now, COLLEGE_TZ) })}
        </p>
      )}
      <p className="mt-2 text-xs text-muted">{TR.tz_saved}</p>
    </FyCard>
  );
}

function Field({ label, value, testId }: { label: string; value: string; testId: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted">{label}</dt>
      <dd data-testid={testId} className="mt-1 truncate rounded-tile border border-line bg-surface-2 px-3 py-2 text-sm text-ink">{value || "—"}</dd>
    </div>
  );
}

export default function TrainerSettingsPage() {
  const { user } = useAuth();
  const [tab, setTab] = useState<Tab>("profile");
  const [college, setCollege] = useState("");
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);

  useEffect(() => {
    fetchApi<{ batches: { college: string | null }[] }>("/trainer/batches")
      .then((r) => setCollege(r.batches.find((b) => b.college)?.college ?? ""))
      .catch(() => setCollege(""));
  }, []);

  const onTabKey = (e: React.KeyboardEvent, i: number) => {
    let next = -1;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") next = (i + 1) % TABS.length;
    else if (e.key === "ArrowLeft" || e.key === "ArrowUp") next = (i - 1 + TABS.length) % TABS.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = TABS.length - 1;
    if (next < 0) return;
    e.preventDefault();
    setTab(TABS[next].id);
    tabRefs.current[next]?.focus();
  };

  return (
    <RoleGuard allowedRoles={["trainer"]}>
      <AppShell pageTitle={TR.settings_title} pageSubtitle={TR.settings_sub}>
        <motion.div variants={viewV} initial="hidden" animate="show" data-testid="trainer-settings"
          className="mx-auto grid max-w-5xl gap-5 lg:grid-cols-[220px_minmax(0,1fr)]">
          <div role="tablist" aria-label={TR.settings_sections} aria-orientation="vertical"
            className="flex gap-2 lg:flex-col">
            {TABS.map(({ id, label, Icon }, i) => {
              const on = tab === id;
              return (
                <button key={id} ref={(el) => { tabRefs.current[i] = el; }} type="button" role="tab"
                  id={`settings-tab-${id}`} aria-controls={`settings-panel-${id}`} aria-selected={on}
                  tabIndex={on ? 0 : -1} data-testid={`settings-tab-${id}`}
                  onClick={() => setTab(id)} onKeyDown={(e) => onTabKey(e, i)}
                  className={cn("tr-focus relative flex items-center gap-2 rounded-full px-4 py-2.5 text-sm transition-colors",
                    on ? "text-[var(--tr-text)]" : "text-muted hover:bg-surface hover:text-ink")}>
                  {on && <motion.span layoutId="tr-settings-tab" aria-hidden className="absolute inset-0 rounded-full bg-surface shadow-card" />}
                  <Icon className="relative h-4 w-4" aria-hidden />
                  <span className="relative font-medium">{label}</span>
                </button>
              );
            })}
          </div>

          {tab === "profile" ? (
            <div id="settings-panel-profile" role="tabpanel" aria-labelledby="settings-tab-profile" className="min-w-0">
              <FyCard label={TR.profile_heading} testId="settings-profile">
                <div className="flex items-center gap-4">
                  <Avatar name={user?.name ?? ""} size={56} />
                  <div className="min-w-0">
                    <CardTitle>{TR.profile_heading}</CardTitle>
                    <p className="mt-1 text-sm text-muted">{TR.profile_body}</p>
                  </div>
                </div>
                <dl className="mt-6 grid gap-4 sm:grid-cols-2">
                  <Field label={TR.field_name} value={user?.name ?? ""} testId="settings-name" />
                  <Field label={TR.field_email} value={user?.email ?? ""} testId="settings-email" />
                  <Field label={TR.field_role} value={user ? "Trainer" : ""} testId="settings-role" />
                  <Field label={TR.field_college} value={college} testId="settings-college" />
                </dl>
                <p className="mt-5 rounded-tile bg-[var(--tr-soft)] px-4 py-3 text-sm text-[var(--tr-text)]">{TR.profile_readonly}</p>
              </FyCard>
              <TimeZoneCard />
            </div>
          ) : (
            <div id="settings-panel-appearance" role="tabpanel" aria-labelledby="settings-tab-appearance" className="min-w-0">
              <FyCard label={TR.tab_appearance} testId="settings-appearance">
                <CardTitle>{TR.tab_appearance}</CardTitle>
                <p className="mt-1 text-sm text-muted">{TR.appearance_body}</p>
                <div className="mt-6"><AppearanceControls /></div>
                <p className="mt-6 text-xs text-muted">{TR.appearance_saved}</p>
              </FyCard>
            </div>
          )}
        </motion.div>
      </AppShell>
    </RoleGuard>
  );
}
