"use client";

import { useEffect, useMemo, useState } from "react";
import CursorGrid from "@/components/ui/CursorGrid";
import { cn } from "@/lib/cn";
import { useTrainerAppearance } from "./appearance";

/* CursorGrid needs hex colours, so these mirror --color-ink in trainer-theme.css (light, dark). */
const INK = { light: "#131a15", dark: "#e7eee9" } as const;

/** Mixes two hex colours; t = 0 gives a, 1 gives b. */
function mixHex(a: string, b: string, t: number): string {
  const p = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [x, y] = [p(a), p(b)];
  return `#${x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, "0")).join("")}`;
}

/**
 * The trainer's cursor grid, coloured from their appearance and switching with it: lines in
 * the page's text colour (dark on light, light on dark), lit cells in the chosen accent
 * (lifted on dark so it shows). Clicks do not pulse it, because clicking a card or a menu item
 * should not move the background. Without WebGL2 nothing is drawn.
 * Fills its positioned parent. To sit behind the parent's content, give the parent `isolate` and pass `-z-10`.
 */
export function TrainerGrid({ className, edgeFade = 0.15, hidden = false, intro = true }: {
  className?: string; edgeFade?: number;
  /** Draw the grid out from the centre on mount; pass false after the first page of a visit. */
  intro?: boolean;
  /** No lines at rest: only the glow around the cursor shows (sidebar and top bar). */
  hidden?: boolean;
} = {}) {
  const { theme, accent } = useTrainerAppearance();
  const dark = theme === "dark";
  const lit = useMemo(() => (dark ? mixHex(accent, "#ffffff", 0.35) : accent), [dark, accent]);
  // Creating a WebGL canvas takes a moment, and every trainer page mounts its own shell: wait
  // until the page has painted and the browser is idle, so a click shows its page first.
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(() => setReady(true), { timeout: 800 });
      return () => window.cancelIdleCallback(id);
    }
    const id = window.setTimeout(() => setReady(true), 200);
    return () => window.clearTimeout(id);
  }, []);
  return (
    <div aria-hidden className={cn("pointer-events-none absolute inset-0 overflow-hidden rounded-[inherit]", className)}>
      {ready && <CursorGrid color={lit} gridColor={INK[theme]} cellSize={56} radius={150}
        gridOpacity={hidden ? 0 : dark ? 0.07 : 0.06} fillOpacity={dark ? 0.12 : 0.08} maxOpacity={dark ? 0.7 : 0.55}
        spotlight={0.5} edgeFade={edgeFade} clickPulse={false} intro={intro} dpr={1} />}
    </div>
  );
}

/**
 * Trainer dashboard only: the grid behind the cards. It stays as tall as the screen while the
 * page scrolls, so the canvas never grows with the page.
 */
let backdropShown = false;

export function DashboardBackdrop() {
  const [intro] = useState(() => !backdropShown);
  useEffect(() => { backdropShown = true; }, []);
  return (
    <div aria-hidden data-testid="dashboard-backdrop"
      className="pointer-events-none absolute -inset-x-2.5 -bottom-6 -top-5 -z-10 sm:-inset-x-[22px] sm:-bottom-[22px] sm:-top-6">
      <div className="sticky top-0 h-[100dvh] max-h-full">
        <TrainerGrid intro={intro} />
      </div>
    </div>
  );
}
