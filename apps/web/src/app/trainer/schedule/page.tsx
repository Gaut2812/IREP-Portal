"use client";

/**
 * Screen 05 · Schedule (trainer): a month calendar in the Fernly style, the day's agenda, what is
 * coming up, and the form that schedules or changes a class (link L11 up).
 *
 * Times are shown in the trainer's time zone (components/trainer/timezone.ts). The API keeps
 * college timetable times without an offset, so what the trainer types is converted to college
 * time before it is sent. The calendar loads the weeks its month grid covers (one request each).
 */
import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { AnimatePresence, motion } from "motion/react";
import { CalendarDays, CalendarPlus, ChevronLeft, ChevronRight, Clock3, Globe2, History, MapPin, UserRoundCog } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { RoleGuard } from "@/components/RoleGuard";
import type { Clash, WeekSession } from "@/components/schedule/WeekView";
import { useLanguage } from "@/lib/LanguageContext";
import { ApiError, fetchApi } from "@/lib/api";
import { cn } from "@/lib/cn";
import type { Syllabus } from "@/lib/syllabus";
import { CardTitle, E_IN, E_OUT, FyCard, viewV } from "@/components/trainer/fernly";
import { TR, fmt } from "@/components/trainer/copy";
import {
  COLLEGE_TZ, clock, clockShort, collegeInstant, fromCollege, toCollegeNaive, useTrainerTimeZone, wallToInstant, zoneShort, zoned,
} from "@/components/trainer/timezone";

interface Req { id: string; kind: string; batch: string | null; session_title: string | null; title: string | null; start: string | null; status: string; clashes: Clash[]; decision_note: string | null; reason: string }
type Session = WeekSession & { batch_id: string; syllabus_topic_id?: string | null };
interface Week { week: string; my_batches: { id: string; short_name: string; name?: string }[]; sessions: Session[]; requests: Req[]; substitutes: { id: string; name: string }[] }

type Kind = "class" | "sub" | "past" | "cancel";
const KIND_LABEL: Record<Kind, string> = { class: TR.cal_class, sub: TR.cal_substitute, past: "Finished", cancel: TR.cal_cancelled };

/* ------------------------------------------------------------ date strings (YYYY-MM-DD) */

const utc = (d: string) => new Date(`${d}T00:00:00Z`);
const addDays = (d: string, n: number) => { const x = utc(d); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const dow = (d: string) => utc(d).getUTCDay();
const mondayOf = (d: string) => addDays(d, -((dow(d) + 6) % 7));
const monthStart = (d: string) => `${d.slice(0, 7)}-01`;
const addMonths = (first: string, n: number) => {
  const x = utc(first); x.setUTCMonth(x.getUTCMonth() + n); return x.toISOString().slice(0, 10);
};
const daysIn = (first: string) => { const x = utc(first); return new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + 1, 0)).getUTCDate(); };

const F = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { ...o, timeZone: "UTC" });
const fMonth = F({ month: "long", year: "numeric" });
const fDow = F({ weekday: "long" });
const fDowShort = F({ weekday: "short" });
const fDay = F({ day: "numeric", month: "long" });
const fFull = F({ weekday: "long", day: "numeric", month: "long" });
const fMon = F({ month: "short" });
const fShort = F({ weekday: "short", day: "numeric", month: "short" });
const DOW = Array.from({ length: 7 }, (_, i) => fDowShort.format(utc(addDays("2026-01-05", i)))); // Monday first

const FIELD = "tr-focus h-11 w-full min-w-0 rounded-full border border-line bg-surface-2 px-4 text-sm text-ink placeholder:text-subtle";

export default function TrainerSchedulePage() {
  return <Suspense fallback={null}><TrainerSchedule /></Suspense>;
}

function TrainerSchedule() {
  const { t } = useLanguage();
  const params = useSearchParams();
  const { tz } = useTrainerTimeZone();
  const [today, setToday] = useState<string | null>(null);
  const [month, setMonth] = useState<string | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [dir, setDir] = useState(1);
  const [weeks, setWeeks] = useState<Record<string, Week>>({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [lastClashes, setLastClashes] = useState<Clash[] | null>(null);
  const [focusSel, setFocusSel] = useState(false);
  const gridRef = useRef<HTMLDivElement | null>(null);
  const formRef = useRef<HTMLFormElement | null>(null);
  const [topicLinked, setTopicLinked] = useState(false);
  const [form, setForm] = useState({ kind: "new", batch_id: params.get("batch") || "", syllabus_topic_id: params.get("topic") || "",
    session_id: "", title: "", date: "", time: "16:00", minutes: "60", room: "", substitute_trainer_id: "", reason: "" });
  const [syllabus, setSyllabus] = useState<{ batch: string; modules: Syllabus["modules"] } | null>(null);

  // the chosen learning group's syllabus topics, so a class can be linked to one
  useEffect(() => {
    const batch = form.batch_id;
    if (!batch) return;
    let active = true;
    fetchApi<Syllabus>(`/trainer/learning-groups/${encodeURIComponent(batch)}/syllabus`).then((result) => {
      if (!active) return;
      setSyllabus({ batch, modules: result.modules });
      setForm((previous) => ({ ...previous, title: previous.title ||
        result.modules.flatMap((module) => module.topics).find((topic) => topic.id === previous.syllabus_topic_id)?.title || "" }));
    }).catch((err) => {
      if (active && (!(err instanceof ApiError) || err.status !== 404)) setError("Could not load the syllabus topics.");
    });
    return () => { active = false; };
  }, [form.batch_id]);

  const modules = syllabus?.batch === form.batch_id ? syllabus.modules : [];

  // "today" in the trainer's zone (client only, so the server render never guesses a date)
  useEffect(() => {
    const d = zoned(Date.now(), tz).date;
    setToday(d);
    setMonth((m) => m ?? monthStart(d));
    setSel((s) => s ?? d);
    setForm((f) => (f.date ? f : { ...f, date: addDays(d, 1) }));
  }, [tz]);

  // the month grid, Monday first
  const cells = useMemo(() => {
    if (!month) return [];
    const lead = (dow(month) + 6) % 7;
    const total = Math.ceil((lead + daysIn(month)) / 7) * 7;
    return Array.from({ length: total }, (_, i) => addDays(month, i - lead));
  }, [month]);

  // college weeks that can hold a class shown in the grid (a zone shift moves a class by up to a day)
  const neededWeeks = useMemo(() => {
    if (!cells.length) return [];
    const out = new Set<string>();
    for (let d = addDays(cells[0], -1); d <= addDays(cells[cells.length - 1], 1); d = addDays(d, 7)) out.add(mondayOf(d));
    out.add(mondayOf(addDays(cells[cells.length - 1], 1)));
    if (today) out.add(mondayOf(today));
    return [...out].sort();
  }, [cells, today]);

  const load = useCallback(async (mondays: string[], fresh = false) => {
    try {
      const got = await Promise.all(mondays.map((w) => fetchApi<Week>(`/trainer/schedule?week=${w}`)));
      setWeeks((prev) => {
        const next = fresh ? {} : { ...prev };
        got.forEach((w) => { next[w.week] = w; });
        return next;
      });
      setError("");
    } catch (e) {
      setError(e instanceof ApiError ? e.detail : t("schedule.load_failed"));
    }
  }, [t]);

  useEffect(() => {
    const missing = neededWeeks.filter((w) => !weeks[w]);
    if (missing.length) void load(missing);
  }, [neededWeeks, weeks, load]);

  // any loaded week carries the batches, substitutes and history
  const meta = useMemo(() => {
    const ws = Object.values(weeks);
    return ws.length ? ws[ws.length - 1] : null;
  }, [weeks]);

  const now = Date.now();
  const sessions = useMemo(() => {
    const seen = new Map<string, Session>();
    Object.values(weeks).forEach((w) => w.sessions.forEach((s) => seen.set(s.id, s)));
    return [...seen.values()].sort((a, b) => a.start.localeCompare(b.start));
  }, [weeks]);

  const kindOf = useCallback((s: Session): Kind => {
    if (s.status === "Cancelled") return "cancel";
    if (collegeInstant(s.end) < now) return "past";
    return s.substitute ? "sub" : "class";
  }, [now]);

  const byDay = useMemo(() => {
    const m: Record<string, Session[]> = {};
    for (const s of sessions) (m[fromCollege(s.start, tz).date] ??= []).push(s);
    return m;
  }, [sessions, tz]);

  const upcoming = useMemo(() => sessions.filter((s) => s.status !== "Cancelled" && collegeInstant(s.start) > now), [sessions, now]);

  const at = (naive: string) => clock(collegeInstant(naive), tz);
  const zone = zoneShort(tz);

  /* ------------------------------------------------------------------ navigation */

  const goto = (d: string) => {
    if (!month) return;
    const m = monthStart(d);
    if (m !== month) { setDir(m > month ? 1 : -1); setMonth(m); }
    setSel(d);
  };
  const step = (n: number) => {
    if (!month || !sel) return;
    setDir(n);
    const m = addMonths(month, n);
    setMonth(m);
    setSel(`${m.slice(0, 8)}${String(Math.min(Number(sel.slice(8)), daysIn(m))).padStart(2, "0")}`);
  };
  useEffect(() => {
    if (!focusSel || !sel) return;
    const id = window.setTimeout(() => { gridRef.current?.querySelector<HTMLButtonElement>(`[data-date="${sel}"]`)?.focus(); setFocusSel(false); }, 30);
    return () => window.clearTimeout(id);
  }, [focusSel, sel, month]);
  const onGridKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const moves: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
    const n = moves[e.key];
    if (n === undefined || !sel) return;
    e.preventDefault();
    goto(addDays(sel, n));
    setFocusSel(true);
  };

  const planOn = (d: string) => {
    setForm((f) => ({ ...f, kind: "new", date: today && d < today ? addDays(today, 1) : d }));
    formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    window.setTimeout(() => formRef.current?.querySelector<HTMLSelectElement>("[data-testid=proposal-batch]")?.focus(), 350);
  };

  /* ------------------------------------------------------------------ form */

  const needsTime = form.kind === "new" || form.kind === "reschedule";
  const startMs = needsTime && form.date && /^\d\d:\d\d$/.test(form.time) ? wallToInstant(form.date, form.time, tz) : null;
  const collegeHint = startMs !== null && tz !== COLLEGE_TZ
    ? `= ${fmt(TR.tz_college_eq, { time: clock(startMs, COLLEGE_TZ) })}, ${fShort.format(utc(zoned(startMs, COLLEGE_TZ).date))}`
    : null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setLastClashes(null);
    setTopicLinked(false);
    if (form.kind === "topic") {
      if (!form.session_id || !form.syllabus_topic_id) return setError("Select a class and a syllabus topic.");
      setBusy(true);
      try {
        await fetchApi(`/trainer/sessions/${encodeURIComponent(form.session_id)}/syllabus-topic`, {
          method: "PATCH", body: JSON.stringify({ topic_id: form.syllabus_topic_id }),
        });
        await load(neededWeeks, true);
        setTopicLinked(true);
      } catch (err) {
        setError(err instanceof ApiError ? err.detail : t("schedule.save_failed"));
      } finally {
        setBusy(false);
      }
      return;
    }
    if (form.reason.trim().length < 5) return setError(t("schedule.err_reason"));
    if (form.kind === "new" && !form.batch_id) return setError("Select an assigned learning group.");
    if (form.kind !== "new" && !form.session_id) return setError("Select an upcoming class.");
    if (form.kind === "substitute" && !form.substitute_trainer_id) return setError("Select a substitute trainer.");
    const body: Record<string, unknown> = { kind: form.kind, reason: form.reason.trim() };
    if (needsTime) {
      if (startMs === null) return setError("Choose a date and time.");
      const endMs = startMs + Number(form.minutes) * 60000;
      Object.assign(body, { start: toCollegeNaive(startMs), end: toCollegeNaive(endMs), room: form.room.trim() || null });
    }
    if (form.kind === "new") Object.assign(body, { batch_id: form.batch_id, syllabus_topic_id: form.syllabus_topic_id || null, title: form.title.trim() });
    else body.session_id = form.session_id;
    if (form.kind === "substitute") body.substitute_trainer_id = form.substitute_trainer_id;
    setBusy(true);
    try {
      const r = await fetchApi<{ clashes: Clash[] }>("/trainer/schedule/requests", { method: "POST", body: JSON.stringify(body) });
      setLastClashes(r.clashes);
      setForm({ ...form, title: "", reason: "" });
      await load(neededWeeks, true);
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : t("schedule.save_failed"));
    } finally {
      setBusy(false);
    }
  };

  const agenda = sel ? byDay[sel] ?? [] : [];
  const mKey = month ?? "";

  return (
    <RoleGuard allowedRoles={["trainer"]}>
      <AppShell pageTitle={t("schedule.trainer_title")}>
        <motion.div variants={viewV} initial="hidden" animate="show" className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Link href="/trainer/settings" data-testid="schedule-tz" title={TR.tz_heading}
              className="tr-focus tr-chip inline-flex h-10 items-center gap-2 rounded-full px-4 text-label font-medium">
              <Globe2 className="h-4 w-4" />{fmt(TR.tz_times_in, { zone })}
            </Link>
            <button type="button" onClick={() => today && goto(today)} data-testid="calendar-today"
              className="tr-focus tr-ghost inline-flex h-11 items-center gap-2 rounded-full px-5 text-sm font-medium">
              <CalendarDays className="h-5 w-5" />{TR.cal_today}
            </button>
          </div>

          {error && <p className="rounded-tile bg-danger-soft px-4 py-2.5 text-sm text-danger" role="alert" data-testid="schedule-error">{error}</p>}

          <div className="tr-cal">
            {/* ---------------------------------------------------------- month */}
            <FyCard area="month" label={TR.cal_title} testId="trainer-calendar" className="flex flex-col">
              <div className="flex items-center justify-between gap-3">
                <h2 aria-live="polite" data-testid="calendar-month" className="text-[22px] font-semibold tracking-[-0.03em]">
                  {month ? fMonth.format(utc(month)) : TR.loading}
                </h2>
                <div className="flex gap-2">
                  <button type="button" aria-label={TR.cal_prev} onClick={() => step(-1)} data-testid="calendar-prev"
                    className="tr-focus grid h-10 w-10 place-items-center rounded-full bg-surface-2 transition-colors hover:bg-[var(--tr-soft)]">
                    <ChevronLeft className="h-5 w-5" />
                  </button>
                  <button type="button" aria-label={TR.cal_next} onClick={() => step(1)} data-testid="calendar-next"
                    className="tr-focus grid h-10 w-10 place-items-center rounded-full bg-surface-2 transition-colors hover:bg-[var(--tr-soft)]">
                    <ChevronRight className="h-5 w-5" />
                  </button>
                </div>
              </div>
              <div aria-hidden className="mb-2 mt-4 grid grid-cols-7 gap-1 md:gap-1.5">
                {DOW.map((d) => <span key={d} className="text-center text-xs font-semibold text-[var(--tr-faint)]">{d}</span>)}
              </div>
              <div className="flex-1 overflow-hidden rounded-[14px]">
                <AnimatePresence mode="wait" initial={false} custom={dir}>
                  <motion.div key={mKey} ref={gridRef} custom={dir} onKeyDown={onGridKey}
                    variants={{
                      enter: (d: number) => ({ x: `${d * 6}%`, opacity: 0 }),
                      center: { x: "0%", opacity: 1, transition: { duration: 0.45, ease: E_OUT } },
                      out: (d: number) => ({ x: `${-d * 6}%`, opacity: 0, transition: { duration: 0.2, ease: E_IN } }),
                    }}
                    initial="enter" animate="center" exit="out"
                    className="grid h-full auto-rows-[52px] grid-cols-7 gap-1 md:auto-rows-[minmax(88px,1fr)] md:gap-1.5">
                    {cells.map((d) => {
                      const evts = byDay[d] ?? [];
                      const out = month !== null && d.slice(0, 7) !== month.slice(0, 7);
                      const isToday = d === today;
                      const on = d === sel;
                      const count = evts.length === 0 ? TR.cal_no_events : evts.length === 1 ? TR.cal_event : fmt(TR.cal_events, { n: evts.length });
                      return (
                        <button key={d} type="button" data-date={d} aria-pressed={on} tabIndex={on ? 0 : -1}
                          aria-label={`${fFull.format(utc(d))}${isToday ? `, ${TR.cal_today}` : ""}, ${count}`}
                          onClick={() => goto(d)}
                          className={cn("tr-focus relative flex min-w-0 flex-col items-center gap-[3px] rounded-[12px] p-1 text-left transition-[background-color,box-shadow] duration-200 md:items-start md:gap-1.5 md:rounded-[14px] md:p-2",
                            on ? "bg-surface shadow-[inset_0_0_0_2px_var(--tr-600)]" : out ? "bg-transparent hover:bg-[var(--tr-soft)]" : "bg-surface-2 hover:bg-[var(--tr-soft)]")}>
                          <motion.span key={on ? "on" : "off"} aria-hidden initial={on ? { scale: 0.7 } : false} animate={{ scale: 1 }}
                            transition={{ type: "spring", bounce: 0, duration: 0.45 }}
                            className={cn("grid h-7 w-7 place-items-center rounded-full text-[13px] font-semibold md:h-[30px] md:w-[30px] md:text-sm",
                              isToday ? "tr-primary" : out ? "text-[var(--tr-faint)] opacity-60" : "")}>
                            {Number(d.slice(8))}
                          </motion.span>
                          <span aria-hidden className="flex flex-wrap gap-1 md:hidden">
                            {evts.slice(0, 3).map((s) => <span key={s.id} className={`tr-dot tr-k-${kindOf(s)} h-[7px] w-[7px] rounded-full`} />)}
                          </span>
                          <span aria-hidden className="hidden w-full min-w-0 flex-col gap-1 md:flex">
                            {evts.slice(0, 2).map((s) => (
                              <span key={s.id} className={cn(`tr-evt tr-k-${kindOf(s)} block max-w-full truncate rounded-[6px] px-1.5 py-0.5 text-caption font-semibold`, s.status === "Cancelled" && "line-through")}>
                                {clockShort(collegeInstant(s.start), tz)} {s.batch ?? s.title}
                              </span>
                            ))}
                            {evts.length > 2 && <span className="px-1.5 text-caption font-semibold text-muted">{fmt(TR.cal_more, { n: evts.length - 2 })}</span>}
                          </span>
                        </button>
                      );
                    })}
                  </motion.div>
                </AnimatePresence>
              </div>
              <ul className="mt-4 flex flex-wrap gap-x-[18px] gap-y-1.5 text-label text-muted">
                {(Object.keys(KIND_LABEL) as Kind[]).map((k) => (
                  <li key={k} className="inline-flex items-center gap-[7px]">
                    <span aria-hidden className={`tr-dot tr-k-${k} h-2 w-2 rounded-full`} />{KIND_LABEL[k]}
                  </li>
                ))}
              </ul>
            </FyCard>

            {/* ---------------------------------------------------------- agenda */}
            <FyCard area="agenda" labelledBy="tr-agenda-h" testId="calendar-agenda">
              <AnimatePresence mode="wait" initial={false}>
                <motion.div key={`${sel}-${tz}`} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6, transition: { duration: 0.12 } }} transition={{ duration: 0.4, ease: E_OUT }}>
                  {sel && (
                    <>
                      <p className="text-label font-semibold text-[var(--tr-text)]">{fDow.format(utc(sel))}{sel === today ? ` · ${TR.cal_today}` : ""}</p>
                      <h2 id="tr-agenda-h" className="mt-0.5 text-[28px] font-semibold tracking-[-0.035em]">{fDay.format(utc(sel))}</h2>
                    </>
                  )}
                  {agenda.length ? (
                    <ol className="mt-4 grid gap-2.5">
                      {agenda.map((s, i) => {
                        const k = kindOf(s);
                        return (
                          <motion.li key={s.id} data-testid="calendar-event" initial={{ opacity: 0, x: 14 }} animate={{ opacity: 1, x: 0 }}
                            transition={{ duration: 0.45, ease: E_OUT, delay: 0.06 + i * 0.05 }}
                            className={`tr-agenda tr-k-${k} grid grid-cols-[68px_1fr] gap-3 rounded-[14px] bg-surface-2 p-3`}>
                            <span className="text-label font-semibold leading-[1.4] text-muted">
                              {at(s.start)}
                              <small className="block text-caption font-medium text-[var(--tr-faint)]">{at(s.end)}</small>
                            </span>
                            <span className="min-w-0">
                              <span className={cn("block text-[14.5px] font-semibold leading-[1.3]", k === "cancel" && "line-through")}>{s.title}</span>
                              <span className="mt-0.5 block text-xs font-semibold text-[var(--c)]">{s.batch ? `${s.batch} · ` : ""}{KIND_LABEL[k]}</span>
                              {(s.room || s.substitute) && (
                                <span className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-caption text-muted">
                                  {s.room && <span className="inline-flex items-center gap-1"><MapPin className="h-3.5 w-3.5" />{s.room}</span>}
                                  {s.substitute && <span className="inline-flex items-center gap-1"><UserRoundCog className="h-3.5 w-3.5" />{s.substitute}</span>}
                                </span>
                              )}
                            </span>
                          </motion.li>
                        );
                      })}
                    </ol>
                  ) : (
                    <p className="mt-4 text-sm text-[var(--tr-faint)]">{TR.cal_none}</p>
                  )}
                  {sel && today && sel >= today && (
                    <button type="button" onClick={() => planOn(sel)} data-testid="calendar-plan"
                      className="tr-focus tr-chip mt-4 inline-flex h-10 items-center gap-2 rounded-full px-4 text-label font-medium">
                      <CalendarPlus className="h-4 w-4" />{TR.cal_plan}
                    </button>
                  )}
                </motion.div>
              </AnimatePresence>
            </FyCard>

            {/* ---------------------------------------------------------- coming up */}
            <FyCard area="next" labelledBy="tr-next-h">
              <CardTitle id="tr-next-h">{TR.cal_coming}</CardTitle>
              <ol className="mt-3 grid gap-1">
                {upcoming.slice(0, 5).map((s) => {
                  const local = fromCollege(s.start, tz);
                  const d = local.date;
                  const when = d === today ? TR.cal_today : today && d === addDays(today, 1) ? TR.cal_tomorrow : fDowShort.format(utc(d));
                  return (
                    <li key={s.id}>
                      <button type="button" onClick={() => goto(d)} aria-pressed={d === sel}
                        className={cn("tr-focus flex w-full items-center gap-3 rounded-[12px] p-2 text-left transition-colors hover:bg-surface-2", d === sel && "bg-surface-2")}>
                        <span className="grid h-[46px] w-[46px] flex-none place-items-center content-center rounded-[12px] bg-[var(--tr-soft)] leading-none text-[var(--tr-text)]">
                          <span className="text-[17px] font-semibold">{Number(d.slice(8))}</span>
                          <span className="text-caption font-semibold">{fMon.format(utc(d))}</span>
                        </span>
                        <span className="min-w-0">
                          <span className="block truncate text-sm font-semibold">{s.title}</span>
                          <span className="block text-xs text-muted">{when} · {at(s.start)}{s.batch ? ` · ${s.batch}` : ""}</span>
                        </span>
                      </button>
                    </li>
                  );
                })}
                {upcoming.length === 0 && <li className="p-2 text-sm text-[var(--tr-faint)]">{TR.cal_coming_none}</li>}
              </ol>
            </FyCard>

            {/* ---------------------------------------------------------- schedule form */}
            <motion.form ref={formRef} onSubmit={submit} noValidate data-testid="proposal-form" style={{ gridArea: "form" }}
              className="relative min-w-0 scroll-mt-4 rounded-[20px] bg-surface p-[18px] text-ink shadow-card sm:p-5">
              <div className="flex items-center gap-3">
                <span aria-hidden className="grid h-10 w-10 place-items-center rounded-full bg-[var(--tr-soft)] text-[var(--tr-text)]"><CalendarPlus className="h-5 w-5" /></span>
                <CardTitle>{TR.sched_form_title}</CardTitle>
              </div>
              <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                <select className={FIELD} value={form.kind} data-testid="proposal-kind" onChange={(e) => setForm({ ...form, kind: e.target.value })} aria-label={t("schedule.kind")}>
                  {["new", "reschedule", "cancel", "substitute"].map((k) => <option key={k} value={k}>{t(`schedule.kind_${k}`)}</option>)}
                  <option value="topic">Link a class to the syllabus</option>
                </select>
                {form.kind === "new" ? (
                  <>
                    <select className={FIELD} value={form.batch_id} data-testid="proposal-batch" onChange={(e) => setForm({ ...form, batch_id: e.target.value, syllabus_topic_id: "" })} aria-label={t("schedule.batch")}>
                      <option value="">Select learning group</option>
                      {meta?.my_batches.map((b) => <option key={b.id} value={b.id}>{b.name ?? b.short_name}</option>)}
                    </select>
                    {modules.length > 0 && <select className={FIELD} aria-label="Syllabus topic" value={form.syllabus_topic_id}
                    onChange={(event) => setForm({ ...form, syllabus_topic_id: event.target.value,
                      title: form.title || event.target.selectedOptions[0]?.text || "" })}>
                    <option value="">Select syllabus topic</option>
                    {modules.map((module) => <optgroup key={module.id} label={module.title}>
                      {module.topics.map((topic) => <option key={topic.id} value={topic.id}>{topic.title}</option>)}
                    </optgroup>)}
                  </select>}
                    <input className={cn(FIELD, modules.length > 0 ? "lg:col-span-4" : "sm:col-span-2")} placeholder={t("schedule.title")} aria-label={t("schedule.title")} value={form.title} data-testid="proposal-title" onChange={(e) => setForm({ ...form, title: e.target.value })} />
                  </>
                ) : (
                  <select className={cn(FIELD, "sm:col-span-1 lg:col-span-3")} value={form.session_id} data-testid="proposal-session" onChange={(e) => {
                    const chosen = sessions.find((session) => session.id === e.target.value);
                    setForm(form.kind === "topic" ? { ...form, session_id: e.target.value, batch_id: chosen?.batch_id || "",
                      syllabus_topic_id: chosen?.syllabus_topic_id || "" } : { ...form, session_id: e.target.value });
                  }} aria-label={t("schedule.session")}>
                    <option value="">Select class</option>
                    {(form.kind === "topic" ? sessions.filter((s) => s.status !== "Cancelled") : upcoming).map((s) => <option key={s.id} value={s.id}>{fShort.format(utc(fromCollege(s.start, tz).date))} {at(s.start)} · {s.batch} · {s.title}</option>)}
                  </select>
                )}
                {needsTime && (
                  <>
                    <input type="date" className={FIELD} value={form.date} min={today ?? undefined} data-testid="proposal-date" onChange={(e) => setForm({ ...form, date: e.target.value })} aria-label={t("schedule.date")} />
                    <input type="time" className={FIELD} value={form.time} data-testid="proposal-time" onChange={(e) => setForm({ ...form, time: e.target.value })} aria-label={`${t("schedule.time")} (${zone})`} />
                    <select className={FIELD} value={form.minutes} onChange={(e) => setForm({ ...form, minutes: e.target.value })} aria-label={t("schedule.duration")}>
                      {[30, 45, 60, 90, 120, 180].map((m) => <option key={m} value={m}>{m} {t("schedule.min")}</option>)}
                    </select>
                    <input className={FIELD} placeholder={t("schedule.room")} aria-label={t("schedule.room")} value={form.room} data-testid="proposal-room" onChange={(e) => setForm({ ...form, room: e.target.value })} />
                  </>
                )}
                {form.kind === "substitute" && (
                  <select className={cn(FIELD, "sm:col-span-2")} value={form.substitute_trainer_id} onChange={(e) => setForm({ ...form, substitute_trainer_id: e.target.value })} aria-label={t("schedule.substitute")}>
                    <option value="">Select substitute</option>
                    {meta?.substitutes.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </select>
                )}
                {form.kind === "topic"
                  ? <select className={cn(FIELD, "sm:col-span-2 lg:col-span-3 xl:col-span-2")} aria-label="Syllabus topic" value={form.syllabus_topic_id}
                    onChange={(event) => setForm({ ...form, syllabus_topic_id: event.target.value })}>
                    <option value="">Select syllabus topic</option>
                    {modules.map((module) => <optgroup key={module.id} label={module.title}>
                      {module.topics.map((topic) => <option key={topic.id} value={topic.id}>{topic.title}</option>)}
                    </optgroup>)}
                  </select>
                  : <input className={cn(FIELD, "sm:col-span-2 lg:col-span-3 xl:col-span-2")} placeholder={t("schedule.reason")} aria-label={t("schedule.reason")} value={form.reason} data-testid="proposal-reason" onChange={(e) => setForm({ ...form, reason: e.target.value })} />}
                <button type="submit" disabled={busy} data-testid="proposal-send" className="tr-focus tr-primary h-11 whitespace-nowrap rounded-full px-5 text-sm font-semibold disabled:opacity-50 sm:col-span-2 lg:col-span-1 xl:col-span-2 xl:justify-self-end">{form.kind === "topic" ? "Save syllabus link" : "Save schedule change"}</button>
              </div>
              {needsTime && (
                <p className="mt-3 inline-flex items-center gap-1.5 text-label text-muted" data-testid="proposal-tz">
                  <Clock3 className="h-4 w-4" />{fmt(TR.tz_times_in, { zone })}{collegeHint ? ` ${collegeHint}` : ""}
                </p>
              )}
              {topicLinked && <p role="status" className="mt-3 text-label font-semibold text-success">Class linked to the syllabus.</p>}
              {lastClashes && (lastClashes.length ? (
                <div className="mt-3 rounded-tile border border-warning-line bg-warning-faint p-3">
                  <p className="text-label font-semibold text-warning">{t("schedule.sent_with_clashes")}</p>
                  <ul className="mt-1 space-y-0.5 text-caption text-warning" data-testid="clash-list">
                    {lastClashes.map((c, i) => (
                      <li key={i}>{t(`schedule.clash_${c.kind}`)}: {c.title} ({c.batch ?? "—"}, {fShort.format(utc(fromCollege(c.start, tz).date))} {at(c.start)}{c.room ? `, ${c.room}` : ""})</li>
                    ))}
                  </ul>
                </div>
              ) : <p className="mt-3 text-label font-semibold text-success" data-testid="proposal-sent">Schedule saved. Assigned students can see the updated class.</p>)}
            </motion.form>

            {/* ---------------------------------------------------------- history */}
            <FyCard area="hist" labelledBy="tr-hist-h" testId="my-requests">
              <div className="flex items-center gap-3">
                <span aria-hidden className="grid h-10 w-10 place-items-center rounded-full bg-surface-2 text-muted"><History className="h-5 w-5" /></span>
                <CardTitle id="tr-hist-h">{TR.sched_history}</CardTitle>
              </div>
              {meta?.requests.length === 0 && <p className="mt-3 text-sm text-muted">{t("schedule.no_requests")}</p>}
              <ul className="tr-scroll mt-3 grid max-h-[360px] gap-1.5 overflow-y-auto pr-1">
                {meta?.requests.map((r) => (
                  <li key={r.id} className="rounded-[12px] bg-surface-2 px-3 py-2.5 text-label" data-testid="my-request">
                    <div className="flex items-start justify-between gap-2">
                      <span className="min-w-0">
                        <span className="font-semibold">{t(`schedule.kind_${r.kind}`)}</span> · {r.title || r.session_title}
                        <span className="block text-caption text-muted">{r.batch}{r.start ? ` · ${fShort.format(utc(fromCollege(r.start, tz).date))} ${at(r.start)}` : ""}</span>
                      </span>
                      <span className={cn("flex-none rounded-full px-2 py-0.5 text-caption font-semibold",
                        r.status === "approved" ? "bg-success-soft text-success" : r.status === "rejected" ? "bg-danger-soft text-danger" : "bg-warning-soft text-warning")}
                        data-testid="my-request-status">{t(`schedule.status_${r.status}`)}</span>
                    </div>
                    {r.decision_note && <div className="mt-1 text-caption text-muted">{r.decision_note}</div>}
                  </li>
                ))}
              </ul>
            </FyCard>
          </div>
        </motion.div>
      </AppShell>
    </RoleGuard>
  );
}
