"use client";

/** Screen 05 · Schedule (trainer): my week and change proposals (link L11 up). */
import React, { Suspense, useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { RoleGuard } from "@/components/RoleGuard";
import { ClashList, Clash, WeekSession, WeekView, isoDate } from "@/components/schedule/WeekView";
import { useLanguage } from "@/lib/LanguageContext";
import { ApiError, fetchApi } from "@/lib/api";
import { CalendarPlus } from "lucide-react";
import type { Syllabus } from "@/lib/syllabus";

interface Req { id: string; kind: string; batch: string | null; session_title: string | null; title: string | null; start: string | null; status: string; clashes: Clash[]; decision_note: string | null; reason: string }
interface Week { week: string; my_batches: { id: string; short_name: string; name?: string }[]; sessions: (WeekSession & { batch_id: string; syllabus_topic_id?: string | null })[]; requests: Req[]; substitutes: { id: string; name: string }[] }

function monday(): string {
  const d = new Date();
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return isoDate(d);
}

export default function TrainerSchedulePage() {
  return <Suspense fallback={null}><TrainerSchedule /></Suspense>;
}

function TrainerSchedule() {
  const { t } = useLanguage();
  const params = useSearchParams();
  const [week, setWeek] = useState(monday());
  const [data, setData] = useState<Week | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [lastClashes, setLastClashes] = useState<Clash[] | null>(null);
  const [topicLinked, setTopicLinked] = useState(false);
  const tomorrow = isoDate(new Date(Date.now() + 86400000));
  const [form, setForm] = useState({ kind: "new", batch_id: params.get("batch") || "", syllabus_topic_id: params.get("topic") || "",
    session_id: "", title: "", date: tomorrow, time: "16:00", minutes: "60", room: "", substitute_trainer_id: "", reason: "" });
  const [syllabus, setSyllabus] = useState<{ batch: string; modules: Syllabus["modules"] } | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await fetchApi<Week>(`/trainer/schedule?week=${week}`));
      setError("");
    } catch (e) {
      setError(e instanceof ApiError ? e.detail : t("schedule.load_failed"));
    }
  }, [week, t]);

  useEffect(() => { load(); }, [load]);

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
  const upcoming = (data?.sessions || []).filter((s) => s.status !== "Cancelled" && new Date(s.start) > new Date());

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
        await load();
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
    const start = new Date(`${form.date}T${form.time}:00`);
    const end = new Date(start.getTime() + Number(form.minutes) * 60000);
    const local = (d: Date) => `${isoDate(d)}T${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}:00`;
    const body: Record<string, unknown> = { kind: form.kind, reason: form.reason.trim() };
    if (form.kind === "new") Object.assign(body, { batch_id: form.batch_id, syllabus_topic_id: form.syllabus_topic_id || null,
      title: form.title.trim(), start: local(start), end: local(end), room: form.room.trim() || null });
    else body.session_id = form.session_id;
    if (form.kind === "reschedule") Object.assign(body, { start: local(start), end: local(end), room: form.room.trim() || null });
    if (form.kind === "substitute") body.substitute_trainer_id = form.substitute_trainer_id;
    setBusy(true);
    try {
      const r = await fetchApi<{ clashes: Clash[] }>("/trainer/schedule/requests", { method: "POST", body: JSON.stringify(body) });
      setLastClashes(r.clashes);
      setForm({ ...form, title: "", reason: "" });
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? err.detail : t("schedule.save_failed"));
    } finally {
      setBusy(false);
    }
  };

  const cls = "w-full px-2.5 py-1.5 bg-surface-2 border border-line rounded-tile text-xs";
  const needsTime = form.kind === "new" || form.kind === "reschedule";

  return (
    <RoleGuard allowedRoles={["trainer"]}>
      <AppShell pageTitle={t("schedule.trainer_title")}>
        <div className="space-y-6 max-w-6xl">
          {error && <p className="text-xs text-red-600" role="alert" data-testid="schedule-error">{error}</p>}
          {data && <WeekView week={data.week} sessions={data.sessions} onWeek={setWeek} />}

          <form onSubmit={submit} noValidate className="bg-white rounded-card border border-line p-4 space-y-2" data-testid="proposal-form">
            <h2 className="text-sm font-semibold text-ink flex items-center gap-2"><CalendarPlus className="w-4 h-4 text-brand" />Schedule a class or make a change</h2>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
              <select className={cls} value={form.kind} data-testid="proposal-kind" onChange={(e) => setForm({ ...form, kind: e.target.value })} aria-label={t("schedule.kind")}>
                {["new", "reschedule", "cancel", "substitute"].map((k) => <option key={k} value={k}>{t(`schedule.kind_${k}`)}</option>)}
                <option value="topic">Link a class to the syllabus</option>
              </select>
              {form.kind === "new" ? (
                <>
                  <select className={cls} value={form.batch_id} data-testid="proposal-batch" onChange={(e) => setForm({ ...form, batch_id: e.target.value, syllabus_topic_id: "" })} aria-label={t("schedule.batch")}>
                    <option value="">Select learning group</option>
                    {data?.my_batches.map((b) => <option key={b.id} value={b.id}>{b.name ?? b.short_name}</option>)}
                  </select>
                  {modules.length > 0 && <select className={cls} aria-label="Syllabus topic" value={form.syllabus_topic_id}
                    onChange={(event) => setForm({ ...form, syllabus_topic_id: event.target.value,
                      title: form.title || event.target.selectedOptions[0]?.text || "" })}>
                    <option value="">Select syllabus topic</option>
                    {modules.map((module) => <optgroup key={module.id} label={module.title}>
                      {module.topics.map((topic) => <option key={topic.id} value={topic.id}>{topic.title}</option>)}
                    </optgroup>)}
                  </select>}
                  <input className={`${cls} md:col-span-2`} placeholder={t("schedule.title")} value={form.title} data-testid="proposal-title" onChange={(e) => setForm({ ...form, title: e.target.value })} />
                </>
              ) : (
                <select className={`${cls} md:col-span-3`} value={form.session_id} data-testid="proposal-session" onChange={(e) => {
                  const chosen = data?.sessions.find((session) => session.id === e.target.value);
                  setForm(form.kind === "topic" ? { ...form, session_id: e.target.value, batch_id: chosen?.batch_id || "",
                    syllabus_topic_id: chosen?.syllabus_topic_id || "" } : { ...form, session_id: e.target.value });
                }} aria-label={t("schedule.session")}>
                  <option value="">Select class</option>
                  {(form.kind === "topic" ? data?.sessions.filter((s) => s.status !== "Cancelled") : upcoming)?.map((s) =>
                    <option key={s.id} value={s.id}>{s.start.slice(0, 16).replace("T", " ")} · {s.batch} · {s.title}</option>)}
                </select>
              )}
              {needsTime && (
                <>
                  <input type="date" className={cls} value={form.date} data-testid="proposal-date" onChange={(e) => setForm({ ...form, date: e.target.value })} aria-label={t("schedule.date")} />
                  <input type="time" className={cls} value={form.time} data-testid="proposal-time" onChange={(e) => setForm({ ...form, time: e.target.value })} aria-label={t("schedule.time")} />
                  <select className={cls} value={form.minutes} onChange={(e) => setForm({ ...form, minutes: e.target.value })} aria-label={t("schedule.duration")}>
                    {[30, 45, 60, 90, 120, 180].map((m) => <option key={m} value={m}>{m} {t("schedule.min")}</option>)}
                  </select>
                  <input className={cls} placeholder={t("schedule.room")} value={form.room} data-testid="proposal-room" onChange={(e) => setForm({ ...form, room: e.target.value })} />
                </>
              )}
              {form.kind === "substitute" && (
                <select className={`${cls} md:col-span-2`} value={form.substitute_trainer_id} onChange={(e) => setForm({ ...form, substitute_trainer_id: e.target.value })} aria-label={t("schedule.substitute")}>
                  <option value="">Select substitute</option>
                  {data?.substitutes.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              )}
              {form.kind === "topic" ? <select className={`${cls} md:col-span-3`} aria-label="Syllabus topic" value={form.syllabus_topic_id}
                onChange={(event) => setForm({ ...form, syllabus_topic_id: event.target.value })}>
                <option value="">Select syllabus topic</option>
                {modules.map((module) => <optgroup key={module.id} label={module.title}>
                  {module.topics.map((topic) => <option key={topic.id} value={topic.id}>{topic.title}</option>)}
                </optgroup>)}
              </select> : <input className={`${cls} md:col-span-3`} placeholder={t("schedule.reason")} value={form.reason} data-testid="proposal-reason" onChange={(e) => setForm({ ...form, reason: e.target.value })} />}
              <button type="submit" disabled={busy} data-testid="proposal-send" className="px-3 py-1.5 bg-brand text-white text-xs font-semibold rounded-tile disabled:opacity-50">{form.kind === "topic" ? "Save syllabus link" : "Save schedule change"}</button>
            </div>
            {topicLinked && <p role="status" className="text-caption font-semibold text-success">Class linked to the syllabus.</p>}
            {lastClashes && (lastClashes.length ? (
              <div className="p-2 rounded-tile bg-warning-faint border border-warning-line"><p className="text-caption font-semibold text-warning">{t("schedule.sent_with_clashes")}</p><ClashList clashes={lastClashes} /></div>
            ) : <p className="text-caption text-success font-semibold" data-testid="proposal-sent">Schedule saved. Assigned students can see the updated class.</p>)}
          </form>

          <section className="bg-white rounded-card border border-line p-4 space-y-2" data-testid="my-requests">
            <h2 className="text-sm font-semibold text-ink">Schedule history</h2>
            {data?.requests.length === 0 && <p className="text-xs text-muted">{t("schedule.no_requests")}</p>}
            <ul className="divide-y divide-line-soft text-xs">
              {data?.requests.map((r) => (
                <li key={r.id} className="py-2" data-testid="my-request">
                  <span className="font-semibold">{t(`schedule.kind_${r.kind}`)}</span> · {r.title || r.session_title} · {r.batch}{r.start ? ` · ${r.start.slice(0, 16).replace("T", " ")}` : ""}
                  <span className="ml-2 text-muted" data-testid="my-request-status">{t(`schedule.status_${r.status}`)}</span>
                  {r.decision_note && <div className="text-caption text-muted">{r.decision_note}</div>}
                </li>
              ))}
            </ul>
          </section>
        </div>
      </AppShell>
    </RoleGuard>
  );
}
