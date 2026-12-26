"use client";

/** Screen 21 · Reports (trainer): monthly cards; approval releases a card to the parent (L22, release rule §5.1.1). */
import React, { useCallback, useEffect, useState } from "react";
import { AppShell } from "@/components/AppShell";
import { RoleGuard } from "@/components/RoleGuard";
import { useLanguage } from "@/lib/LanguageContext";
import { ApiError, fetchApi } from "@/lib/api";
import { motion } from "motion/react";
import { CalendarRange, CheckCheck, CheckCircle2, FilePen, FilePlus2, FileText, Send, Users } from "lucide-react";
import { cn } from "@/lib/cn";
import { AREA, Avatar, BTN, BTN_GHOST, BTN_SOFT, E_OUT, Empty, FIELD, FyCard, Kpi, Page, Pill, SectionHead, type Tone } from "@/components/trainer/fernly";

interface Row { student_id: string; name: string; batch: string | null; card_id: string | null; status: string; ready: boolean }
interface Card {
  id: string; name: string | null; month_label: string; status: string; missing: string[];
  rows: { area: string; prev: string; curr: string; status: string; color: string }[];
  trainer_remark_en: string | null; trainer_remark_ta: string | null; how_to_help_en: string | null; how_to_help_ta: string | null;
}
// English only: the API translates both into Tamil for parents (no separate Tamil boxes)
const FIELDS = ["trainer_remark_en", "how_to_help_en"] as const;

function thisMonth() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

export default function TrainerReportsPage() {
  const { t, language } = useLanguage();
  const [month, setMonth] = useState(thisMonth());
  const [data, setData] = useState<{ month_label: string; students: Row[]; counts: Record<string, number> } | null>(null);
  const [card, setCard] = useState<Card | null>(null);
  const [form, setForm] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setData(await fetchApi(`/trainer/reports?month=${month}&lang=${language}`));
    } catch (e) {
      setError(e instanceof ApiError ? e.detail : t("reports.load_failed"));
    }
  }, [month, language, t]);

  useEffect(() => { load(); }, [load]);

  const openCard = async (id: string) => {
    const c = await fetchApi<Card>(`/trainer/reports/${id}?lang=${language}`);
    setCard(c);
    setForm(Object.fromEntries(FIELDS.map((f) => [f, c[f] || ""])));
    setMsg("");
    setError("");
  };

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError("");
    setMsg("");
    try { await fn(); } catch (e) { setError(e instanceof ApiError ? e.detail : t("reports.save_failed")); } finally { setBusy(false); }
  };

  const generate = () => run(async () => {
    const r = await fetchApi<{ created: number }>("/trainer/reports/generate", { method: "POST", body: JSON.stringify({ month }) });
    setMsg(`${t("reports.drafts_made")} ${r.created}`);
    await load();
  });

  const save = (approve: boolean) => card && run(async () => {
    await fetchApi(`/trainer/reports/${card.id}`, { method: "PUT", body: JSON.stringify(form) });
    if (approve) {
      await fetchApi(`/trainer/reports/${card.id}/approve`, { method: "POST" });
      setMsg(t("reports.released"));
    } else {
      setMsg(t("reports.saved"));
    }
    await Promise.all([openCard(card.id), load()]);
  });

  const approveReady = () => data && run(async () => {
    const ids = data.students.filter((s) => s.ready && s.card_id).map((s) => s.card_id as string);
    if (!ids.length) return setMsg(t("reports.none_ready"));
    const r = await fetchApi<{ released: string[] }>("/trainer/reports/approve", { method: "POST", body: JSON.stringify({ card_ids: ids }) });
    setMsg(`${t("reports.released_n")} ${r.released.length}`);
    await load();
  });

  const chip: Record<string, Tone> = { none: "muted", draft: "warning", approved: "success", sent: "success" };

  return (
    <RoleGuard allowedRoles={["trainer"]}>
      <AppShell pageTitle={t("reports.trainer_title")}>
        <Page>
          <FyCard label={t("reports.month")}>
            <div className="flex flex-wrap items-center gap-2.5">
              <input type="month" value={month} onChange={(e) => { setMonth(e.target.value); setCard(null); }} aria-label={t("reports.month")} data-testid="report-month"
                className={cn(FIELD, "w-44")} />
              <button type="button" disabled={busy} onClick={generate} data-testid="generate-drafts" className={BTN}>
                <FilePlus2 className="h-4 w-4" />{t("reports.generate")}
              </button>
              <button type="button" disabled={busy} onClick={approveReady} data-testid="approve-ready" className={BTN_GHOST}><CheckCheck className="h-4 w-4" />{t("reports.approve_ready")}</button>
              {msg && <p className="rounded-full bg-success-soft px-3 py-1.5 text-label font-semibold text-success" role="status" data-testid="report-msg">{msg}</p>}
              {error && <p className="rounded-full bg-danger-soft px-3 py-1.5 text-label text-danger" role="alert" data-testid="report-error">{error}</p>}
            </div>
          </FyCard>
          {data && (
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Kpi icon={CalendarRange} label={t("reports.month")} value={data.month_label} />
              <Kpi icon={Users} tone="info" label="Students" value={data.students.length} />
              <Kpi icon={FilePen} tone="warning" label={t("reports.drafts")} value={data.counts.draft} />
              <Kpi icon={Send} tone="success" label={t("reports.released_count")} value={data.counts.approved + data.counts.sent} />
            </div>
          )}
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-[400px_minmax(0,1fr)]">
            <FyCard label="Students" className="self-start">
              <ul className="tr-scroll grid max-h-[70vh] gap-1.5 overflow-y-auto pr-1" data-testid="card-list">
                {data?.students.map((s) => {
                  const on = card?.id === s.card_id;
                  return (
                    <li key={s.student_id}>
                      <button type="button" disabled={!s.card_id} onClick={() => s.card_id && openCard(s.card_id)} data-testid="card-row" aria-pressed={on}
                        className={cn("tr-focus flex w-full items-center gap-3 rounded-[14px] p-2.5 text-left transition-colors disabled:cursor-default",
                          on ? "bg-[var(--tr-soft)] shadow-[inset_0_0_0_2px_var(--tr-600)]" : "bg-surface-2 enabled:hover:bg-[var(--tr-soft)]")}>
                        <Avatar name={s.name} size={34} />
                        <span className="min-w-0 flex-1"><span className="block truncate text-label font-semibold">{s.name}</span><span className="block text-caption text-muted">{s.batch}</span></span>
                        <Pill tone={chip[s.status] ?? "muted"}>{t(`reports.status_${s.status}`)}</Pill>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </FyCard>
            {card ? (
              <motion.section key={card.id} initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.45, ease: E_OUT }}
                className="h-fit space-y-4 rounded-[20px] bg-surface p-5 shadow-card" data-testid="card-editor" aria-labelledby="card-editor-h">
                <SectionHead icon={FileText} id="card-editor-h" title={`${card.name} · ${card.month_label}`}
                  actions={<Pill tone={chip[card.status] ?? "muted"}>{t(`reports.status_${card.status}`)}</Pill>} />
                <div className="overflow-x-auto">
                  <table className="w-full text-label">
                    <thead><tr className="border-b border-line text-left text-muted"><th className="py-2 pr-3 font-medium">{t("reports.area")}</th><th className="py-2 pr-3 font-medium">{t("reports.last_month")}</th><th className="py-2 pr-3 font-medium">{t("reports.this_month")}</th><th className="py-2 font-medium">{t("reports.status")}</th></tr></thead>
                    <tbody>
                      {card.rows.map((r) => (
                        <tr key={r.area} className="border-b border-line-soft last:border-0"><td className="py-2 pr-3 font-semibold">{r.area}</td><td className="py-2 pr-3 text-ink-soft">{r.prev}</td><td className="py-2 pr-3">{r.curr}</td>
                          <td className="py-2"><Pill tone={r.color === "green" ? "success" : "warning"}>{r.status}</Pill></td></tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  {FIELDS.map((f) => (
                    <label key={f} className="grid gap-1.5 text-label font-medium text-ink-soft">{t(`reports.${f}`)}
                      <textarea rows={4} className={AREA} value={form[f] || ""} disabled={card.status !== "draft"} data-testid={`field-${f}`}
                        onChange={(e) => setForm({ ...form, [f]: e.target.value })} />
                    </label>
                  ))}
                </div>
                <p className="text-caption text-muted" data-testid="tamil-auto-note">{t("reports.tamil_auto")}</p>
                {card.status === "draft" ? (
                  <div className="flex flex-wrap gap-2">
                    <button type="button" disabled={busy} onClick={() => save(false)} data-testid="card-save" className={BTN_SOFT}>{t("reports.save_draft")}</button>
                    <button type="button" disabled={busy} onClick={() => save(true)} data-testid="card-approve"
                      className="tr-focus inline-flex h-10 items-center gap-2 rounded-full bg-success px-4 text-label font-semibold text-white disabled:opacity-50">
                      <CheckCircle2 className="h-4 w-4" />{t("reports.approve")}
                    </button>
                  </div>
                ) : <p className="inline-flex items-center gap-1.5 text-label font-semibold text-success" data-testid="card-released"><CheckCircle2 className="h-4 w-4" />{t("reports.released_note")}</p>}
              </motion.section>
            ) : (
              <FyCard className="hidden h-fit xl:block"><Empty icon={FileText} title="Select a student" body="Open a monthly card to edit the remarks, then save or release it to the parent." /></FyCard>
            )}
          </div>
        </Page>
      </AppShell>
    </RoleGuard>
  );
}
