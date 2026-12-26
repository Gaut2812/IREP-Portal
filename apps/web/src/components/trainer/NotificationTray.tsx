"use client";

/**
 * The trainer portal's bell and tray, in the template's style (Tray in fernly-project-dashboard.tsx).
 * Data and read actions come from useNotificationFeed, the same hook the standard bell uses, and it
 * keeps the bell's test ids (notification-bell, notification-unread, notification-panel,
 * notifications-see-all).
 */
import React, { useEffect, useRef } from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "motion/react";
import {
  AlertTriangle, Bell, CalendarClock, CheckCheck, CheckCircle2, FlaskConical, Inbox, Info, LifeBuoy,
  Megaphone, MessageSquare, ArrowUpRight, type LucideIcon,
} from "lucide-react";
import { useNotificationFeed, type NotificationItem } from "@/components/NotificationBell";
import { cn } from "@/lib/cn";
import { E_OUT } from "./fernly";
import { TR, fmt } from "./copy";

const KIND: Record<string, { icon: LucideIcon; tone: string }> = {
  approval: { icon: CheckCircle2, tone: "bg-success-soft text-success" },
  lab: { icon: FlaskConical, tone: "bg-violet-soft text-violet" },
  reminder: { icon: CalendarClock, tone: "bg-info-soft text-info" },
  event: { icon: CalendarClock, tone: "bg-info-soft text-info" },
  message: { icon: MessageSquare, tone: "bg-[var(--tr-soft)] text-[var(--tr-text)]" },
  broadcast: { icon: Megaphone, tone: "bg-warning-soft text-warning" },
  alert: { icon: AlertTriangle, tone: "bg-danger-soft text-danger" },
  support: { icon: LifeBuoy, tone: "bg-warning-soft text-warning" },
};
const DEFAULT_KIND = { icon: Info, tone: "bg-line-soft text-muted" };

/** "5m", "2h", "3d" from the API's UTC time (sent without an offset). */
function ago(iso?: string | null): string | null {
  if (!iso) return null;
  const ms = Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(iso) ? iso : `${iso}Z`);
  if (Number.isNaN(ms)) return null;
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 60) return "now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

export function NotificationTray() {
  const { unread, open, setOpen, items, loading, error, ref, openPanel, markAll, markOne } = useNotificationFeed(TR.notif_error);
  const bellRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); bellRef.current?.focus(); } };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, setOpen]);

  const row = (item: NotificationItem, i: number) => {
    const k = KIND[item.kind] ?? DEFAULT_KIND;
    const Icon = k.icon;
    const when = ago(item.created_at);
    const inner = (
      <span className={cn("flex w-full items-start gap-3 rounded-[14px] p-2.5 text-left transition-colors hover:bg-surface-2",
        !item.read && "bg-[var(--tr-soft)]")}>
        <span aria-hidden className={cn("grid h-9 w-9 flex-none place-items-center rounded-full", k.tone)}>
          <Icon className="h-[18px] w-[18px]" strokeWidth={1.9} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-start justify-between gap-2">
            <span className="text-label font-semibold leading-snug text-ink">{item.title}</span>
            {!item.read && <span aria-hidden className="mt-1.5 h-2 w-2 flex-none rounded-full bg-[var(--tr-600)]" />}
          </span>
          {item.body && <span className="mt-0.5 line-clamp-2 block text-caption leading-snug text-muted">{item.body}</span>}
          {when && <span className="mt-1 block text-caption text-[var(--tr-faint)]">{when}</span>}
        </span>
      </span>
    );
    return (
      <motion.li key={item.id} initial={{ opacity: 0, x: 10 }} animate={{ opacity: 1, x: 0 }}
        transition={{ delay: 0.04 + i * 0.035, duration: 0.3, ease: E_OUT }}>
        {item.link ? (
          <Link href={item.link} onClick={() => { markOne(item); setOpen(false); }} className="tr-focus block rounded-[14px]">{inner}</Link>
        ) : (
          <button type="button" onClick={() => markOne(item)} className="tr-focus block w-full rounded-[14px]">{inner}</button>
        )}
      </motion.li>
    );
  };

  return (
    <div className="relative" ref={ref}>
      <button ref={bellRef} type="button" onClick={openPanel} data-testid="notification-bell" aria-expanded={open} aria-haspopup="dialog"
        aria-label={unread ? `${TR.notif_title}, ${fmt(TR.notif_new, { n: unread })}` : TR.notif_title}
        className="tr-focus relative grid h-11 w-11 place-items-center rounded-full bg-surface text-ink transition-colors hover:bg-[var(--tr-soft)] sm:h-12 sm:w-12">
        <Bell className="h-5 w-5" strokeWidth={1.8} />
        <AnimatePresence>
          {unread > 0 && (
            <motion.span key="badge" data-testid="notification-unread" initial={{ scale: 0 }} animate={{ scale: 1 }} exit={{ scale: 0 }}
              transition={{ type: "spring", bounce: 0.4, duration: 0.4 }}
              className="absolute -right-0.5 -top-0.5 grid h-5 min-w-5 place-items-center rounded-full bg-danger px-1 text-caption font-semibold text-white shadow-[0_0_0_2px_var(--color-surface-2)]">
              {unread > 99 ? "99+" : unread}
            </motion.span>
          )}
        </AnimatePresence>
      </button>

      <AnimatePresence>
        {open && (
          <motion.div role="dialog" aria-label={TR.notif_title} data-testid="notification-panel"
            initial={{ opacity: 0, scale: 0.92, y: -8 }} animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: -4, transition: { duration: 0.15 } }}
            transition={{ type: "spring", bounce: 0, duration: 0.45 }}
            className="fixed inset-x-3 top-[76px] z-50 flex max-h-[min(560px,calc(100vh-96px))] origin-top-right flex-col rounded-[20px] bg-surface p-3 shadow-pop sm:absolute sm:inset-x-auto sm:right-[-8px] sm:top-[calc(100%+12px)] sm:w-[380px]">
            <div className="flex items-center justify-between gap-3 px-1.5 pb-2 pt-1">
              <p className="text-body font-semibold text-ink">
                {TR.notif_title}
                {unread > 0 && <span className="ml-2 rounded-full bg-[var(--tr-soft)] px-2 py-0.5 text-caption font-semibold text-[var(--tr-text)]">{fmt(TR.notif_new, { n: unread })}</span>}
              </p>
              <button type="button" onClick={markAll} disabled={unread === 0}
                className="tr-focus inline-flex items-center gap-1.5 rounded-full px-2 py-1 text-label font-semibold text-[var(--tr-text)] hover:bg-[var(--tr-soft)] disabled:opacity-40 disabled:hover:bg-transparent">
                <CheckCheck className="h-4 w-4" />{TR.notif_mark_all}
              </button>
            </div>

            <div className="tr-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain">
              {loading ? (
                <ul aria-label={TR.loading} className="grid gap-1.5 p-1">
                  {[0, 1, 2].map((i) => <li key={i} className="h-14 animate-pulse rounded-[14px] bg-surface-2" />)}
                </ul>
              ) : error ? (
                <p role="alert" className="p-3 text-label text-danger">{error}</p>
              ) : items.length === 0 ? (
                <div className="flex flex-col items-center gap-2 px-4 py-8 text-center">
                  <span className="grid h-11 w-11 place-items-center rounded-full bg-[var(--tr-soft)] text-[var(--tr-text)]"><Inbox className="h-5 w-5" /></span>
                  <p className="text-label text-muted">{TR.notif_empty}</p>
                </div>
              ) : (
                <ul className="grid gap-1">{items.map(row)}</ul>
              )}
            </div>

            <Link href="/notifications" onClick={() => setOpen(false)} data-testid="notifications-see-all"
              className="tr-focus mt-2 flex items-center justify-center gap-1.5 rounded-full bg-surface-2 px-3 py-2.5 text-label font-semibold text-ink transition-colors hover:bg-[var(--tr-soft)]">
              {TR.notif_see_all}<ArrowUpRight className="h-4 w-4" />
            </Link>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
