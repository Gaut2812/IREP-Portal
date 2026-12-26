"use client";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui";

/** A question with named answers, for actions that could lose work. `named` answers use the text field. */
type Ask = { title: string; text: string; name?: string; answers: { key: string; label: string; danger?: boolean; named?: boolean }[] };
type Answer = { key: string; name: string } | null;
let open: (Ask & { done: (a: Answer) => void }) | null = null;
const listeners = new Set<() => void>();
function show(next: typeof open) {
  open = next;
  listeners.forEach((fn) => fn());
}
/** null when the student cancels. One question at a time: a new one cancels the old one. */
export function choose(ask: Ask): Promise<Answer> {
  open?.done(null);
  return new Promise((resolve) => show({ ...ask, done: (a) => { show(null); resolve(a); } }));
}
export const cancelChoice = () => open?.done(null);

function Question({ ask }: { ask: NonNullable<typeof open> }) {
  const box = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState(ask.name ?? "");
  useEffect(() => {
    const el = box.current;
    el?.showModal();
    return () => el?.close();
  }, []);
  const usable = !!name.trim() && name.trim() !== ask.name;
  const named = ask.answers.find((a) => a.named);
  return (
    <dialog ref={box} aria-label={ask.title} className="m-auto w-full max-w-md rounded-card border border-line bg-surface p-5 shadow-card backdrop:bg-ink/40"
      onCancel={(e) => { e.preventDefault(); ask.done(null); }}>
      <form onSubmit={(e) => { e.preventDefault(); if (named && usable) ask.done({ key: named.key, name: name.trim() }); }}>
        <h2 className="text-heading font-semibold text-ink">{ask.title}</h2>
        <p className="mt-1 break-words text-body text-muted">{ask.text}</p>
        {named && (
          <label className="mt-3 block text-label text-ink-soft">
            Different name
            <input autoFocus className="mt-1 w-full rounded-tile border border-line px-2 py-1.5 text-body text-ink" value={name} onChange={(e) => setName(e.target.value)} onFocus={(e) => e.target.select()} />
          </label>
        )}
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <Button type="button" size="sm" variant="ghost" onClick={() => ask.done(null)}>Cancel</Button>
          {ask.answers.map((a) => (
            <Button key={a.key} type={a.named ? "submit" : "button"} size="sm" variant={a.danger ? "danger" : a.named ? "primary" : "secondary"}
              disabled={a.named && !usable} onClick={a.named ? undefined : () => ask.done({ key: a.key, name: name.trim() })}>{a.label}</Button>
          ))}
        </div>
      </form>
    </dialog>
  );
}
/** Rendered once per lab. */
export function ChoiceHost() {
  const ask = useSyncExternalStore((fn) => { listeners.add(fn); return () => void listeners.delete(fn); }, () => open, () => null);
  useEffect(() => cancelChoice, []);
  return ask && <Question key={ask.title + ask.text} ask={ask} />;
}
