"use client";

/** Screen 41 · IREP announcements to students and parents (L30). */
import React, { useCallback, useEffect, useState } from "react";
import { AppShell } from "@/components/AppShell";
import { RoleGuard } from "@/components/RoleGuard";
import { useLanguage } from "@/lib/LanguageContext";
import { ApiError } from "@/lib/api";
import { useCollegeAdmin } from "@/lib/useCollegeAdmin";
interface Announcement { id: string; title: string; audience: string; batches: string[] | "all"; status: string; recipients: number; delivered: number; at: string | null }

export default function CollegeMessagesPage() {
  const { fetchApi } = useCollegeAdmin();
  const { t } = useLanguage();
  const [items, setItems] = useState<Announcement[]>([]);
  const [batches, setBatches] = useState<{ id: string; name: string }[]>([]);
  const [form, setForm] = useState({ title: "", body: "", title_ta: "", body_ta: "", audience: "both", batch: "" });
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");

  const loadAnn = useCallback(async () => {
    const r = await fetchApi<{ announcements: Announcement[]; batches: { id: string; name: string }[] }>("/college/announcements");
    setItems(r.announcements);
    setBatches(r.batches);
  }, [fetchApi]);

  useEffect(() => {
    loadAnn().catch(() => setError(t("cmsg.load_failed")));
    const id = setInterval(() => loadAnn().catch(() => undefined), 5000);       // delivery progress
    return () => clearInterval(id);
  }, [fetchApi, loadAnn, t]);

  const announce = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setMsg("");
    if (form.title.trim().length < 3 || form.body.trim().length < 3) return setError(t("cmsg.err_fields"));
    try {
      const r = await fetchApi<Announcement>("/college/announcements", { method: "POST", body: JSON.stringify({
        title: form.title, body: form.body, title_ta: form.title_ta || null, body_ta: form.body_ta || null, audience: form.audience,
        batch_ids: form.batch ? [form.batch] : null }) });
      setMsg(`${t("cmsg.sending_to")} ${r.recipients}`);
      setForm({ title: "", body: "", title_ta: "", body_ta: "", audience: "both", batch: "" });
      await loadAnn();
    } catch (err) { setError(err instanceof ApiError ? String(err.detail) : t("cmsg.save_failed")); }
  };

  const cls = "w-full px-2.5 py-1.5 bg-surface-2 border border-line rounded-tile text-xs";
  return (
    <RoleGuard allowedRoles={["admin"]}>
      <AppShell pageTitle="Announcements">
        <div className="space-y-6 max-w-6xl">
          {msg && <p className="text-xs text-success font-semibold" role="status" data-testid="cmsg-msg">{msg}</p>}
          {error && <p className="text-xs text-red-600" role="alert" data-testid="cmsg-error">{error}</p>}

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              <form onSubmit={announce} noValidate className="bg-white rounded-card border border-line p-3 space-y-2" data-testid="ann-form">
                <p className="text-caption text-muted">{t("cmsg.ann_help")}</p>
                <input className={cls} placeholder={t("cmsg.title_en")} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} data-testid="ann-title" />
                <input className={cls} placeholder={t("cmsg.title_ta")} value={form.title_ta} onChange={(e) => setForm({ ...form, title_ta: e.target.value })} />
                <textarea className={cls} rows={3} placeholder={t("cmsg.body_en")} value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} data-testid="ann-body" />
                <textarea className={cls} rows={3} placeholder={t("cmsg.body_ta")} value={form.body_ta} onChange={(e) => setForm({ ...form, body_ta: e.target.value })} />
                <div className="grid grid-cols-2 gap-2">
                  <select className={cls} value={form.audience} onChange={(e) => setForm({ ...form, audience: e.target.value })} aria-label={t("cmsg.audience")} data-testid="ann-audience">
                    {["both", "students", "parents"].map((a) => <option key={a} value={a}>{t(`cmsg.aud_${a}`)}</option>)}
                  </select>
                  <select className={cls} value={form.batch} onChange={(e) => setForm({ ...form, batch: e.target.value })} aria-label={t("cmsg.batch")} data-testid="ann-batch">
                    <option value="">{t("cmsg.whole_college")}</option>
                    {batches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                  </select>
                </div>
                <button type="submit" className="w-full px-3 py-2 bg-brand text-white text-xs font-semibold rounded-tile" data-testid="ann-send">{t("cmsg.post")}</button>
              </form>
              <ul className="space-y-2" data-testid="ann-list">
                {items.map((a) => (
                  <li key={a.id} className="bg-white rounded-card border border-line p-3 text-xs" data-testid="ann-row">
                    <div className="font-semibold text-ink">{a.title}</div>
                    <div className="text-muted">{t(`cmsg.aud_${a.audience}`)} · {a.batches === "all" ? t("cmsg.whole_college") : a.batches.join(", ")}</div>
                    <div className="mt-1 flex items-center gap-2">
                      <div className="flex-1 h-1.5 bg-line-soft rounded-full overflow-hidden"><div className="h-full bg-teal" style={{ width: `${a.recipients ? Math.round(100 * a.delivered / a.recipients) : 100}%` }} /></div>
                      <span data-testid="ann-delivery">{a.delivered}/{a.recipients}</span>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
        </div>
      </AppShell>
    </RoleGuard>
  );
}
