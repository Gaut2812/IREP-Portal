import { useEffect, useRef, useState, type ReactNode } from "react";
import { Check, Search, X } from "lucide-react";
import { type Assignment, type Content, type Group, type Item, type Question, date, field, languages, options, toggle } from "./model";

const colors: Record<string, string> = {
  Easy: "bg-success-soft text-success", Medium: "bg-warning-soft text-warning", Hard: "bg-danger-soft text-danger",
  published: "bg-success-soft text-success", active: "bg-success-soft text-success",
  scheduled: "bg-[var(--tr-soft)] text-[var(--tr-text)]", completed: "bg-violet-soft text-violet", draft: "bg-warning-soft text-warning",
};
export function Badge({ value }: { value?: string | null }) {
  if (!value) return <span className="text-muted">Unrated</span>;
  return <span className={"inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold capitalize " + (colors[value] ?? "bg-surface-2 text-ink-soft")}>
    <span className="rounded-full w-1.5 h-1.5 bg-current" />{value}
  </span>;
}

export function Drawer({ title, caption, close, children, busy, text }: {
  title: string; caption: string; close: () => void; children: ReactNode; busy: boolean; text?: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  return <dialog ref={dialog} aria-labelledby="drawer-title"
    // Escape on the delete confirmation closes that card only, not the drawer behind it.
    onKeyDownCapture={e => { if (e.key === "Escape" && dialog.current?.querySelector('[role="alertdialog"]')) e.preventDefault(); }}
    onCancel={e => { e.preventDefault(); if (!busy) close(); }}
    className="fixed inset-y-0 ml-auto h-dvh max-h-dvh w-full max-w-[860px] bg-surface-2 text-ink backdrop:bg-navy/40 shadow-pop overscroll-contain">
    <div className="sticky top-0 z-10 bg-surface border-b border-line px-4 sm:px-7 py-4">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0"><div className="text-xs font-semibold text-side mb-1">{caption}</div>
          <h2 id="drawer-title" className="text-xl font-semibold break-words" data-testid="assess-heading">{title}</h2></div>
        <button aria-label="Close" disabled={busy} onClick={close} className="p-2 rounded-tile hover:bg-surface-2"><X size={20} /></button>
      </div>{text}
    </div>
    <div className="text-[13px] leading-relaxed">{children}</div>
  </dialog>;
}

export function Menu({ trigger, children, name, primary }: { trigger: ReactNode; children: ReactNode; name: string; primary?: boolean }) {
  const [open, setOpen] = useState(false);
  const [above, setAbove] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (event: Event) => { if (!ref.current?.contains(event.target as Node)) setOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") { setOpen(false); ref.current?.querySelector("button")?.focus(); } };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);
  return <div ref={ref} className="relative inline-block">
    <button type="button" aria-label={name} aria-expanded={open} data-testid={primary ? "assess-new" : "row-actions"}
      className={primary ? "inline-flex items-center gap-2 rounded-tile bg-side px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-hover shadow-card" : "rounded-tile p-2 hover:bg-[var(--tr-soft)] hover:text-side text-ink-soft"}
      onClick={e => { const y = e.currentTarget.getBoundingClientRect().top; setAbove(y > innerHeight / 2 && innerHeight - y < 420); setOpen(!open); }}>{trigger}</button>
    {open && <div className={"absolute z-30 w-60 p-1.5 border border-line rounded-card text-ink bg-surface shadow-pop max-h-[48dvh] overflow-auto text-left [&_button]:w-full [&_button]:flex [&_button]:items-center [&_button]:gap-2.5 [&_button]:text-[13px] [&_button]:rounded-tile [&_button]:px-3 [&_button]:py-2 [&_button:hover]:bg-brand-soft [&_svg]:size-4 " +
      (primary ? "left-0 sm:left-auto sm:right-0 " : "right-0 ") + (above ? "bottom-full mb-1" : "top-full mt-1")}
      onClick={() => setOpen(false)}>{children}</div>}
  </div>;
}

export function SearchBox({ value, set, placeholder }: { value: string; set: (s: string) => void; placeholder: string }) {
  return <label className="relative flex items-center flex-auto min-w-0">
    <Search className="absolute left-3 text-muted" size={16} />
    <input type="search" className={field + " pl-9"} aria-label={placeholder} placeholder={placeholder} value={value} onChange={e => set(e.target.value)} />
  </label>;
}

function local(value: string | null) {
  if (!value) return "";
  const d = new Date(value);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
export function Groups({ groups, value, set, schedule = true }: {
  groups: Group[]; value: Assignment; set: (v: Assignment) => void; schedule?: boolean;
}) {
  return <div className="space-y-4">
    <div className="flex justify-between items-center"><strong>Learning groups</strong>
      <span className="text-muted">{value.batch_ids?.length ?? groups.length} selected</span></div>
    <div className="grid sm:grid-cols-2 gap-2">
      {groups.map(g => <label key={g.id} className="flex gap-2 p-3 rounded-tile border border-line has-checked:border-side has-checked:bg-brand-soft">
        <input type="checkbox" className="accent-side" data-testid={"batch-" + g.id} checked={value.batch_ids?.includes(g.id) ?? true}
          onChange={() => set({ ...value, batch_ids: toggle(value.batch_ids ?? [], g.id) })} />{g.name}</label>)}
    </div>
    {!groups.length && <p className="text-muted">You have no active learning groups. You can still save a draft.</p>}
    {schedule && <><div className="grid sm:grid-cols-2 gap-3">
      {(["starts_at", "due_at"] as const).map(k => <label key={k} className="min-w-0 font-medium">{k === "starts_at" ? "Opens at" : "Closes at"}
        <input className={field} type="datetime-local" data-testid={k === "starts_at" ? "assess-start" : "assess-due"} value={local(value[k])}
          onChange={e => set({ ...value, [k]: e.target.value ? new Date(e.target.value).toISOString() : null })} /></label>)}
    </div><p className="text-muted">Times are local. Leave both fields blank for immediate, open-ended access on publication.</p></>}
  </div>;
}

export function Preview({ item, content, groups }: { item: Partial<Item>; content: Content; groups?: Group[] }) {
  return <div className="space-y-4 break-words">
    <div className="flex flex-wrap gap-3 items-center text-muted">
      {item.kind === "problem" ? <><Badge value={item.difficulty} />{item.topic}
        {content.time_limit_ms && <span>{content.time_limit_ms} ms · {content.memory_limit_mb} MB</span>}
        <span>{content.supported_languages?.map(l => languages[l]).join(", ")}</span></> :
        <>{item.category} · {item.duration_min} min · {content.questions?.length} questions · {(content.questions?.length ?? 0) * (item.marks_per_question ?? 1)} marks · {item.single_attempt === false ? "Retakes allowed" : "Single attempt"}</>}
    </div>
    {groups && <div className="bg-brand-soft rounded-tile p-3">
      {item.batch_ids === null ? "All college groups" : groups.filter(g => item.batch_ids?.includes(g.id)).map(g => g.name).join(", ") || "Unassigned"}
      <div>{item.starts_at ? "Opens " + date(item.starts_at) : "Opens on publication"} · {item.due_at ? "Closes " + date(item.due_at) : "No closing date"}</div>
    </div>}
    <p className="whitespace-pre-wrap">{content.statement}</p>
    {content.constraints && <p className="whitespace-pre-wrap"><strong>Constraints</strong><br />{content.constraints}</p>}
    {content.cases?.filter(c => !c.is_hidden).map((c, i) => <div key={i} className="p-4 bg-surface-2 rounded-tile">
      <strong>{c.name} input</strong><pre className="whitespace-pre-wrap mb-2">{c.input_data}</pre>
      <strong>Expected output</strong><pre className="whitespace-pre-wrap">{c.expected_output}</pre>{c.explanation}</div>)}
    {item.trainer_notes && <p><strong>Trainer notes</strong><br />{item.trainer_notes}</p>}
    {content.questions?.map((q: Question, i) => <div key={i} className="border-t border-line pt-4">
      <span className="text-muted">{q.section_name} · {q.topic}</span>
      <p className="font-semibold whitespace-pre-wrap my-2">{i + 1}. {q.question_text}</p>
      {options.map(o => <p key={o} className="flex gap-2">{o.toUpperCase()}. {q[`option_${o}`]}
        {q.correct_option === o.toUpperCase() && <Check aria-label="Correct" className="text-success" size={17} />}</p>)}
      {q.explanation && <p className="mt-2 text-muted">{q.explanation}</p>}</div>)}
  </div>;
}
