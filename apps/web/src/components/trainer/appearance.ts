"use client";

/**
 * Trainer appearance (light or dark theme, and accent), chosen on /trainer/settings.
 * Saved in this browser only (localStorage; no account setting yet). The choice is applied as
 * attributes on <html>: data-tr-dark (dark theme) and the --tr-accent variable. trainer-theme.css
 * reads them under .irep-trainer, so other portals never change. APPEARANCE_BOOT_SCRIPT runs in
 * the root layout before first paint, so a reload does not flash the light theme.
 */
import { useCallback, useEffect, useSyncExternalStore } from "react";

import { ACCENTS, ACCENT_KEY, DEFAULT_ACCENT, THEME_KEY, type TrainerTheme } from "./appearance-boot";

export { ACCENTS, DEFAULT_ACCENT, type TrainerTheme };

const THEMES: TrainerTheme[] = ["light", "dark"];
const EVENT = "irep-trainer-appearance";

function readTheme(): TrainerTheme {
  try {
    const v = localStorage.getItem(THEME_KEY);
    return THEMES.includes(v as TrainerTheme) ? (v as TrainerTheme) : "light";
  } catch {
    return "light";
  }
}

function readAccent(): string {
  try {
    const v = localStorage.getItem(ACCENT_KEY);
    return ACCENTS.some((a) => a.id === v) ? (v as string) : DEFAULT_ACCENT;
  } catch {
    return DEFAULT_ACCENT;
  }
}

/** Put the saved choice on <html>. */
export function applyAppearance(theme = readTheme(), accent = readAccent()) {
  const root = document.documentElement;
  root.toggleAttribute("data-tr-dark", theme === "dark");
  if (accent === DEFAULT_ACCENT) root.style.removeProperty("--tr-accent");
  else root.style.setProperty("--tr-accent", accent);
}

function subscribe(onChange: () => void) {
  const onStorage = (e: StorageEvent) => { if (e.key === THEME_KEY || e.key === ACCENT_KEY) { applyAppearance(); onChange(); } };
  window.addEventListener(EVENT, onChange);
  window.addEventListener("storage", onStorage);           // another tab changed it
  return () => {
    window.removeEventListener(EVENT, onChange);
    window.removeEventListener("storage", onStorage);
  };
}

/** The trainer's theme and accent, and setters that save and apply them. */
export function useTrainerAppearance() {
  const theme = useSyncExternalStore(subscribe, readTheme, () => "light" as TrainerTheme);
  const accent = useSyncExternalStore(subscribe, readAccent, () => DEFAULT_ACCENT);

  // the boot script already applied the saved choice; this covers a page opened before a change in another tab
  useEffect(() => { applyAppearance(); }, []);

  const setTheme = useCallback((t: TrainerTheme) => {
    try { localStorage.setItem(THEME_KEY, t); } catch { /* private mode: applies to this page only */ }
    applyAppearance(t, readAccent());
    window.dispatchEvent(new Event(EVENT));
  }, []);

  const setAccent = useCallback((hex: string) => {
    if (!ACCENTS.some((a) => a.id === hex)) return;
    try { localStorage.setItem(ACCENT_KEY, hex); } catch { /* as above */ }
    applyAppearance(readTheme(), hex);
    window.dispatchEvent(new Event(EVENT));
  }, []);

  return { theme, accent, setTheme, setAccent };
}
