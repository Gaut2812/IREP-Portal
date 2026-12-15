"use client";

/** Screen 04 · student profile for trainers: private notes. */
import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { RoleGuard } from "@/components/RoleGuard";
import { useLanguage } from "@/lib/LanguageContext";
import { ApiError, fetchApi } from "@/lib/api";
import { ArrowLeft, Lock } from "lucide-react";

interface Profile {
  student: { id: string; name: string; register_no: string; branch: string; semester: number; batch: string; batch_id: string; readiness_score: number; readiness_band: string; attendance_pct: number; problems_solved: number };
  parents: { name: string; relationship: string }[];
  notes: { id: string; text: string; author: string; mine: boolean; at: string }[];
}

export default function TrainerStudentPage() {
  const { t } = useLanguage();
  const { studentId } = useParams<{ studentId: string }>();
  const [p, setP] = useState<Profile | null>(null);
  const [note, setNote] = useState("");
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

  const s = p?.student;
  return (
    <RoleGuard allowedRoles={["trainer"]}>
      <AppShell pageTitle={t("trainer_batches.profile_title")}>
        <div className="space-y-6 max-w-5xl">
          <Link href="/trainer/batches" className="inline-flex items-center gap-1 text-xs text-brand font-semibold"><ArrowLeft className="w-3.5 h-3.5" />{t("trainer_batches.back")}</Link>
          {error && <p className="text-xs text-red-600" role="alert" data-testid="profile-error">{error}</p>}
          {s && p && (
            <>
              <div className="bg-white rounded-card border border-line p-4">
                <h2 className="text-lg font-semibold text-ink" data-testid="student-name">{s.name}</h2>
                <p className="text-xs text-muted">{s.register_no} · {s.branch} · {t("trainer_batches.sem")} {s.semester} · {s.batch}</p>
                <div className="grid grid-cols-3 gap-2 mt-3 text-xs">
                  <div><div className="text-muted">{t("trainer_batches.readiness")}</div><div className="font-semibold text-base">{s.readiness_score}</div><div>{s.readiness_band}</div></div>
                  <div><div className="text-muted">{t("trainer_batches.attendance")}</div><div className="font-semibold text-base">{s.attendance_pct}%</div></div>
                  <div><div className="text-muted">{t("trainer_batches.problems")}</div><div className="font-semibold text-base">{s.problems_solved}</div></div>
                </div>
                {p.parents.length > 0 && <p className="text-caption text-muted mt-2">{t("trainer_batches.parents")}: {p.parents.map((x) => `${x.name} (${x.relationship})`).join(", ")}</p>}
              </div>

              <section className="bg-white rounded-card border border-line p-4 space-y-2" data-testid="notes-section">
                <h3 className="text-sm font-semibold text-ink flex items-center gap-2"><Lock className="w-4 h-4 text-brand" />{t("trainer_batches.notes")}</h3>
                <p className="text-caption text-muted">{t("trainer_batches.notes_private")}</p>
                <form onSubmit={addNote} className="flex gap-2">
                  <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} placeholder={t("trainer_batches.note_placeholder")} data-testid="note-text"
                    className="flex-1 px-2.5 py-1.5 border border-line rounded-tile text-xs" />
                  <button type="submit" disabled={busy || !note.trim()} data-testid="note-save" className="px-3 py-1.5 bg-brand text-white text-xs font-semibold rounded-tile disabled:opacity-50">{t("trainer_batches.add_note")}</button>
                </form>
                <ul className="space-y-1.5 text-xs">
                  {p.notes.map((n) => (
                    <li key={n.id} className="border border-line-soft rounded-tile p-2 flex justify-between gap-2" data-testid="note-row">
                      <div><div>{n.text}</div><div className="text-caption text-muted">{n.author} · {n.at.slice(0, 16).replace("T", " ")}</div></div>
                      {n.mine && <button type="button" onClick={() => run(async () => { await fetchApi(`/trainer/notes/${n.id}`, { method: "DELETE" }); })}
                        className="text-caption text-danger font-semibold" data-testid="note-delete">{t("trainer_batches.delete")}</button>}
                    </li>
                  ))}
                </ul>
              </section>


            </>
          )}
        </div>
      </AppShell>
    </RoleGuard>
  );
}
