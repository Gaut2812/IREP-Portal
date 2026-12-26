"use client";

/** Screen 43 · Approvals (trainer): one queue for leave, Cyber Range access and certificate proofs (links L08, L09, L10). */
import React, { useCallback, useEffect, useState } from "react";
import { AppShell } from "@/components/AppShell";
import { RoleGuard } from "@/components/RoleGuard";
import { useLanguage } from "@/lib/LanguageContext";
import { ApiError, fetchApi, fetchBlob } from "@/lib/api";
import { motion } from "motion/react";
import { Award, CalendarDays, Check, CheckCircle2, FileSearch, ShieldAlert, X } from "lucide-react";
import { cn } from "@/lib/cn";
import { BTN, BTN_DANGER, BTN_GHOST, BTN_SOFT, Empty, FIELD, FyCard, Page, Pill, rowV, toneClass, type Tone } from "@/components/trainer/fernly";

interface Item {
  type: "leave" | "lab_access" | "certificate"; id: string; student_id: string; student_name: string; batch: string; status: string;
  detail: { start_date?: string; end_date?: string; reason?: string; requested_by?: string; lab_name?: string; aup_accepted?: boolean; title?: string; issuer?: string; issued_on?: string | null; credential_id?: string | null };
  decision_note: string | null; requested_at: string | null;
}

export default function ApprovalsPage() {
  const { t } = useLanguage();
  const [status, setStatus] = useState("pending");
  const [items, setItems] = useState<Item[] | null>(null);
  const [denying, setDenying] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setItems((await fetchApi<{ items: Item[] }>(`/trainer/approvals?status=${status}`)).items);
      setError("");
    } catch (e) {
      setError(e instanceof ApiError ? e.detail : t("approvals.load_failed"));
    }
  }, [status, t]);

  useEffect(() => { load(); }, [load]);

  const decide = async (it: Item, decision: "approve" | "deny") => {
    if (decision === "deny" && note.trim().length < 3) return setError(t("approvals.err_note"));
    setBusy(true);
    setError("");
    try {
      const url = it.type === "leave" ? `/trainer/approvals/leave/${it.id}` : it.type === "certificate" ? `/trainer/approvals/certificates/${it.id}` : `/trainer/approvals/labs/${it.id}`;
      const body = it.type === "lab_access" ? { decision, reason: note.trim() || null } : { decision, note: note.trim() || null };
      await fetchApi(url, { method: "POST", body: JSON.stringify(body) });
      setDenying(null);
      setNote("");
      await load();
    } catch (e) {
      setError(e instanceof ApiError ? e.detail : t("approvals.save_failed"));
    } finally {
      setBusy(false);
    }
  };

  const viewProof = async (it: Item) => {
    try { window.open(URL.createObjectURL(await fetchBlob(`/trainer/certificates/${it.id}/proof`)), "_blank", "noopener"); }
    catch { setError(t("approvals.load_failed")); }
  };

  const TYPE: Record<Item["type"], { icon: typeof CalendarDays; tone: Tone }> = {
    leave: { icon: CalendarDays, tone: "info" },
    certificate: { icon: Award, tone: "success" },
    lab_access: { icon: ShieldAlert, tone: "warning" },
  };
  const statusTone = (st: string): Tone => (st === "approved" ? "success" : st === "denied" || st === "rejected" ? "danger" : "warning");

  return (
    <RoleGuard allowedRoles={["trainer"]}>
      <AppShell pageTitle={t("approvals.title")}>
        <Page className="max-w-5xl">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div role="tablist" aria-label={t("approvals.title")} className="inline-flex gap-1 rounded-full bg-surface p-1 shadow-card">
              {["pending", "decided"].map((s) => {
                const on = status === s;
                return (
                  <button key={s} type="button" role="tab" aria-selected={on} onClick={() => setStatus(s)} data-testid={`tab-${s}`}
                    className={cn("tr-focus relative h-9 rounded-full px-4 text-label font-medium transition-colors", on ? "text-[var(--tr-on)]" : "text-muted hover:text-ink")}>
                    {on && <motion.span layoutId="tr-approvals-tab" aria-hidden className="tr-primary absolute inset-0 rounded-full" transition={{ type: "spring", bounce: 0, duration: 0.4 }} />}
                    <span className="relative">{t(`approvals.tab_${s}`)}</span>
                    {on && items && <span className="relative ml-1.5 rounded-full bg-[rgb(255_255_255/0.18)] px-1.5 text-caption">{items.length}</span>}
                  </button>
                );
              })}
            </div>
            <p className="max-w-xl text-label text-muted">{t("approvals.rule")}</p>
          </div>
          {error && <p className="rounded-tile bg-danger-soft px-4 py-2.5 text-label text-danger" role="alert" data-testid="approvals-error">{error}</p>}
          {items?.length === 0 && <FyCard testId="approvals-empty"><Empty icon={CheckCircle2} title={t("approvals.empty")} /></FyCard>}
          <ul className="grid gap-3">
            {items?.map((it, i) => {
              const ty = TYPE[it.type];
              const Icon = ty.icon;
              return (
                <motion.li key={`${it.type}-${it.id}`} custom={i} variants={rowV} className="rounded-[20px] bg-surface p-4 shadow-card sm:p-5" data-testid={`approval-${it.type}`}>
                  <div className="flex flex-wrap items-start gap-3.5">
                    <span aria-hidden className={cn("grid h-11 w-11 flex-none place-items-center rounded-full", toneClass(ty.tone))}><Icon className="h-5 w-5" /></span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-body font-semibold text-ink">{it.student_name}</span>
                        <span className="text-label text-muted">{it.batch}</span>
                        <Pill tone={ty.tone}>{t(`approvals.type_${it.type}`)}</Pill>
                      </div>
                      <div className="mt-1 text-label text-ink-soft">
                        {it.type === "leave" ? (
                          <>{it.detail.start_date} → {it.detail.end_date} · {it.detail.reason} · {t("approvals.by")} {it.detail.requested_by}</>
                        ) : it.type === "certificate" ? (
                          <>
                            {it.detail.title} · {it.detail.issuer}{it.detail.issued_on ? ` · ${it.detail.issued_on}` : ""}{it.detail.credential_id ? ` · ${it.detail.credential_id}` : ""}
                            <button type="button" onClick={() => viewProof(it)} data-testid="view-proof" className="tr-focus ml-2 inline-flex items-center gap-1 rounded-full px-2 font-semibold text-[var(--tr-text)] hover:bg-[var(--tr-soft)]"><FileSearch className="h-3.5 w-3.5" />{t("approvals.view_proof")}</button>
                          </>
                        ) : (
                          <>{it.detail.lab_name} · {it.detail.aup_accepted ? t("approvals.aup_yes") : t("approvals.aup_no")}</>
                        )}
                      </div>
                      {it.decision_note && <div className="mt-1 text-caption text-muted">{it.decision_note}</div>}
                    </div>
                    <Pill tone={statusTone(it.status)} testId="approval-status">{t(`approvals.status_${it.status}`)}</Pill>
                  </div>
                  {it.status === "pending" && (denying === it.id ? (
                    <div className="mt-4 flex flex-wrap gap-2 sm:pl-[58px]">
                      <input value={note} onChange={(e) => setNote(e.target.value)} placeholder={t("approvals.note")} aria-label={t("approvals.note")} data-testid="deny-note" className={cn(FIELD, "min-w-[220px] flex-1")} autoFocus />
                      <button type="button" disabled={busy} onClick={() => decide(it, "deny")} data-testid="deny-confirm" className={BTN_DANGER}>{t("approvals.deny")}</button>
                      <button type="button" onClick={() => setDenying(null)} className={BTN_SOFT}><X className="h-4 w-4" /></button>
                    </div>
                  ) : (
                    <div className="mt-4 flex flex-wrap gap-2 sm:pl-[58px]">
                      <button type="button" disabled={busy} onClick={() => decide(it, "approve")} data-testid="approve" className={BTN}><Check className="h-4 w-4" />{t("approvals.approve")}</button>
                      <button type="button" disabled={busy} onClick={() => { setDenying(it.id); setNote(""); }} data-testid="deny" className={BTN_GHOST}>{t("approvals.deny")}</button>
                    </div>
                  ))}
                </motion.li>
              );
            })}
          </ul>
        </Page>
      </AppShell>
    </RoleGuard>
  );
}
