"use client";

/**
 * The trainer's own time zone (set on /trainer/settings, saved in this browser).
 *
 * Timetable times are college-local wall times without an offset ("2026-12-22T16:00:00"); the API
 * requires that form (routers/schedule.py) and every college is in India, so COLLEGE_TZ is
 * Asia/Kolkata. The trainer's zone changes only how those times are shown, and converts what the
 * trainer types back to college time before it is sent. The default is college time, so nothing
 * changes until a trainer picks another zone.
 */
import { useCallback, useSyncExternalStore } from "react";

export const COLLEGE_TZ = "Asia/Kolkata";
const TZ_KEY = "irep_trainer_tz";
const EVENT = "irep-trainer-tz";

/** Zones trainers are likely to teach from; the device zone is added when it is not listed. */
export const TIME_ZONES: { id: string; label: string }[] = [
  { id: "Asia/Kolkata", label: "India (IST)" },
  { id: "Asia/Dubai", label: "Dubai (GST)" },
  { id: "Asia/Riyadh", label: "Riyadh" },
  { id: "Asia/Qatar", label: "Doha" },
  { id: "Asia/Singapore", label: "Singapore" },
  { id: "Asia/Kuala_Lumpur", label: "Kuala Lumpur" },
  { id: "Asia/Colombo", label: "Colombo" },
  { id: "Asia/Tokyo", label: "Tokyo" },
  { id: "Australia/Sydney", label: "Sydney" },
  { id: "Europe/London", label: "London" },
  { id: "Europe/Berlin", label: "Berlin, Paris" },
  { id: "America/New_York", label: "New York" },
  { id: "America/Chicago", label: "Chicago" },
  { id: "America/Los_Angeles", label: "Los Angeles" },
];

export function validZone(tz: string | null | undefined): tz is string {
  if (!tz) return false;
  try { new Intl.DateTimeFormat("en", { timeZone: tz }); return true; } catch { return false; }
}

/** The engine's own name for a zone: Chrome calls Asia/Kolkata "Asia/Calcutta". */
function canonical(tz: string): string {
  try { return new Intl.DateTimeFormat("en", { timeZone: tz }).resolvedOptions().timeZone; } catch { return tz; }
}

/** The device's zone, spelt as in TIME_ZONES when it is one of them. */
export function deviceZone(): string {
  let tz = COLLEGE_TZ;
  try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || COLLEGE_TZ; } catch { /* keep college time */ }
  const c = canonical(tz);
  return TIME_ZONES.find((z) => canonical(z.id) === c)?.id ?? tz;
}

function readZone(): string {
  try {
    const v = localStorage.getItem(TZ_KEY);
    return validZone(v) ? v : COLLEGE_TZ;
  } catch {
    return COLLEGE_TZ;
  }
}

function subscribe(onChange: () => void) {
  const onStorage = (e: StorageEvent) => { if (e.key === TZ_KEY) onChange(); };
  window.addEventListener(EVENT, onChange);
  window.addEventListener("storage", onStorage);
  return () => { window.removeEventListener(EVENT, onChange); window.removeEventListener("storage", onStorage); };
}

/** The trainer's zone and a setter that saves it. */
export function useTrainerTimeZone() {
  const tz = useSyncExternalStore(subscribe, readZone, () => COLLEGE_TZ);
  const setTz = useCallback((next: string) => {
    if (!validZone(next)) return;
    try {
      if (next === COLLEGE_TZ) localStorage.removeItem(TZ_KEY);
      else localStorage.setItem(TZ_KEY, next);
    } catch { /* private mode: this page only */ }
    window.dispatchEvent(new Event(EVENT));
  }, []);
  return { tz, setTz, isCollege: tz === COLLEGE_TZ };
}

/* ----------------------------------------------------------------- conversion */

const partsFmt = new Map<string, Intl.DateTimeFormat>();
function parts(ms: number, tz: string) {
  let f = partsFmt.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
    partsFmt.set(tz, f);
  }
  const p: Record<string, number> = {};
  for (const x of f.formatToParts(new Date(ms))) if (x.type !== "literal") p[x.type] = Number(x.value);
  return { y: p.year, m: p.month, d: p.day, h: p.hour % 24, min: p.minute, s: p.second };
}

/** Minutes the zone is ahead of UTC at that instant. */
function offsetMs(tz: string, ms: number) {
  const p = parts(ms, tz);
  return Date.UTC(p.y, p.m - 1, p.d, p.h, p.min, p.s) - Math.floor(ms / 1000) * 1000;
}

/** Instant of a wall time ("YYYY-MM-DD", "HH:MM") in a zone. */
export function wallToInstant(date: string, time: string, tz: string): number {
  const [y, m, d] = date.split("-").map(Number);
  const [h, min] = time.split(":").map(Number);
  const guess = Date.UTC(y, m - 1, d, h, min);
  const first = offsetMs(tz, guess);
  const second = offsetMs(tz, guess - first);
  return guess - second;
}

/** Instant of a college timetable time ("2026-12-22T16:00:00"). */
export function collegeInstant(naive: string): number {
  return wallToInstant(naive.slice(0, 10), naive.slice(11, 16), COLLEGE_TZ);
}

const pad = (n: number) => String(n).padStart(2, "0");

/** Date ("YYYY-MM-DD") and time ("HH:MM") of an instant in a zone. */
export function zoned(ms: number, tz: string): { date: string; time: string } {
  const p = parts(ms, tz);
  return { date: `${p.y}-${pad(p.m)}-${pad(p.d)}`, time: `${pad(p.h)}:${pad(p.min)}` };
}

/** The college timetable form of an instant, for the API. */
export function toCollegeNaive(ms: number): string {
  const z = zoned(ms, COLLEGE_TZ);
  return `${z.date}T${z.time}:00`;
}

/** A college timetable time moved into the trainer's zone. */
export function fromCollege(naive: string, tz: string) {
  return zoned(collegeInstant(naive), tz);
}

const clockFmt = new Map<string, Intl.DateTimeFormat>();
/** "4:00 PM" for an instant in a zone. */
export function clock(ms: number, tz: string): string {
  let f = clockFmt.get(tz);
  if (!f) { f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" }); clockFmt.set(tz, f); }
  return f.format(new Date(ms));
}

const shortFmt = new Map<string, Intl.DateTimeFormat>();
/** "9:00a" for calendar chips, where space is tight. */
export function clockShort(ms: number, tz: string): string {
  let f = shortFmt.get(tz);
  if (!f) { f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" }); shortFmt.set(tz, f); }
  return f.format(new Date(ms)).replace(/\s?AM$/, "a").replace(/\s?PM$/, "p");
}

/** Short zone name: "GMT+5:30", "GMT+4", "GMT". IST is spelt out for the college zone. */
export function zoneShort(tz: string, ms = Date.now()): string {
  if (tz === COLLEGE_TZ) return "IST";
  try {
    const p = new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "short" }).formatToParts(new Date(ms));
    return p.find((x) => x.type === "timeZoneName")?.value ?? tz;
  } catch {
    return tz;
  }
}

/** Label for a zone in lists. */
export function zoneLabel(tz: string): string {
  const known = TIME_ZONES.find((z) => z.id === tz);
  return `${known ? known.label : tz.replaceAll("_", " ")} · ${zoneShort(tz)}`;
}

/**
 * A college "9:00 AM" on a college date ("2026-12-22"), as shown in the trainer's zone:
 * "12:30 PM", plus "+1 day" / "-1 day" when the zone moves it to another date.
 * The dashboard API sends its times in that form.
 */
export function shiftClock(date: string, ampm: string, tz: string): string {
  if (tz === COLLEGE_TZ) return ampm;
  const m = /^(\d{1,2}):(\d{2})\s*([AP]M)$/i.exec(ampm.trim());
  if (!m) return ampm;
  const h = (Number(m[1]) % 12) + (m[3].toUpperCase() === "PM" ? 12 : 0);
  const ms = wallToInstant(date, `${pad(h)}:${m[2]}`, COLLEGE_TZ);
  const local = zoned(ms, tz);
  const diff = Math.round((Date.parse(`${local.date}T00:00:00Z`) - Date.parse(`${date}T00:00:00Z`)) / 86400000);
  return `${clock(ms, tz)}${diff ? ` (${diff > 0 ? "+" : ""}${diff} day)` : ""}`;
}

/** Instant of an API time: with an offset it is exact; without one it is a college timetable time. */
export function instantOf(iso: string): number {
  return /[zZ]$|[+-]\d\d:?\d\d$/.test(iso) ? Date.parse(iso) : collegeInstant(iso);
}

const dayFmt = new Map<string, Intl.DateTimeFormat>();
/** "Tue 22 Dec" for an instant in a zone. */
export function dayLabel(ms: number, tz: string): string {
  let f = dayFmt.get(tz);
  if (!f) { f = new Intl.DateTimeFormat("en-GB", { timeZone: tz, weekday: "short", day: "numeric", month: "short" }); dayFmt.set(tz, f); }
  return f.format(new Date(ms));
}
