"use client";

/**
 * Theme (light / dark) and accent pickers in the template's style, on /trainer/settings.
 * Each is a radio group: arrow keys, Home and End move the choice.
 */
import React, { useId, useRef, type KeyboardEvent } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Check, Moon, Sun, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/cn";
import { ACCENTS, useTrainerAppearance, type TrainerTheme } from "./appearance";
import { TR } from "./copy";

const THEME_OPTS: { id: TrainerTheme; label: string; icon: LucideIcon }[] = [
  { id: "light", label: TR.theme_light, icon: Sun },
  { id: "dark", label: TR.theme_dark, icon: Moon },
];

function useArrowKeys(count: number, current: number, pick: (i: number) => void) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const step: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
    const n = step[e.key];
    const j = n !== undefined ? (i + n + count) % count : e.key === "Home" ? 0 : e.key === "End" ? count - 1 : -1;
    if (j < 0) return;
    e.preventDefault();
    pick(j);
    refs.current[j]?.focus();
  };
  return { refs, onKeyDown, tabIndex: (i: number) => (i === (current < 0 ? 0 : current) ? 0 : -1) };
}

const OPTION = "tr-focus inline-flex h-11 items-center gap-2.5 rounded-full pl-2 pr-4 text-[15px] font-medium transition-[background-color,box-shadow,color] duration-300";
const OPTION_ON = "bg-[var(--tr-soft)] text-ink shadow-[inset_0_0_0_2px_var(--tr-600)]";
const OPTION_OFF = "bg-surface-2 text-muted shadow-[inset_0_0_0_1.5px_var(--color-line)] hover:text-ink";

export function AppearanceControls() {
  const { theme, accent, setTheme, setAccent } = useTrainerAppearance();
  const themeId = useId();
  const accentId = useId();
  const ti = THEME_OPTS.findIndex((o) => o.id === theme);
  const ai = ACCENTS.findIndex((a) => a.id === accent);
  const themeKeys = useArrowKeys(THEME_OPTS.length, ti, (i) => setTheme(THEME_OPTS[i].id));
  const accentKeys = useArrowKeys(ACCENTS.length, ai, (i) => setAccent(ACCENTS[i].id));

  return (
    <div className="grid gap-7" data-testid="appearance-page">
      <div>
        <p id={themeId} className="mb-3 text-label font-semibold text-muted">{TR.theme}</p>
        <div role="radiogroup" aria-labelledby={themeId} className="flex flex-wrap gap-2.5">
          {THEME_OPTS.map((o, i) => {
            const on = o.id === theme;
            const Icon = o.icon;
            return (
              <button key={o.id} ref={(el) => { themeKeys.refs.current[i] = el; }} type="button" role="radio" aria-checked={on}
                tabIndex={themeKeys.tabIndex(i)} data-testid={`theme-${o.id}`}
                onClick={() => setTheme(o.id)} onKeyDown={(e) => themeKeys.onKeyDown(e, i)}
                className={cn(OPTION, on ? OPTION_ON : OPTION_OFF)}>
                <span aria-hidden className={cn("grid h-7 w-7 place-items-center rounded-full transition-colors duration-300", on ? "tr-primary" : "bg-surface")}>
                  <Icon className="h-4 w-4" strokeWidth={2} />
                </span>
                {o.label}
              </button>
            );
          })}
        </div>
      </div>

      <div>
        <p id={accentId} className="mb-3 text-label font-semibold text-muted">{TR.accent}</p>
        <div role="radiogroup" aria-labelledby={accentId} className="flex flex-wrap gap-2.5">
          {ACCENTS.map((a, i) => {
            const on = a.id === accent;
            return (
              <button key={a.id} ref={(el) => { accentKeys.refs.current[i] = el; }} type="button" role="radio" aria-checked={on}
                tabIndex={accentKeys.tabIndex(i)} data-testid={`accent-${a.label.toLowerCase()}`}
                onClick={() => setAccent(a.id)} onKeyDown={(e) => accentKeys.onKeyDown(e, i)}
                className={cn(OPTION, on ? OPTION_ON : OPTION_OFF)}>
                <span aria-hidden className="relative grid h-7 w-7 flex-none place-items-center rounded-full text-white" style={{ background: a.id }}>
                  <AnimatePresence initial={false}>
                    {on && (
                      <motion.span key="c" initial={{ opacity: 0, scale: 0.7 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.7 }} transition={{ duration: 0.3 }} className="grid">
                        <Check className="h-4 w-4" strokeWidth={2.6} />
                      </motion.span>
                    )}
                  </AnimatePresence>
                </span>
                {a.label}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
