"use client";

/** College settings · student profile change requests (link L44): approve, or reject with a reason. */
import React, { useCallback, useEffect, useState } from "react";
import { UserCog } from "lucide-react";
import { Badge, Button, Input } from "@/components/ui";
import { useLanguage } from "@/lib/LanguageContext";
import { ApiError, fetchApi } from "@/lib/api";

interface Item { id: string; field: "email" | "college_name" | "department"; current_value: string | null; requested_value: string; reason: string | null;
  status: "pending" | "approved" | "rejected" | "cancelled"; decision_note: string | null; student_name: string; register_no: string; created_at: string }

const TONE = { pending: "warning", approved: "success", rejected: "danger", cancelled: "neutral" } as const;

export function ProfileRequests({ collegeId }: { collegeId: string }) {
  const { t } = useLanguage();
  const [items, setItems] = useState<Item[]>([]);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [busy, setBusy] = useState(false);
  const path = `/admin/colleges/${encodeURIComponent(collegeId)}/profile-requests`;

  const load = useCallback(async () => {
    try { setItems((await fetchApi<{ items: Item[] }>(path)).items); }
    catch (e) { setError(e instanceof ApiError ? e.detail : t("profile.load_failed")); }
  }, [path, t]);
  useEffect(() => { load(); }, [load]);

  const decide = async (r: Item, action: "approve" | "reject") => {
    const note = (notes[r.id] || "").trim();
    if (action === "reject" && !note) return setError(t("profile.err_reject_reason"));
    setBusy(true); setError(""); setInfo("");
    try {
      const out = await fetchApi<{ applied?: boolean }>(`${path}/${r.id}/${action}`, { method: "POST", body: JSON.stringify({ note: note || null }) });
      if (action === "approve") setInfo(out.applied === false ? t("profile.approved_manual") : r.field === "department" ? t("profile.approved_department") : t("profile.approved_applied"));
      await load();
    } catch (e) { setError(e instanceof ApiError ? e.detail : t("profile.save_failed")); }
    finally { setBusy(false); }
  };

  return (
    <section id="profile-requests" className="bg-white rounded-card border border-line p-4 space-y-3" data-testid="profile-requests-section">
      <h2 className="text-sm font-semibold text-ink flex items-center gap-2"><UserCog className="w-4 h-4 text-brand" />{t("profile.college_title")}</h2>
      <p className="text-caption text-muted">Verify requested changes against the student's recorded affiliation.</p>
      {error && <p className="text-xs text-danger" role="alert">{error}</p>}
      {info && <p className="text-xs text-success font-medium" data-testid="profile-request-info">{info}</p>}
      <ul className="divide-y divide-line-soft text-xs">
        {items.length === 0 && <li className="py-2 text-muted">{t("profile.none")}</li>}
        {items.map((r) => (
          <li key={r.id} className="py-2.5 space-y-2" data-testid="profile-request-row">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <span className="font-semibold">{r.student_name}</span> · {r.register_no}
                <span className="ml-2 text-muted">{t(`profile.field_${r.field}`)}: {r.current_value || "-"} → <span className="text-ink font-medium">{r.requested_value}</span></span>
                {r.reason && <div className="text-caption text-muted">{t("profile.reason")}: {r.reason}</div>}
                {r.decision_note && <div className="text-caption text-muted">{t("profile.college_reply")}: {r.decision_note}</div>}
              </div>
              <Badge tone={TONE[r.status]}>{t(`profile.status_${r.status}`)}</Badge>
            </div>
            {r.status === "pending" && (
              <div className="flex flex-wrap items-center gap-2">
                <Input className="h-8 max-w-sm" placeholder={t("profile.note_placeholder")} value={notes[r.id] || ""} maxLength={500}
                  onChange={(e) => setNotes({ ...notes, [r.id]: e.target.value })} data-testid="profile-request-note" />
                <Button size="sm" disabled={busy} onClick={() => decide(r, "approve")} data-testid="profile-request-approve">{t("profile.approve")}</Button>
                <Button size="sm" variant="secondary" disabled={busy} onClick={() => decide(r, "reject")} data-testid="profile-request-reject">{t("profile.reject")}</Button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
