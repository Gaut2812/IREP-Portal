"use client";

/** Trainer · Live classroom hub: classes live now, coming up (start or rejoin), and recent ones (attendance and
 *  recording). The sidebar used to open one fixed class, so an ended class left no way back in. */
import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { AppShell } from "@/components/AppShell";
import { RoleGuard } from "@/components/RoleGuard";
import { useLanguage } from "@/lib/LanguageContext";
import { ApiError, fetchApi } from "@/lib/api";
import { motion } from "motion/react";
import { CalendarClock, ClipboardCheck, Clock, History, Play, Radio, Video } from "lucide-react";
import { BTN, BTN_GHOST, BTN_SOFT, Empty, FyCard, Kpi, Page, Pill, SectionHead, cardV, rowV, type Tone } from "@/components/trainer/fernly";
import { TR, fmt } from "@/components/trainer/copy";
import { clock, dayLabel, instantOf, useTrainerTimeZone, zoneShort } from "@/components/trainer/timezone";

interface Row {
  id: string; title: string; batch: string | null; starts_at: string; ends_at: string; room: string | null; type: string;
  state: "live" | "not_started" | "ended" | "missed_start" | "cancelled"; can_start: boolean; present: number; marked: number; recording_id: string | null;
}

const STATE_TONE: Record<Row["state"], Tone> = { live: "danger", not_started: "info", ended: "success", missed_start: "warning", cancelled: "warning" };

export default function TrainerLiveHub() {
  const { t } = useLanguage();
  const { tz } = useTrainerTimeZone();
  const [data, setData] = useState<{ live: Row[]; upcoming: Row[]; past: Row[] } | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try { setData(await fetchApi("/trainer/live/sessions")); } catch (e) { setError(e instanceof ApiError ? e.detail : t("live_hub.load_failed")); }
  }, [t]);
  useEffect(() => { load(); const id = setInterval(load, 30000); return () => clearInterval(id); }, [load]);

  const when = (r: Row) => {
    const s = instantOf(r.starts_at), e = instantOf(r.ends_at);
    return `${dayLabel(s, tz)} · ${clock(s, tz)}–${clock(e, tz)}`;
  };

  const actions = (r: Row) => (
    <>
      {r.state === "live" && <Link href={`/live/${r.id}`} className="tr-focus inline-flex h-10 items-center gap-2 whitespace-nowrap rounded-full bg-danger px-4 text-label font-semibold text-white" data-testid="hub-rejoin"><Radio className="h-4 w-4" />{t("live_hub.rejoin")}</Link>}
      {r.state === "not_started" && (r.can_start
        ? <Link href={`/live/${r.id}`} className={BTN} data-testid="hub-start"><Play className="h-4 w-4" />{t("live_hub.start")}</Link>
        : <Link href={`/live/${r.id}`} className={BTN_GHOST} data-testid="hub-open">{t("live_hub.open")}</Link>)}
      {(r.state === "ended" || r.state === "missed_start") && (
        <Link href="/trainer/attendance" className={BTN_SOFT} data-testid="hub-attendance"><ClipboardCheck className="h-4 w-4" />{t("live_hub.attendance")}</Link>
      )}
    </>
  );

  const row = (r: Row, i: number) => {
    const s = instantOf(r.starts_at);
    return (
      <motion.li key={r.id} custom={i} variants={rowV} data-testid={`hub-${r.id}`}
        className="grid grid-cols-[52px_minmax(0,1fr)] items-center gap-3 rounded-[16px] bg-surface-2 p-3 sm:grid-cols-[52px_minmax(0,1fr)_auto]">
        <span className="grid h-[52px] w-[52px] place-items-center content-center rounded-[14px] bg-surface leading-none">
          <span className="text-[17px] font-semibold">{dayLabel(s, tz).split(" ")[1]}</span>
          <span className="mt-0.5 text-caption font-semibold text-muted">{dayLabel(s, tz).split(" ")[2]}</span>
        </span>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="truncate text-body font-semibold text-ink">{r.title}</span>
            <Pill tone={STATE_TONE[r.state]} testId="hub-state">{t(`live_hub.state_${r.state}`)}</Pill>
            {r.recording_id && <Pill tone="violet"><Video className="h-3 w-3" />{t("live_hub.recorded")}</Pill>}
          </div>
          <div className="mt-0.5 flex flex-wrap gap-x-2 text-caption text-muted">
            <span className="inline-flex items-center gap-1"><Clock className="h-3 w-3" />{when(r)}</span>
            {r.batch && <span>{r.batch}</span>}{r.room && <span>· {r.room}</span>}
            {r.marked > 0 && <span>· {t("live_hub.present").replace("{p}", String(r.present)).replace("{n}", String(r.marked))}</span>}
          </div>
        </div>
        <div className="col-span-2 flex flex-wrap items-center gap-2 sm:col-span-1 sm:justify-end">{actions(r)}</div>
      </motion.li>
    );
  };

  const hero = data?.live[0] ?? data?.upcoming[0];
  const heroLive = !!data?.live.length;

  return (
    <RoleGuard allowedRoles={["trainer"]}>
      <AppShell pageTitle={t("live_hub.title")} pageSubtitle={t("live_hub.subtitle")}>
        <Page testId="live-hub">
          {error && <p className="rounded-tile bg-danger-soft px-4 py-2.5 text-label text-danger" role="alert">{error}</p>}
          {data && (
            <div className="grid gap-4 xl:grid-cols-[360px_minmax(0,1fr)]">
              <div className="space-y-4">
                <motion.section variants={cardV} aria-labelledby="hub-hero-h" className="tr-swirl flex min-h-[230px] flex-col rounded-[20px] p-5 shadow-card">
                  <div className="flex items-center justify-between gap-3">
                    <h2 id="hub-hero-h" className="text-[18px] font-medium tracking-[-0.02em]">{heroLive ? t("live_hub.live_now") : hero ? TR.up_next : t("live_hub.none_upcoming")}</h2>
                    <span className="grid h-[26px] w-[26px] place-items-center rounded-full bg-[var(--tr-mint)] text-[var(--tr-950)]"><Radio className="h-[14px] w-[14px]" /></span>
                  </div>
                  {hero ? (
                    <div className="mt-auto pt-4">
                      <p className="text-[36px] font-semibold leading-none tracking-[-0.03em]">{clock(instantOf(hero.starts_at), tz)}</p>
                      <p className="mt-2 truncate text-[15px] font-medium">{hero.title}</p>
                      <p className="text-caption text-[var(--tr-mint-soft)]">{dayLabel(instantOf(hero.starts_at), tz)}{hero.batch ? ` · ${hero.batch}` : ""}</p>
                      <Link href={`/live/${hero.id}`} className="mt-4 block rounded-full bg-[var(--tr-mint)] p-2.5 text-center text-label font-semibold text-[var(--tr-950)] transition-colors hover:bg-[var(--tr-400)]">
                        {heroLive ? t("live_hub.rejoin") : hero.can_start ? t("live_hub.start") : t("live_hub.open")}
                      </Link>
                    </div>
                  ) : <p className="mt-auto pt-4 text-body text-[var(--tr-mint-soft)]">{TR.no_more_body}</p>}
                </motion.section>
                <div className="grid grid-cols-3 gap-3 xl:grid-cols-1">
                  <Kpi icon={Radio} tone="danger" label={t("live_hub.live_now")} value={data.live.length} />
                  <Kpi icon={CalendarClock} tone="info" label={t("live_hub.upcoming")} value={data.upcoming.length} />
                  <Kpi icon={ClipboardCheck} tone="success" label={t("live_hub.past")} value={data.past.length} />
                </div>
              </div>

              <div className="min-w-0 space-y-4">
                {data.live.length > 0 && (
                  <FyCard labelledBy="hub-live-h">
                    <SectionHead icon={Radio} id="hub-live-h" title={t("live_hub.live_now")} />
                    <ul className="mt-4 grid gap-2">{data.live.map(row)}</ul>
                  </FyCard>
                )}
                <FyCard labelledBy="hub-up-h">
                  <SectionHead icon={CalendarClock} id="hub-up-h" title={t("live_hub.upcoming")} sub={fmt(TR.tz_times_in, { zone: zoneShort(tz) })}
                    actions={<Link href="/trainer/schedule" className={BTN_SOFT}>{TR.open_schedule}</Link>} />
                  {data.upcoming.length === 0 ? <Empty icon={CalendarClock} title={t("live_hub.none_upcoming")} /> : <ul className="mt-4 grid gap-2" data-testid="hub-upcoming">{data.upcoming.map(row)}</ul>}
                </FyCard>
                <FyCard labelledBy="hub-past-h">
                  <SectionHead icon={History} id="hub-past-h" title={t("live_hub.past")} />
                  {data.past.length === 0 ? <Empty icon={History} title={t("live_hub.none_past")} /> : <ul className="mt-4 grid gap-2" data-testid="hub-past">{data.past.map(row)}</ul>}
                </FyCard>
              </div>
            </div>
          )}
        </Page>
      </AppShell>
    </RoleGuard>
  );
}
