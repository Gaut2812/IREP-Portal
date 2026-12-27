"use client";

/** Screen 04 · student profile for trainers: private notes and roster change requests. */
import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { RoleGuard } from "@/components/RoleGuard";
import { useLanguage } from "@/lib/LanguageContext";
import { ApiError, fetchApi } from "@/lib/api";
import { motion } from "motion/react";
import { ArrowLeft, CalendarCheck, Code2, Gauge, Lock, Plus, Send, Shuffle, StickyNote } from "lucide-react";
import { cn } from "@/lib/cn";
import { Avatar, BTN, BTN_SOFT, Empty, FIELD, FyCard, Kpi, Page, Pill, SectionHead, cardV, type Tone } from "@/components/trainer/fernly";

interface Profile {
  student: { id: string; name: string; register_no: string; branch: string; semester: number; batch: string; batch_id: string; readiness_score: number | null; readiness_band: string; attendance_pct: number | null; problems_solved: number };
  parents: { name: string; relationship: string }[];
  notes: { id: string; text: string; author: string; mine: boolean; at: string }[];
  open_roster_request: { id: string; kind: string; to_batch_id: string | null } | null;
  move_targets: { id: string; short_name: string }[];
}

export default function TrainerStudentPage() {
  const { t } = useLanguage();
  const { studentId } = useParams<{ studentId: string }>();
  const [p, setP] = useState<Profile | null>(null);
  const [note, setNote] = useState("");
  const [req, setReq] = useState({ kind: "move", to_batch_id: "", reason: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setP(await fetchApi<Profile>(`/trainer/students/${studentId}`));
      setError("");
    } catch (e) {
      setError(e instanceof ApiError ? e.detail : t("trainer_batches.load_failed"));
    }
  }, [studentId, t]);

  useEffect(() => { load(); }, [load]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try { await fn(); await load(); } catch (e) { setError(e instanceof ApiError ? e.detail : t("trainer_batches.save_failed")); } finally { setBusy(false); }
  };

  const addNote = (e: React.FormEvent) => {
    e.preventDefault();
    if (!note.trim()) return;
    run(async () => { await fetchApi(`/trainer/students/${studentId}/notes`, { method: "POST", body: JSON.stringify({ text: note.trim() }) }); setNote(""); });
  };

  const requestChange = (e: React.FormEvent) => {
    e.preventDefault();
    if (req.reason.trim().length < 10) return setError(t("trainer_batches.err_reason"));
    const to = req.kind === "move" ? (req.to_batch_id || p?.move_targets[0]?.id || "") : null;
    if (req.kind === "move" && !to) return setError(t("trainer_batches.err_target"));
    run(async () => {
      await fetchApi("/trainer/roster-requests", { method: "POST", body: JSON.stringify({ student_id: studentId, kind: req.kind, to_batch_id: to, reason: req.reason.trim() }) });
      setReq({ kind: "move", to_batch_id: "", reason: "" });
    });
  };

  const s = p?.student;
  const band: Tone = s?.readiness_band === "Placement Ready" ? "success" : s?.readiness_band === "Nearly Ready" ? "warning" : "danger";
  return (
    <RoleGuard allowedRoles={["trainer"]}>
      <AppShell pageTitle={t("trainer_batches.profile_title")}>
        <Page className="max-w-6xl">
          <Link href="/trainer/batches" className={BTN_SOFT}><ArrowLeft className="h-4 w-4" />{t("trainer_batches.back")}</Link>
          {error && <p className="rounded-tile bg-danger-soft px-4 py-2.5 text-label text-danger" role="alert" data-testid="profile-error">{error}</p>}
          {s && p && (
            <>
              <motion.section variants={cardV} className="tr-hero relative overflow-hidden rounded-[20px] p-5 shadow-card sm:p-6" aria-labelledby="student-name">
                <div className="relative flex flex-wrap items-center gap-4">
                  <Avatar name={s.name} size={64} />
                  <div className="min-w-0 flex-1">
                    <h2 id="student-name" className="text-[26px] font-semibold tracking-[-0.03em]" data-testid="student-name">{s.name}</h2>
                    <p className="text-label opacity-80">{s.register_no} · {s.branch} · {t("trainer_batches.sem")} {s.semester} · {s.batch}</p>
                    {p.parents.length > 0 && <p className="mt-1 text-caption opacity-70">{t("trainer_batches.parents")}: {p.parents.map((x) => `${x.name} (${x.relationship})`).join(", ")}</p>}
                  </div>
                </div>
              </motion.section>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <Kpi icon={Gauge} tone={band} label={t("trainer_batches.readiness")} value={s.readiness_score ?? "—"} note={s.readiness_band} />
                <Kpi icon={CalendarCheck} tone="success" label={t("trainer_batches.attendance")} value={s.attendance_pct == null ? "No marks" : `${s.attendance_pct}%`} />
                <Kpi icon={Code2} tone="info" label={t("trainer_batches.problems")} value={s.problems_solved} />
              </div>

              <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
                <FyCard labelledBy="notes-h" testId="notes-section">
                  <SectionHead icon={Lock} id="notes-h" title={t("trainer_batches.notes")} sub={t("trainer_batches.notes_private")} />
                  <form onSubmit={addNote} className="mt-4 flex flex-wrap gap-2">
                    <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} placeholder={t("trainer_batches.note_placeholder")} aria-label={t("trainer_batches.note_placeholder")} data-testid="note-text"
                      className={cn(FIELD, "min-w-[220px] flex-1")} />
                    <button type="submit" disabled={busy || !note.trim()} data-testid="note-save" className={BTN}><Plus className="h-4 w-4" />{t("trainer_batches.add_note")}</button>
                  </form>
                  <ul className="mt-4 grid gap-2 text-label">
                    {p.notes.length === 0 && <li><Empty icon={StickyNote} title="No notes yet." /></li>}
                    {p.notes.map((n) => (
                      <li key={n.id} className="flex justify-between gap-3 rounded-[14px] bg-surface-2 p-3" data-testid="note-row">
                        <div className="min-w-0"><div className="whitespace-pre-wrap text-ink">{n.text}</div><div className="mt-1 text-caption text-muted">{n.author} · {n.at.slice(0, 16).replace("T", " ")}</div></div>
                        {n.mine && <button type="button" onClick={() => run(async () => { await fetchApi(`/trainer/notes/${n.id}`, { method: "DELETE" }); })}
                          className="tr-focus flex-none self-start rounded-full px-2.5 py-1 text-caption font-semibold text-danger hover:bg-danger-soft" data-testid="note-delete">{t("trainer_batches.delete")}</button>}
                      </li>
                    ))}
                  </ul>
                </FyCard>

                <FyCard labelledBy="roster-change-h" testId="roster-request-section" className="self-start">
                  <SectionHead icon={Shuffle} id="roster-change-h" title={t("trainer_batches.roster_change")} />
                  {p.open_roster_request ? (
                    <p className="mt-4"><Pill tone="warning" testId="request-pending">{t("trainer_batches.request_pending")}</Pill></p>
                  ) : (
                    <form onSubmit={requestChange} className="mt-4 grid gap-2.5" data-testid="roster-request-form">
                      <div className="grid grid-cols-2 gap-2.5">
                        <select value={req.kind} onChange={(e) => setReq({ ...req, kind: e.target.value })} data-testid="request-kind" aria-label={t("trainer_batches.change")} className={cn(FIELD, req.kind !== "move" && "col-span-2")}>
                          <option value="move">{t("trainer_batches.kind_move")}</option>
                          <option value="remove">{t("trainer_batches.kind_remove")}</option>
                        </select>
                        {req.kind === "move" && (
                          <select value={req.to_batch_id} onChange={(e) => setReq({ ...req, to_batch_id: e.target.value })} data-testid="request-target" aria-label={t("trainer_batches.to_batch")} className={FIELD}>
                            {p.move_targets.map((b) => <option key={b.id} value={b.id}>{b.short_name}</option>)}
                          </select>
                        )}
                      </div>
                      <input value={req.reason} onChange={(e) => setReq({ ...req, reason: e.target.value })} placeholder={t("trainer_batches.reason")} aria-label={t("trainer_batches.reason")} data-testid="request-reason" className={FIELD} />
                      <button type="submit" disabled={busy} data-testid="request-send" className={cn(BTN, "justify-self-start")}><Send className="h-4 w-4" />{t("trainer_batches.send_request")}</button>
                    </form>
                  )}
                  <p className="mt-3 text-caption text-muted">{t("trainer_batches.request_help")}</p>
                </FyCard>
              </div>
            </>
          )}
        </Page>
      </AppShell>
    </RoleGuard>
  );
}
