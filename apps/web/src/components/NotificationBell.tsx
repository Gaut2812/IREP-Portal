"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Bell, CheckCheck, Inbox } from "lucide-react";
import { fetchApi } from "@/lib/api";
import { useLanguage } from "@/lib/LanguageContext";
import { useAuth } from "@/lib/AuthContext";

export interface NotificationItem {
  id: string;
  kind: string;
  title: string;
  body?: string | null;
  link?: string | null;
  created_at?: string | null;
  read: boolean;
}

/**
 * Unread count, the recent list and the read actions behind the bell (Screen 44 lite).
 * Shared by NotificationBell and the trainer portal's tray (components/trainer/NotificationTray.tsx).
 * `ref` wraps the bell and its panel: a click outside closes the panel.
 */
export function useNotificationFeed(errorText: string) {
  const { language } = useLanguage();
  const { user, token } = useAuth();
  const pathname = usePathname();
  const [unread, setUnread] = useState(0);
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  const refreshCount = useCallback(async () => {
    try {
      const res = await fetchApi<{ unread: number }>("/notifications/unread-count");
      setUnread(res.unread);
    } catch {
      /* offline: keep the last known count */
    }
  }, []);

  useEffect(() => {
    refreshCount();
  }, [refreshCount, pathname, user?.id, token]);

  // Employer recruitment updates arrive without navigation or a WebSocket.
  useEffect(() => {
    if (!["employer", "trainer", "student"].includes(user?.role || "") || !token) return;
    const poll = () => { if (!document.hidden) void refreshCount(); };
    const timer = window.setInterval(poll, 30000);
    window.addEventListener("focus", poll);
    window.addEventListener("approvals-changed", poll);
    return () => { window.clearInterval(timer); window.removeEventListener("focus", poll); window.removeEventListener("approvals-changed", poll); };
  }, [user?.role, user?.id, token, refreshCount]);

  // a different signed-in user never sees the previous user's list
  useEffect(() => {
    setItems([]);
    setUnread(0);
    setOpen(false);
  }, [user?.id]);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, []);

  const openPanel = async () => {
    const next = !open;
    setOpen(next);
    if (!next) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetchApi<{ items: NotificationItem[]; unread: number }>(`/notifications?lang=${language}&limit=12`);
      setItems(res.items);
      setUnread(res.unread);
    } catch {
      setError(errorText);
    } finally {
      setLoading(false);
    }
  };

  const markAll = async () => {
    try {
      await fetchApi("/notifications/read-all", { method: "POST" });
      setItems((prev) => prev.map((i) => ({ ...i, read: true })));
      setUnread(0);
    } catch {
      setError(errorText);
    }
  };

  const markOne = async (item: NotificationItem) => {
    if (item.read) return;
    try {
      await fetchApi(`/notifications/${item.id}/read`, { method: "POST" });
      setItems((prev) => prev.map((i) => (i.id === item.id ? { ...i, read: true } : i)));
      setUnread((u) => Math.max(0, u - 1));
    } catch {
      /* ignore */
    }
  };

  return { unread, open, setOpen, items, loading, error, ref, openPanel, markAll, markOne };
}

/** Bell icon in the top bar: unread count badge plus a dropdown of recent notifications (Screen 44 lite). */
export const NotificationBell: React.FC = () => {
  const { t } = useLanguage();
  const { unread, open, setOpen, items, loading, error, ref, openPanel, markAll, markOne } = useNotificationFeed(t("notifications.load_error"));

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={openPanel}
        aria-label={t("notifications.title")}
        data-testid="notification-bell"
        className="relative cursor-pointer p-1.5 hover:bg-line-soft rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-brand"
      >
        <Bell className="w-4 h-4 text-muted" />
        {unread > 0 && (
          <span
            data-testid="notification-unread"
            className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-danger text-white text-caption font-semibold flex items-center justify-center"
          >
            {unread > 99 ? "99+" : unread}
          </span>
        )}
      </button>

      {open && (
        <div data-testid="notification-panel" className="fixed left-3 right-3 top-14 sm:absolute sm:left-auto sm:top-auto sm:right-0 sm:mt-1.5 sm:w-80 bg-surface rounded-card shadow-pop border border-line z-50 text-xs overflow-hidden">
          <div className="flex items-center justify-between px-3 py-2 border-b border-line">
            <span className="font-semibold text-ink">{t("notifications.title")}</span>
            <button type="button" onClick={markAll} className="flex items-center gap-1 text-caption font-semibold text-brand hover:underline">
              <CheckCheck className="w-3.5 h-3.5" /> {t("notifications.mark_all_read")}
            </button>
          </div>
          <div className="max-h-80 overflow-y-auto">
            {loading && (
              <div className="p-3 space-y-2 animate-pulse">
                {[1, 2, 3].map((i) => <div key={i} className="h-9 bg-line-soft rounded-tile" />)}
              </div>
            )}
            {!loading && error && (
              <div className="p-3 text-danger">{error}</div>
            )}
            {!loading && !error && items.length === 0 && (
              <div className="p-5 text-center text-muted flex flex-col items-center gap-1.5">
                <Inbox className="w-5 h-5 text-subtle" />
                <span>{t("notifications.empty")}</span>
              </div>
            )}
            {!loading && !error && items.map((item) => {
              const content = (
                <div className={`px-3 py-2.5 border-b border-line-soft ${item.read ? "bg-surface" : "bg-brand-soft"} hover:bg-surface-2`}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="font-semibold text-ink leading-snug">{item.title}</div>
                    {!item.read && <span className="w-2 h-2 rounded-full bg-brand mt-1 flex-shrink-0" />}
                  </div>
                  {item.body && <div className="text-caption text-muted mt-0.5 leading-snug">{item.body}</div>}
                </div>
              );
              return item.link ? (
                <Link key={item.id} href={item.link} onClick={() => { markOne(item); setOpen(false); }} className="block">
                  {content}
                </Link>
              ) : (
                <button key={item.id} type="button" onClick={() => markOne(item)} className="block w-full text-left">
                  {content}
                </button>
              );
            })}
          </div>
          <Link href="/notifications" onClick={() => setOpen(false)} data-testid="notifications-see-all"
            className="block text-center px-3 py-2 border-t border-line text-caption font-semibold text-brand hover:bg-surface-2">
            {t("notifications.see_all")}
          </Link>
        </div>
      )}
    </div>
  );
};
