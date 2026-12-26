"use client";

/**
 * Screen 07 below the lg width (LiveKit build plan B10): the side panels (chat, poll, Q&A, attendance) as tabs that
 * open a bottom sheet. The page renders each panel once, here or in the desktop column, never both.
 */
import React, { useEffect, useState, useSyncExternalStore } from "react";
import { X } from "lucide-react";

const DESKTOP = "(min-width: 1024px)";      // Tailwind lg

function subscribe(onChange: () => void) {
  const mq = window.matchMedia(DESKTOP);
  mq.addEventListener("change", onChange);
  return () => mq.removeEventListener("change", onChange);
}

/** True at the lg width and above. The server render assumes a desktop, like the old `hidden lg:flex` column. */
export function useIsDesktop(): boolean {
  return useSyncExternalStore(subscribe, () => window.matchMedia(DESKTOP).matches, () => true);
}

export interface SheetTab {
  key: string;
  label: string;
  content: React.ReactNode;
  /** changes when something new arrives (a message count, a poll id); a change while the tab is closed shows a dot */
  activity?: string | number;
}

export function PanelSheet({ tabs, open, onOpen, closeLabel, newLabel }: {
  tabs: SheetTab[]; open: string | null; onOpen: (key: string | null) => void; closeLabel: string; newLabel: string;
}) {
  // what each tab looked like when it was last seen; starts as "seen" so old messages do not show a dot
  const [seen, setSeen] = useState<Record<string, string | number | undefined>>(
    () => Object.fromEntries(tabs.map((tab) => [tab.key, tab.activity])));
  const current = tabs.find((tab) => tab.key === open);
  const currentActivity = current?.activity;
  useEffect(() => {
    if (open) setSeen((s) => (s[open] === currentActivity ? s : { ...s, [open]: currentActivity }));
  }, [open, currentActivity]);

  // one tab row: in the page while the sheet is closed, at the top of the sheet while it is open
  const nav = (
    <nav className="flex gap-1 flex-shrink-0" role="tablist" data-testid="sheet-tabs">
      {tabs.map((tab) => {
        const unread = tab.key !== open && tab.activity !== undefined && seen[tab.key] !== tab.activity;
        return (
          <button key={tab.key} role="tab" aria-selected={tab.key === open} onClick={() => onOpen(tab.key === open ? null : tab.key)}
            className={`relative flex-1 py-2 rounded-tile text-xs font-semibold ${tab.key === open ? "bg-brand text-white" : "bg-[#1E293B] text-line"}`}
            data-testid={`sheet-tab-${tab.key}`}>
            {tab.label}
            {unread && <span className="absolute top-1 right-1.5 w-2 h-2 rounded-full bg-danger" aria-label={newLabel} data-testid="unread-dot" />}
          </button>
        );
      })}
    </nav>
  );

  if (!current) return nav;
  return (
    <div className="fixed inset-0 z-40 flex flex-col justify-end" role="dialog" aria-modal="true" aria-label={current.label}>
      <button type="button" className="absolute inset-0 bg-black/50" aria-label={closeLabel} onClick={() => onOpen(null)} tabIndex={-1} />
      <div className="relative max-h-[70vh] bg-[#141A29] border-t border-[#2D3748] rounded-t-card flex flex-col" data-testid="panel-sheet">
        <div className="flex items-center gap-2 px-3 py-2.5 border-b border-[#2D3748]">
          <div className="flex-1 min-w-0">{nav}</div>
          <button onClick={() => onOpen(null)} aria-label={closeLabel} className="p-1.5 rounded-tile text-subtle hover:text-white" data-testid="panel-sheet-close">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="overflow-y-auto p-4 flex flex-col gap-4">{current.content}</div>
      </div>
    </div>
  );
}
