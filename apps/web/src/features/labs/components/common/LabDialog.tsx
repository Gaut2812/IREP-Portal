"use client";

/**
 * The card-style dialogs of the lab screens (UI reference p6): small eyebrow, title, body, actions
 * on the right. Modal: focus moves in and is kept inside, Escape closes when `onClose` is given, and focus goes
 * back to where it was on close.
 */
import { type ReactNode, useEffect, useId, useRef } from "react";
import { X } from "lucide-react";
import { labsCopy } from "@/components/labs/copy";

export default function LabDialog({ eyebrow, title, children, actions, onClose, testId, lang = "en" }: {
  eyebrow?: string; title: string; children?: ReactNode; actions?: ReactNode; onClose?: () => void; testId?: string;
  /** "en" for lab text; null for portal text in the reader's language. */
  lang?: string | null;
}) {
  const titleId = useId();
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const focusables = () => [...(ref.current?.querySelectorAll<HTMLElement>("button:not([disabled]), a[href], input, textarea, select") ?? [])];
    (focusables().find((el) => el.dataset.autofocus !== undefined) ?? focusables()[0])?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && onClose) { e.preventDefault(); onClose(); }
      if (e.key !== "Tab") return;
      const els = focusables();
      if (!els.length) return;
      const [first, last] = [els[0], els[els.length - 1]];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("keydown", onKey); before?.focus?.(); };
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4" lang={lang ?? undefined}>
      <div ref={ref} role="dialog" aria-modal="true" aria-labelledby={titleId} data-testid={testId}
        className="relative w-full max-w-md rounded-card border border-line bg-surface p-6 shadow-pop">
        {onClose && (
          <button type="button" onClick={onClose} aria-label={labsCopy.common.close}
            className="absolute right-3 top-3 rounded-tile p-1.5 text-muted hover:bg-line-soft">
            <X className="h-4 w-4" aria-hidden />
          </button>
        )}
        {eyebrow && <p className="mb-2 text-caption font-medium text-muted">{eyebrow}</p>}
        <h2 id={titleId} className="text-heading font-semibold text-ink">{title}</h2>
        {children && <div className="mt-3 text-body text-ink-soft">{children}</div>}
        {actions && <div className="mt-5 flex flex-wrap justify-end gap-2">{actions}</div>}
      </div>
    </div>
  );
}
