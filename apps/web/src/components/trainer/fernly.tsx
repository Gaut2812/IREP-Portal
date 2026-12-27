"use client";

/**
 * Fernly building blocks for the trainer portal, adapted from components/ui/fernly-project-dashboard.tsx
 * (cards that rise in, count-up numbers, pill bar chart with a moving tooltip, half-ring gauge, toast).
 * Colours come from components/trainer/trainer-theme.css, so use them inside TrainerShell.
 */
import React, { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { animate, motion, useMotionValue, useReducedMotion, useSpring, type Variants } from "motion/react";
import { ArrowUpRight, ChevronDown, ChevronUp } from "lucide-react";
import { cn } from "@/lib/cn";
import { TR, fmt } from "./copy";

export const E_OUT: [number, number, number, number] = [0.22, 1, 0.36, 1];
export const E_P4: [number, number, number, number] = [0.16, 1, 0.3, 1];
export const E_IN: [number, number, number, number] = [0.4, 0, 1, 1];
const E_INOUT: [number, number, number, number] = [0.65, 0, 0.35, 1];

export const viewV: Variants = {
  hidden: {},
  show: { transition: { staggerChildren: 0.03, delayChildren: 0.02 } },
};
export const cardV: Variants = {
  hidden: { opacity: 0, y: 14 },
  show: { opacity: 1, y: 0, transition: { duration: 0.4, ease: E_OUT } },
};
export const fadeV: Variants = {
  hidden: { opacity: 0, y: 6 },
  show: { opacity: 1, y: 0, transition: { duration: 0.3, ease: E_OUT } },
};
export const rowV: Variants = {
  hidden: { opacity: 0, x: 10 },
  show: (i: number) => ({ opacity: 1, x: 0, transition: { duration: 0.3, ease: E_OUT, delay: 0.1 + Math.min(i, 8) * 0.025 } }),
};

/** Pastel avatar tints from the template, picked from the name so a person keeps their colour. */
const TINTS = ["#f6c6c2", "#cdeccf", "#cfd6f7", "#f5dfb5", "#e5d3f5", "#c9ebf0", "#fde2c4", "#d8eccb"];
export function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("");
}
export function Avatar({ name, size = 42 }: { name: string; size?: number }) {
  const tint = TINTS[[...name].reduce((a, c) => a + c.charCodeAt(0), 0) % TINTS.length];
  return (
    <span aria-hidden className="grid flex-none place-items-center rounded-full font-semibold text-[rgb(19_26_21/0.78)]"
      style={{ width: size, height: size, background: tint, fontSize: Math.max(12, Math.round(size * 0.31)) }}>
      {initials(name)}
    </span>
  );
}

/** A large heading whose letters rise into place. */
export function RiseText({ text, className }: { text: string; className?: string }) {
  const reduce = useReducedMotion();
  let n = 0;
  return (
    <h2 aria-label={text} className={cn("text-[30px] font-semibold leading-[1.1] tracking-[-0.035em] sm:text-[34px] xl:text-[38px]", className)}>
      {text.split(" ").map((w, wi) => (
        <span key={wi}>
          {wi > 0 ? " " : null}
          <span aria-hidden className="-mb-[0.08em] inline-block overflow-hidden pb-[0.08em] align-top">
            {[...w].map((c, ci) => {
              const i = n++;
              return (
                <motion.span key={ci} className="inline-block" initial={reduce ? false : { y: "115%" }} animate={{ y: "0%" }}
                  transition={{ duration: 0.5, ease: E_P4, delay: i * 0.012 }}>{c}</motion.span>
              );
            })}
          </span>
        </span>
      ))}
    </h2>
  );
}

/** Pulled a quarter of the way toward the pointer, like the template's primary buttons. */
export function MagneticLink({ href, className, children }: { href: string; className?: string; children: ReactNode }) {
  const reduce = useReducedMotion();
  const mx = useMotionValue(0);
  const my = useMotionValue(0);
  const x = useSpring(mx, { stiffness: 260, damping: 26, mass: 0.6 });
  const y = useSpring(my, { stiffness: 260, damping: 26, mass: 0.6 });
  return (
    <motion.span style={{ x, y }} className="inline-flex"
      onPointerMove={(e) => {
        if (reduce || e.pointerType !== "mouse") return;
        const r = e.currentTarget.getBoundingClientRect();
        mx.set((e.clientX - r.left - r.width / 2) * 0.25);
        my.set((e.clientY - r.top - r.height / 2) * 0.3);
      }}
      onPointerLeave={() => { mx.set(0); my.set(0); }}>
      <Link href={href}
        className={cn("tr-focus inline-flex h-12 w-full items-center justify-center gap-2.5 whitespace-nowrap rounded-full px-6 text-[15px] font-medium transition-[background-color,box-shadow,color] duration-200", className)}>
        {children}
      </Link>
    </motion.span>
  );
}

export function useCountUp(to: number, { duration = 0.8, delay = 0.1 }: { duration?: number; delay?: number } = {}) {
  const reduce = useReducedMotion();
  const [v, setV] = useState(reduce ? to : 0);
  const cur = useRef(reduce ? to : 0);
  const first = useRef(true);
  useEffect(() => {
    if (reduce) { cur.current = to; setV(to); return; }
    const c = animate(cur.current, to, {
      duration, delay: first.current ? delay : 0, ease: E_OUT,
      onUpdate: (x) => { cur.current = x; setV(x); },
    });
    first.current = false;
    return () => c.stop();
  }, [to, reduce, duration, delay]);
  return v;
}

export function CountUp({ value, suffix = "" }: { value: number; suffix?: string }) {
  const v = useCountUp(value);
  return <>{Math.round(v)}{suffix}</>;
}

export function FyCard({ children, className, area, label, labelledBy, lift, testId }: {
  children: ReactNode; className?: string; area?: string; label?: string; labelledBy?: string; lift?: boolean; testId?: string;
}) {
  return (
    <motion.section variants={cardV} aria-label={label} aria-labelledby={labelledBy} data-testid={testId}
      whileHover={lift ? { y: -4, transition: { duration: 0.45, ease: E_OUT } } : undefined}
      style={area ? { gridArea: area } : undefined}
      className={cn("relative min-w-0 rounded-[20px] bg-surface p-[18px] text-ink shadow-card sm:p-5", className)}>
      {children}
    </motion.section>
  );
}

export function CardTitle({ children, id, className }: { children: ReactNode; id?: string; className?: string }) {
  return <h2 id={id} className={cn("text-[18px] font-medium tracking-[-0.02em]", className)}>{children}</h2>;
}

export function ChipLink({ href, children, icon: Icon }: { href: string; children: ReactNode; icon?: React.ComponentType<{ className?: string; strokeWidth?: number }> }) {
  return (
    <Link href={href} className="tr-chip tr-focus inline-flex h-9 flex-none items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 text-body font-medium transition-colors">
      {Icon && <Icon className="h-[15px] w-[15px]" strokeWidth={2} />}
      {children}
    </Link>
  );
}

/** KPI card; the first one is the dark "hero" card. `value` null shows a dash. */
export function StatCard({ area, hero, title, value, suffix = "", trend, note, href, linkLabel, linkTestId, children }: {
  area: string; hero?: boolean; title: string; value: number | null; suffix?: string;
  trend?: { value: number; up: boolean } | null; note: ReactNode; href?: string; linkLabel?: string; linkTestId?: string; children?: ReactNode;
}) {
  return (
    <motion.article variants={cardV} whileHover={{ y: -4, transition: { duration: 0.45, ease: E_OUT } }} style={{ gridArea: area }}
      className={cn("relative flex min-h-[150px] min-w-0 flex-col rounded-[20px] p-[18px] shadow-card sm:p-5 xl:min-h-[164px]", hero ? "tr-hero" : "bg-surface text-ink")}>
      <div className="relative z-[1] flex items-start justify-between gap-2.5">
        <h3 className="text-[14px] font-medium tracking-[-0.015em] sm:text-[16px]">{title}</h3>
        {href && (
          <Link href={href} aria-label={linkLabel ?? fmt(TR.kpi_open, { title })} data-testid={linkTestId}
            className={cn("tr-focus grid h-[30px] w-[30px] flex-none place-items-center rounded-full transition-[transform,background-color,color] duration-300 [transition-timing-function:cubic-bezier(.22,1,.36,1)] hover:rotate-45 sm:h-[38px] sm:w-[38px]",
              hero ? "bg-[var(--tr-mint)] text-[var(--tr-950)] hover:bg-[var(--tr-400)]" : "text-ink shadow-[inset_0_0_0_1.5px_currentColor] hover:bg-ink hover:text-surface")}>
            <ArrowUpRight className="h-4 w-4 sm:h-5 sm:w-5" />
          </Link>
        )}
      </div>
      <p className="relative z-[1] mb-2 mt-auto flex flex-wrap items-baseline gap-x-2 pt-3 text-[40px] font-semibold leading-none tracking-[-0.04em] sm:text-[46px]">
        {value === null ? "–" : <CountUp value={value} suffix={suffix} />}
        {children}
      </p>
      <div className={cn("relative z-[1] flex flex-wrap items-center gap-2 text-caption sm:text-label", hero ? "text-[var(--tr-mint-soft)]" : "text-muted")}>
        {trend && (
          <span className="inline-flex items-center gap-0.5 rounded-[5px] px-1 text-caption leading-4 shadow-[inset_0_0_0_1px_currentColor]">
            {trend.value}%
            {trend.up ? <ChevronUp className="h-3 w-3" strokeWidth={2.6} /> : <ChevronDown className="h-3 w-3" strokeWidth={2.6} />}
          </span>
        )}
        {note}
      </div>
    </motion.article>
  );
}

/** Batch readiness as the template's pill bars; the tooltip follows the selected bar. */
export function ReadinessCard({ title, subtitle, batches, area, hrefFor }: {
  title: string; subtitle?: string; area: string; batches: { batch_id: string; batch: string; score: number | null }[];
  /** when given, each group name links to its page */
  hrefFor?: (batchId: string) => string;
}) {
  const cardRef = useRef<HTMLElement | null>(null);
  const barRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const tipRef = useRef<HTMLDivElement | null>(null);
  const lowest = batches.reduce((lo, b, i) => ((b.score ?? Infinity) < (batches[lo].score ?? Infinity) ? i : lo), 0);
  const [sel, setSel] = useState(lowest);
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const [ready, setReady] = useState(false);
  const id = useId();

  useLayoutEffect(() => {
    const place = () => {
      const c = cardRef.current, b = barRefs.current[sel], t = tipRef.current;
      if (!c || !b || !t) return;
      const cr = c.getBoundingClientRect(), br = b.getBoundingClientRect();
      setPos({ x: br.left + br.width / 2 - cr.left - t.offsetWidth / 2, y: br.top - cr.top - t.offsetHeight - 12 });
    };
    place();
    const c = cardRef.current;
    if (!c) return;
    const ro = new ResizeObserver(place);
    ro.observe(c);
    return () => ro.disconnect();
  }, [sel, ready, batches.length]);

  useEffect(() => {
    const t = window.setTimeout(() => setReady(true), 950);
    return () => window.clearTimeout(t);
  }, []);

  const b = batches[sel];
  return (
    <motion.section ref={(el: HTMLElement | null) => { cardRef.current = el; }} variants={cardV} style={{ gridArea: area }}
      aria-labelledby={`${id}-h`} className="relative flex min-w-0 flex-col rounded-[20px] bg-surface p-[18px] text-ink shadow-card sm:p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <CardTitle id={`${id}-h`}>{title}</CardTitle>
        {subtitle && <p className="text-label text-muted">{subtitle}</p>}
      </div>
      <p className="sr-only">{TR.readiness_hint}</p>
      <ol className="mt-5 flex min-h-[190px] flex-1 items-stretch gap-2 sm:gap-3" data-testid="batch-readiness-chart">
        {batches.map((bar, i) => (
          <li key={bar.batch_id} className="grid min-w-0 max-w-[88px] flex-1 grid-rows-[1fr_auto] gap-2.5">
            <button ref={(el) => { barRefs.current[i] = el; }} type="button"
              aria-label={fmt(TR.bar_label, { batch: bar.batch, score: bar.score ?? TR.not_evaluated })} aria-pressed={sel === i}
              onPointerEnter={() => setSel(i)} onFocus={() => setSel(i)} onClick={() => setSel(i)}
              style={{ height: `${Math.max(bar.score ?? 0, 8)}%` }}
              className="tr-focus relative min-h-10 w-full self-end overflow-hidden rounded-full [-webkit-tap-highlight-color:transparent]">
              <motion.span initial={{ y: "101%" }} animate={{ y: "0%" }} transition={{ duration: 0.6, ease: E_P4, delay: 0.15 + i * 0.04 }}
                className={cn("absolute inset-0 rounded-[inherit] transition-[filter] hover:brightness-110",
                  bar.score !== null && bar.score >= 75 ? (sel === i ? "bg-[var(--tr-strong)]" : "bg-[var(--tr-700)]") : "tr-hatch")} />
            </button>
            {hrefFor ? (
              <Link href={hrefFor(bar.batch_id)} title={bar.batch}
                className={cn("tr-focus truncate rounded-tile text-center text-caption hover:text-[var(--tr-text)] hover:underline", sel === i ? "font-semibold text-ink" : "text-[var(--tr-faint)]")}>
                {bar.batch}
              </Link>
            ) : (
              <span className={cn("truncate text-center text-caption", sel === i ? "font-semibold text-ink" : "text-[var(--tr-faint)]")} title={bar.batch}>
                {bar.batch}
              </span>
            )}
          </li>
        ))}
      </ol>
      {b && (
        <motion.div ref={tipRef} aria-hidden initial={{ opacity: 0, scale: 0.8 }}
          animate={{ x: pos.x, y: pos.y, opacity: ready ? 1 : 0, scale: ready ? 1 : 0.8 }}
          transition={{ x: { duration: 0.45, ease: E_OUT }, y: { duration: 0.45, ease: E_OUT }, opacity: { duration: 0.3 }, scale: { type: "spring", bounce: 0, duration: 0.45 } }}
          className="tr-stem pointer-events-none absolute left-0 top-0 z-[2] whitespace-nowrap rounded-[7px] bg-surface px-2 py-[3px] text-caption font-semibold shadow-[0_0_0_1px_var(--color-line),0_6px_16px_-8px_rgb(19_26_21/0.35)]">
          {b.score === null ? TR.not_evaluated : `${b.score}%`}
        </motion.div>
      )}
    </motion.section>
  );
}

/** Half-ring gauge: the filled part is `pct`, the rest is hatched. */
export function Gauge({ pct, caption }: { pct: number; caption: string }) {
  const raw = useId();
  const pid = `tr-hatch-${raw.replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const shown = useCountUp(Math.round(pct), { duration: 0.8, delay: 0.15 });
  const D = "M32 120a98 98 0 0 1 196 0";
  return (
    <div className="relative mx-auto mt-3 grid w-full max-w-[290px] place-items-end">
      <svg viewBox="0 0 260 142" className="h-auto w-full overflow-visible" aria-hidden>
        <defs>
          <pattern id={pid} patternUnits="userSpaceOnUse" width="8" height="8">
            <rect width="8" height="8" style={{ fill: "var(--color-surface)" }} />
            <path d="M-2 2l4-4M0 8l8-8M6 10l4-4" style={{ stroke: "var(--tr-hatch)", strokeWidth: 2 }} />
          </pattern>
        </defs>
        <path d={D} pathLength={100} fill="none" strokeWidth={44} strokeLinecap="round" style={{ stroke: `url(#${pid})` }} />
        <motion.path d={D} pathLength={100} fill="none" strokeWidth={44} strokeLinecap="round" style={{ stroke: "var(--tr-700)" }}
          initial={{ strokeDasharray: "0 100", opacity: 0 }} animate={{ strokeDasharray: `${pct} 100`, opacity: pct < 0.5 ? 0 : 1 }}
          transition={{ duration: 0.8, ease: E_INOUT, delay: 0.15 }} />
      </svg>
      <p className="absolute inset-x-0 bottom-0 grid justify-items-center">
        <span className="text-[44px] font-semibold leading-none tracking-[-0.05em] xl:text-[48px]">{Math.round(shown)}%</span>
        <span className="mt-1 text-label text-muted">{caption}</span>
      </p>
    </div>
  );
}

export function Toast({ message }: { message: string | null }) {
  return (
    <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-6 z-[70] flex justify-center px-4">
      {message && (
        <motion.p key={message} role="status" data-testid="toast"
          initial={{ opacity: 0, y: 18, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ type: "spring", bounce: 0, duration: 0.45 }}
          className="max-w-full rounded-full bg-[var(--tr-950)] px-[18px] py-3 text-body font-medium text-[var(--tr-on)] shadow-[0_16px_40px_-14px_rgb(13_58_35/0.6)]">
          {message}
        </motion.p>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ page kit (trainer pages) */

/** Primary pill button (accent fill). */
export const BTN = "tr-focus tr-primary inline-flex h-10 items-center justify-center gap-2 whitespace-nowrap rounded-full px-4 text-label font-semibold transition-opacity disabled:opacity-50";
/** Outline pill button. */
export const BTN_GHOST = "tr-focus tr-ghost inline-flex h-10 items-center justify-center gap-2 whitespace-nowrap rounded-full px-4 text-label font-medium disabled:opacity-50";
/** Soft grey pill button. */
export const BTN_SOFT = "tr-focus inline-flex h-10 items-center justify-center gap-2 whitespace-nowrap rounded-full bg-surface-2 px-4 text-label font-medium text-ink transition-colors hover:bg-[var(--tr-soft)] disabled:opacity-50";
/** Danger pill button. */
export const BTN_DANGER = "tr-focus inline-flex h-10 items-center justify-center gap-2 whitespace-nowrap rounded-full bg-danger-soft px-4 text-label font-semibold text-danger transition-colors hover:bg-danger-line disabled:opacity-50";
/** Pill input or select. */
export const FIELD = "tr-focus h-10 w-full min-w-0 rounded-full border border-line bg-surface-2 px-4 text-label text-ink placeholder:text-subtle";
/** Multi-line input. */
export const AREA = "tr-focus w-full min-w-0 rounded-[14px] border border-line bg-surface-2 px-4 py-2.5 text-label text-ink placeholder:text-subtle";

/** Stagger wrapper for a page's cards. */
export function Page({ children, className, testId }: { children: ReactNode; className?: string; testId?: string }) {
  return (
    <motion.div variants={viewV} initial="hidden" animate="show" data-testid={testId} className={cn("space-y-4", className)}>
      {children}
    </motion.div>
  );
}

/** Card heading: an icon in a soft circle, a title, an optional line below and actions on the right. */
export function SectionHead({ icon: Icon, title, id, sub, actions, className }: {
  icon?: React.ComponentType<{ className?: string; strokeWidth?: number }>; title: ReactNode; id?: string; sub?: ReactNode; actions?: ReactNode; className?: string;
}) {
  return (
    <div className={cn("flex flex-wrap items-center justify-between gap-3", className)}>
      <div className="flex min-w-0 items-center gap-3">
        {Icon && (
          <span aria-hidden className="grid h-10 w-10 flex-none place-items-center rounded-full bg-[var(--tr-soft)] text-[var(--tr-text)]">
            <Icon className="h-5 w-5" strokeWidth={1.9} />
          </span>
        )}
        <div className="min-w-0">
          <CardTitle id={id}>{title}</CardTitle>
          {sub && <p className="mt-0.5 text-label text-muted">{sub}</p>}
        </div>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export type Tone = "success" | "warning" | "danger" | "info" | "violet" | "accent" | "muted";
const TONE: Record<Tone, string> = {
  success: "bg-success-soft text-success",
  warning: "bg-warning-soft text-warning",
  danger: "bg-danger-soft text-danger",
  info: "bg-info-soft text-info",
  violet: "bg-violet-soft text-violet",
  accent: "bg-[var(--tr-soft)] text-[var(--tr-text)]",
  muted: "bg-surface-2 text-muted",
};
export function toneClass(tone: Tone) { return TONE[tone]; }

/** Small rounded status label. */
export function Pill({ tone = "muted", children, className, testId }: { tone?: Tone; children: ReactNode; className?: string; testId?: string }) {
  return <span data-testid={testId} className={cn("inline-flex flex-none items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-0.5 text-caption font-semibold", TONE[tone], className)}>{children}</span>;
}

/** Empty or not-yet-loaded state inside a card. */
export function Empty({ icon: Icon, title, body, children, testId }: {
  icon?: React.ComponentType<{ className?: string }>; title: ReactNode; body?: ReactNode; children?: ReactNode; testId?: string;
}) {
  return (
    <div data-testid={testId} className="flex flex-col items-center gap-2 px-4 py-8 text-center">
      {Icon && <span aria-hidden className="grid h-12 w-12 place-items-center rounded-full bg-[var(--tr-soft)] text-[var(--tr-text)]"><Icon className="h-5 w-5" /></span>}
      <p className="text-body font-medium text-ink">{title}</p>
      {body && <p className="max-w-md text-label text-muted">{body}</p>}
      {children}
    </div>
  );
}

/** Compact number tile for a page's summary row. */
export function Kpi({ label, value, note, icon: Icon, tone = "accent", testId }: {
  label: ReactNode; value: ReactNode; note?: ReactNode; icon?: React.ComponentType<{ className?: string; strokeWidth?: number }>; tone?: Tone; testId?: string;
}) {
  return (
    <motion.div variants={cardV} data-testid={testId} className="flex min-w-0 items-center gap-3.5 rounded-[20px] bg-surface p-4 shadow-card">
      {Icon && (
        <span aria-hidden className={cn("grid h-11 w-11 flex-none place-items-center rounded-full", TONE[tone])}>
          <Icon className="h-5 w-5" strokeWidth={1.9} />
        </span>
      )}
      <div className="min-w-0">
        <p className="truncate text-label text-muted">{label}</p>
        <p className="text-[24px] font-semibold leading-tight tracking-[-0.03em] text-ink">{value}</p>
        {note && <p className="truncate text-caption text-muted">{note}</p>}
      </div>
    </motion.div>
  );
}

/** Row of pill tabs (role=tablist) with a sliding highlight. */
export function PillTabs<T extends string>({ tabs, value, onChange, label, layoutId, testIdPrefix }: {
  tabs: { id: T; label: ReactNode; count?: number }[]; value: T; onChange: (v: T) => void; label: string; layoutId: string; testIdPrefix?: string;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKey = (e: React.KeyboardEvent, i: number) => {
    const n = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!n) return;
    e.preventDefault();
    const j = (i + n + tabs.length) % tabs.length;
    onChange(tabs[j].id);
    refs.current[j]?.focus();
  };
  return (
    <div role="tablist" aria-label={label} className="inline-flex max-w-full flex-wrap gap-1 rounded-full bg-surface p-1 shadow-card">
      {tabs.map((t, i) => {
        const on = t.id === value;
        return (
          <button key={t.id} ref={(el) => { refs.current[i] = el; }} type="button" role="tab" aria-selected={on} tabIndex={on ? 0 : -1}
            data-testid={testIdPrefix ? `${testIdPrefix}${t.id}` : undefined}
            onClick={() => onChange(t.id)} onKeyDown={(e) => onKey(e, i)}
            className={cn("tr-focus relative inline-flex h-9 items-center gap-1.5 rounded-full px-4 text-label font-medium transition-colors", on ? "text-[var(--tr-on)]" : "text-muted hover:text-ink")}>
            {on && <motion.span layoutId={layoutId} aria-hidden className="tr-primary absolute inset-0 rounded-full" transition={{ type: "spring", bounce: 0, duration: 0.4 }} />}
            <span className="relative">{t.label}</span>
            {t.count !== undefined && <span className={cn("relative rounded-full px-1.5 text-caption", on ? "bg-[rgb(255_255_255/0.18)]" : "bg-surface-2")}>{t.count}</span>}
          </button>
        );
      })}
    </div>
  );
}
