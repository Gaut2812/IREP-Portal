"use client";

/** Screen 37 · Mock interviews (trainer): open slots, score booked interviews with the rubric, attach the
 *  recording. Scores, feedback, notes and the recording reach the student's 36 (L16); slots made by a
 *  mock drive (38) carry the drive's name (L17). Spec: docs/screens/37-38-39-interviews-drives-readiness.md */
import React, { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { HowItWorks } from "@/components/ui/HowItWorks";
import { RoleGuard } from "@/components/RoleGuard";
import { useLanguage } from "@/lib/LanguageContext";
import { ApiError, fetchApi } from "@/lib/api";
import { recordingStatus } from "@/lib/syllabus";
import { ConfirmDelete, DeleteButton } from "@/components/ui";
import { motion } from "motion/react";
import { CalendarClock, CalendarPlus, CheckCircle2, ClipboardPen, Plus, Send, Upload, Video } from "lucide-react";
import { cn } from "@/lib/cn";
import { AREA, Avatar, BTN, BTN_GHOST, BTN_SOFT, E_OUT, Empty, FIELD, FyCard, Kpi, Page, Pill, SectionHead } from "@/components/trainer/fernly";
import { TR, fmt } from "@/components/trainer/copy";
import { clock, dayLabel, instantOf, toCollegeNaive, useTrainerTimeZone, wallToInstant, zoneShort, zoned } from "@/components/trainer/timezone";

interface Slot { id: string; starts_at: string; duration_min: number; round_type: string; round_label: string; batch_id: string | null;
  booked_by: string | null; drive: string | null; can_cancel: boolean }
interface Iv { id: string; student: string; round_number: number; round_type: string; round_label: string; scheduled_at: string;
  duration_min: number; overall: number | null; has_recording: boolean; drive: string | null;
  status: string; can_start: boolean; can_evaluate: boolean; has_private_room?: boolean; recording_status?: string | null }
interface View { rubric: { max: number; scale?: string; service_ready_min?: number; product_ready_min?: number; criteria: { key: string; label: string; help?: string }[] }; batches: { id: string; name: string }[];
  slots: Slot[]; to_score: Iv[]; upcoming: Iv[]; submitted: Iv[]; recording_enabled: boolean }
interface Note { at: string; text: string }


function toSeconds(mmss: string): number | null {
  const m = /^(\d{1,3}):([0-5]\d)$/.exec(mmss.trim());
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

export default function TrainerInterviewsPage() {
  const { t, language } = useLanguage();
  const { tz } = useTrainerTimeZone();
  const router = useRouter();
  const when = (iso: string, _lang?: string) => { const ms = instantOf(iso); return `${dayLabel(ms, tz)} · ${clock(ms, tz)}`; };
  const [v, setV] = useState<View | null>(null);
  const [error, setError] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [delRec, setDelRec] = useState<Iv | null>(null);
  const [slot, setSlot] = useState({ starts_at: "", round_type: "technical", duration_min: "40", batch_id: "", student_id: "", allow_recording: false });
  const [students, setStudents] = useState<{ id: string; name: string }[]>([]);
  const [reschedule, setReschedule] = useState<{ id: string; starts_at: string } | null>(null);
  const [scoring, setScoring] = useState<Iv | null>(null);
  const [scores, setScores] = useState<Record<string, number>>({});
  const [feedback, setFeedback] = useState("");
  const [notes, setNotes] = useState<Note[]>([]);

  const load = useCallback(async () => {
    try { setV(await fetchApi<View>(`/trainer/interviews?lang=${language}`)); }
    catch (e) { setError(e instanceof ApiError ? String(e.detail) : t("trainer_interviews.load_failed")); }
  }, [language, t]);
  useEffect(() => {
    void load();
    const refresh = setInterval(load, 10000);
    return () => clearInterval(refresh);
  }, [load]);

  // students of the chosen learning group, so a slot can be kept for one of them
  useEffect(() => {
    if (!slot.batch_id) return;
    let active = true;
    fetchApi<{ students: typeof students }>(`/trainer/batches/${encodeURIComponent(slot.batch_id)}/roster`).then((result) => {
      if (active) setStudents(result.students);
    }).catch(() => { if (active) setError("Could not load eligible students."); });
    return () => { active = false; };
  }, [slot.batch_id]);

  const run = async (fn: () => Promise<void>, done?: string) => {
    setBusy(true); setError(""); setMsg("");
    try { await fn(); if (done) setMsg(done); await load(); }
    catch (e) { setError(e instanceof ApiError ? String(e.detail) : t("trainer_interviews.action_failed")); }
    finally { setBusy(false); }
  };

  const addSlot = (e: React.FormEvent) => {
    e.preventDefault();
    if (!slot.starts_at) { setError(t("trainer_interviews.err_start")); return; }
    // typed in the trainer's zone; the API keeps college time without an offset
    const startsAt = toCollegeNaive(wallToInstant(slot.starts_at.slice(0, 10), slot.starts_at.slice(11, 16), tz));
    run(() => fetchApi("/trainer/interview-slots", { method: "POST", body: JSON.stringify({
      starts_at: startsAt, round_type: slot.round_type, duration_min: Number(slot.duration_min),
      batch_id: slot.batch_id || null, student_id: slot.student_id || null, allow_recording: slot.allow_recording }) })
      .then(() => setSlot({ ...slot, starts_at: "" })), t("trainer_interviews.slot_added"));
  };

  const openScoring = (iv: Iv) => { setScoring(iv); setScores({}); setFeedback(""); setNotes([]); setError(""); };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!scoring || !v) return;
    if (v.rubric.criteria.some((c) => !scores[c.key])) { setError(t("trainer_interviews.err_scores")); return; }
    if (feedback.trim().length < 5) { setError(t("trainer_interviews.err_feedback")); return; }
    const comments: { at_seconds: number; text: string }[] = [];
    for (const n of notes.filter((n) => n.text.trim())) {
      const s = toSeconds(n.at);
      if (s === null) { setError(t("trainer_interviews.err_note_time")); return; }
      comments.push({ at_seconds: s, text: n.text.trim() });
    }
    run(() => fetchApi(`/trainer/interviews/${scoring.id}/submit`, { method: "POST", body: JSON.stringify({
      scores, feedback_en: feedback.trim(), comments }) }).then(() => setScoring(null)),
      t("trainer_interviews.submitted"));
  };

  const upload = (iv: Iv, file: File | undefined) => {
    if (!file) return;
    const form = new FormData();
    form.append("file", file);
    run(() => fetchApi(`/trainer/interviews/${iv.id}/recording`, { method: "POST", body: form }), t("trainer_interviews.recording_added"));
  };

  const badge = (text: string) => <Pill tone="violet" testId="drive-badge">{text}</Pill>;

  const ivRow = (iv: Iv, action?: React.ReactNode) => (
    <li key={iv.id} className="flex flex-wrap items-center justify-between gap-3 rounded-[16px] bg-surface-2 p-3" data-testid={`iv-${iv.id}`}>
      <div className="flex min-w-0 items-center gap-3">
        <Avatar name={iv.student} size={38} />
        <div className="min-w-0 space-y-0.5">
          <div className="flex flex-wrap items-center gap-2 text-label font-semibold text-ink">{iv.student} <span className="font-normal text-muted">#{iv.round_number} {iv.round_label}</span> {iv.drive && badge(iv.drive)}</div>
          <div className="text-caption text-muted">{when(iv.scheduled_at, language)} · {iv.duration_min} {t("trainer_interviews.min")}{iv.status && ` · ${iv.status}`}
            {iv.overall !== null && <> · {t("trainer_interviews.overall")} <b className="text-ink" data-testid="iv-overall">{iv.overall.toFixed(1)}</b> / {v?.rubric.max}</>}</div>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {iv.can_start && <button type="button" disabled={busy} className={BTN}
          onClick={() => void run(async () => {
            const { session_id } = await fetchApi<{ session_id: string }>(`/interviews/${iv.id}/room`, { method: "POST" });
            router.push(`/live/${session_id}`);
          })}><Video className="h-4 w-4" />{iv.status === "In Progress" ? "Rejoin Interview" : "Start Interview"}</button>}
        {iv.has_private_room ? <span className="text-caption text-muted">
          {iv.recording_status ? recordingStatus[iv.recording_status] : "Not recorded"}
        </span> : <label className={cn(BTN_SOFT, "cursor-pointer bg-surface focus-within:shadow-[0_0_0_2px_var(--tr-600)]")}>
          <Upload className="h-4 w-4" />
          {iv.has_recording ? t("trainer_interviews.replace_recording") : t("trainer_interviews.add_recording")}
          <input type="file" accept="video/mp4,video/webm,audio/mpeg,audio/mp4" className="sr-only" data-testid="iv-recording"
            onChange={(e) => upload(iv, e.target.files?.[0])} />
        </label>}
        {iv.has_recording && <DeleteButton onClick={() => setDelRec(iv)} label={t("trainer_interviews.delete_recording")} testId={`iv-recording-delete-${iv.id}`} />}
        {action}
      </div>
    </li>
  );

  return (
    <RoleGuard allowedRoles={["trainer"]}>
      <AppShell pageTitle={t("trainer_interviews.title")} pageSubtitle={t("trainer_interviews.help")}>
        <Page>
          <HowItWorks topic="interview_scoring" steps={5} />
          {v && (
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Kpi icon={ClipboardPen} tone="warning" label={t("trainer_interviews.to_score")} value={v.to_score.length} />
              <Kpi icon={CalendarClock} tone="info" label={t("trainer_interviews.upcoming")} value={v.upcoming.length} />
              <Kpi icon={CalendarPlus} label={t("trainer_interviews.slots")} value={v.slots.length} note={`${v.slots.filter((x) => x.booked_by).length} booked`} />
              <Kpi icon={CheckCircle2} tone="success" label={t("trainer_interviews.submitted_title")} value={v.submitted.length} />
            </div>
          )}
          {error && <p className="rounded-tile bg-danger-soft px-4 py-2.5 text-label text-danger" role="alert" data-testid="ti-error">{error}</p>}
          {msg && <p className="rounded-tile bg-success-soft px-4 py-2.5 text-label text-success" role="status" data-testid="ti-msg">{msg}</p>}

          {scoring && v && (
            <motion.form initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.45, ease: E_OUT }}
              onSubmit={submit} noValidate className="space-y-4 rounded-[20px] bg-surface p-5 shadow-[0_0_0_2px_var(--tr-600),var(--shadow-card)]" data-testid="score-form" aria-labelledby="score-h">
              <SectionHead icon={ClipboardPen} id="score-h" title={`${t("trainer_interviews.score_title")} · ${scoring.student}`} sub={`#${scoring.round_number} ${scoring.round_label}`} />
              {v.rubric.scale && (
                <p className="text-caption text-muted" data-testid="rubric-scale">
                  {v.rubric.scale}
                  {v.rubric.service_ready_min != null && ` · ${t("trainer_interviews.ready_bars").replace("{s}", String(v.rubric.service_ready_min)).replace("{p}", String(v.rubric.product_ready_min))}`}
                </p>
              )}
              <div className="grid gap-2 sm:grid-cols-2">
                {v.rubric.criteria.map((c) => (
                  <label key={c.key} className="flex items-center justify-between gap-3 rounded-[14px] bg-surface-2 px-3.5 py-2.5 text-label">
                    <span className="min-w-0"><span className="block font-medium">{c.label}</span>{c.help && <span className="block text-caption text-muted" data-testid={`help-${c.key}`}>{c.help}</span>}</span>
                    <select value={scores[c.key] || ""} onChange={(e) => setScores({ ...scores, [c.key]: Number(e.target.value) })}
                      className={cn(FIELD, "w-20 flex-none bg-surface")} data-testid={`score-${c.key}`} aria-label={c.label}>
                      <option value="">–</option>
                      {Array.from({ length: v.rubric.max }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n}</option>)}
                    </select>
                  </label>
                ))}
              </div>
              <textarea value={feedback} onChange={(e) => setFeedback(e.target.value)} rows={3} placeholder={t("trainer_interviews.feedback_en")}
                aria-label={t("trainer_interviews.feedback_en")} data-testid="feedback-en" className={AREA} />
              <div className="space-y-2">
                <div className="text-label font-semibold text-ink">{t("trainer_interviews.notes")}</div>
                {notes.map((n, i) => (
                  <div key={i} className="flex gap-2">
                    <input value={n.at} onChange={(e) => setNotes(notes.map((x, j) => j === i ? { ...x, at: e.target.value } : x))} placeholder="12:30"
                      aria-label={t("trainer_interviews.note_time")} data-testid={`note-at-${i}`} className={cn(FIELD, "w-24")} />
                    <input value={n.text} onChange={(e) => setNotes(notes.map((x, j) => j === i ? { ...x, text: e.target.value } : x))}
                      aria-label={t("trainer_interviews.note_text")} data-testid={`note-text-${i}`} className={cn(FIELD, "flex-1")} />
                  </div>
                ))}
                <button type="button" onClick={() => setNotes([...notes, { at: "", text: "" }])} className={BTN_SOFT} data-testid="note-add">
                  <Plus className="h-4 w-4" />{t("trainer_interviews.add_note")}
                </button>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
                <p className="text-caption text-muted">{t("trainer_interviews.submit_note")}</p>
                <div className="flex gap-2">
                  <button type="button" onClick={() => setScoring(null)} className={BTN_GHOST}>{t("trainer_interviews.cancel")}</button>
                  <button type="submit" disabled={busy} data-testid="score-submit" className={BTN}><Send className="h-4 w-4" />{t("trainer_interviews.submit")}</button>
                </div>
              </div>
            </motion.form>
          )}

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <FyCard labelledBy="to-score-h" testId="to-score">
              <SectionHead icon={ClipboardPen} id="to-score-h" title={t("trainer_interviews.to_score")} />
              {v && v.to_score.length === 0 && <Empty icon={CheckCircle2} title={t("trainer_interviews.none_to_score")} />}
              <ul className="mt-4 grid gap-2">{v?.to_score.map((iv) => ivRow(iv, iv.can_evaluate &&
                <button type="button" onClick={() => openScoring(iv)} data-testid="iv-score" className={BTN}>{t("trainer_interviews.score")}</button>))}</ul>
            </FyCard>

            <FyCard labelledBy="slots-h" testId="slots">
              <SectionHead icon={CalendarPlus} id="slots-h" title={t("trainer_interviews.slots")} sub={fmt(TR.tz_times_in, { zone: zoneShort(tz) })} />
              <form onSubmit={addSlot} noValidate className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-[minmax(0,1.4fr)_repeat(3,minmax(0,1fr))_auto]" data-testid="slot-form">
                <input type="datetime-local" value={slot.starts_at} onChange={(e) => setSlot({ ...slot, starts_at: e.target.value })}
                  aria-label={t("trainer_interviews.starts_at")} data-testid="slot-start" className={cn(FIELD, "col-span-2 sm:col-span-1")} />
                <select value={slot.round_type} onChange={(e) => setSlot({ ...slot, round_type: e.target.value })} aria-label={t("trainer_interviews.round")} data-testid="slot-type" className={FIELD}>
                  {["technical", "hr", "ai_coding"].map((k) => <option key={k} value={k}>{t(`trainer_interviews.round_${k}`)}</option>)}
                </select>
                <select value={slot.duration_min} onChange={(e) => setSlot({ ...slot, duration_min: e.target.value })} aria-label={t("trainer_interviews.length")} data-testid="slot-length" className={FIELD}>
                  {["20", "30", "40", "60"].map((m) => <option key={m} value={m}>{m} {t("trainer_interviews.min")}</option>)}
                </select>
                <select value={slot.batch_id} onChange={(e) => { setStudents([]); setSlot({ ...slot, batch_id: e.target.value, student_id: "" }); }} aria-label={t("trainer_interviews.batch")} data-testid="slot-batch" className={FIELD}>
                  <option value="">{t("trainer_interviews.all_batches")}</option>
                  {v?.batches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </select>
                {slot.batch_id && <select value={slot.student_id} onChange={(event) => setSlot({ ...slot, student_id: event.target.value })}
                  aria-label="Eligible student" className={cn(FIELD, "col-span-2 sm:col-span-4")}>
                  <option value="">Any student in this learning group</option>
                  {students.map((student) => <option key={student.id} value={student.id}>{student.name}</option>)}
                </select>}
                {v?.recording_enabled && <label className="col-span-2 flex items-center gap-2 text-label text-ink-soft sm:col-span-4">
                  <input type="checkbox" checked={slot.allow_recording} onChange={(event) => setSlot({ ...slot, allow_recording: event.target.checked })} />
                  Record with participant consent
                </label>}
                <button type="submit" disabled={busy} data-testid="slot-add" className={BTN}><Plus className="h-4 w-4" />{t("trainer_interviews.add_slot")}</button>
              </form>
              <ul className="tr-scroll mt-4 grid max-h-[420px] gap-2 overflow-y-auto pr-1">
                {v?.slots.map((s) => (
                  <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 rounded-[16px] bg-surface-2 p-3" data-testid={`slot-${s.id}`}>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-label font-semibold text-ink">{when(s.starts_at, language)} <span className="font-normal text-muted">· {s.round_label} · {s.duration_min} {t("trainer_interviews.min")}</span> {s.drive && badge(s.drive)}</div>
                      <div className="text-caption" data-testid="slot-booked">
                        {s.booked_by ? <span className="font-medium text-[var(--tr-text)]">{t("trainer_interviews.booked_by")} {s.booked_by}</span> : <span className="text-muted">{t("trainer_interviews.open")}</span>}
                      </div>
                    </div>
                    {s.can_cancel && <div className="flex flex-wrap items-center gap-2">
                      {reschedule?.id === s.id ? <form className="flex flex-wrap gap-2" onSubmit={(event) => {
                        event.preventDefault();
                        void run(async () => {
                          // typed in the trainer's zone, like a new slot; the API keeps college time
                          const startsAt = toCollegeNaive(wallToInstant(reschedule.starts_at.slice(0, 10), reschedule.starts_at.slice(11, 16), tz));
                          await fetchApi(`/trainer/interview-slots/${s.id}`, { method: "PATCH", body: JSON.stringify({ starts_at: startsAt }) });
                          setReschedule(null);
                        }, "Interview rescheduled.");
                      }}>
                        <input aria-label="New interview time" required type="datetime-local" className={cn(FIELD, "w-auto bg-surface")} value={reschedule.starts_at}
                          onChange={(event) => setReschedule({ id: s.id, starts_at: event.target.value })} />
                        <button type="submit" disabled={busy} className={BTN}>Save time</button>
                      </form> : <button type="button" disabled={busy} className={cn(BTN_SOFT, "bg-surface")}
                        onClick={() => { const w = zoned(instantOf(s.starts_at), tz); setReschedule({ id: s.id, starts_at: `${w.date}T${w.time}` }); }}>Reschedule</button>}
                      <button type="button" disabled={busy} data-testid="slot-cancel" className={cn(BTN_SOFT, "bg-surface")}
                      onClick={() => { if (window.confirm(s.booked_by ? t("trainer_interviews.confirm_cancel_booked") : t("trainer_interviews.confirm_cancel"))) run(() => fetchApi(`/trainer/interview-slots/${s.id}`, { method: "DELETE" }), t("trainer_interviews.slot_cancelled")); }}>
                      {t("trainer_interviews.cancel_slot")}</button></div>}
                  </li>
                ))}
              </ul>
            </FyCard>

            {v && v.upcoming.length > 0 && (
              <FyCard labelledBy="upcoming-h" testId="upcoming">
                <SectionHead icon={CalendarClock} id="upcoming-h" title={t("trainer_interviews.upcoming")} />
                <ul className="mt-4 grid gap-2">{v.upcoming.map((iv) => ivRow(iv))}</ul>
              </FyCard>
            )}

            <FyCard labelledBy="submitted-h" testId="submitted">
              <SectionHead icon={CheckCircle2} id="submitted-h" title={t("trainer_interviews.submitted_title")} />
              {v && v.submitted.length === 0 && <Empty icon={CheckCircle2} title={t("trainer_interviews.none_submitted")} />}
              <ul className="tr-scroll mt-4 grid max-h-[520px] gap-2 overflow-y-auto pr-1">{v?.submitted.map((iv) => ivRow(iv))}</ul>
            </FyCard>
          </div>
        </Page>
        {delRec && (
          <ConfirmDelete itemName={`${t("trainer_interviews.recording_of")} ${delRec.student} · #${delRec.round_number}`} note={t("trainer_interviews.delete_recording_note")}
            onConfirm={async () => {
              await fetchApi(`/trainer/interviews/${delRec.id}/recording`, { method: "DELETE" });
              setMsg(t("trainer_interviews.recording_deleted"));
              await load();
            }}
            onClose={() => setDelRec(null)} />
        )}
      </AppShell>
    </RoleGuard>
  );
}
