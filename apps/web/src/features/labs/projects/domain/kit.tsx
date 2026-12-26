"use client";
import { useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import { useLab, type Job } from "./bridge";

/** Small parts shared by the lab screens. Dark is for tool chrome around editors and terminals. */
export function Tool({ dark, active, className, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { dark?: boolean; active?: boolean }) {
  return (
    <button
      type="button"
      className={cn(
        "inline-flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-tile px-2 text-label disabled:opacity-40",
        dark ? "text-term-text hover:bg-term-line" : "text-ink-soft hover:bg-line-soft",
        active && (dark ? "bg-term-line" : "bg-brand-soft text-brand"),
        className,
      )}
      {...rest}
    />
  );
}
export function Bar({ dark, className, children }: { dark?: boolean; className?: string; children: ReactNode }) {
  return (
    <div className={cn("flex min-h-9 shrink-0 items-center gap-1 overflow-x-auto border-b px-2",
      dark ? "border-term-line bg-term-chrome text-term-text" : "border-line bg-surface-2", className)}>
      {children}
    </div>
  );
}
export function Head({ title, note, children }: { title: string; note?: ReactNode; children?: ReactNode }) {
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2">
      <div className="mr-auto">
        <h2 className="text-heading font-semibold text-ink">{title}</h2>
        {note && <p className="text-label text-muted">{note}</p>}
      </div>
      {children}
    </div>
  );
}
export function Grid({ head, rows, empty }: { head: ReactNode[]; rows: { key: string; cells: ReactNode[] }[]; empty: string }) {
  return (
    <div className="overflow-x-auto rounded-card border border-line bg-surface">
      <table className="w-full text-left text-label">
        <thead className="bg-surface-2 text-caption text-muted">
          <tr>{head.map((h, i) => <th key={i} className="whitespace-nowrap px-3 py-2 font-medium">{h}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-line-soft">
          {rows.map((r) => (
            <tr key={r.key}>{r.cells.map((c, i) => <td key={i} className="px-3 py-1.5 align-middle">{c}</td>)}</tr>
          ))}
        </tbody>
      </table>
      {!rows.length && <p className="p-4 text-label text-muted">{empty}</p>}
    </div>
  );
}
export function Tile({ label, value, note }: { label: string; value: ReactNode; note?: ReactNode }) {
  return (
    <div className="rounded-card border border-line bg-surface p-3">
      <p className="text-label text-muted">{label}</p>
      <p className="text-title font-semibold tabular-nums text-ink">{value}</p>
      {note && <p className="text-caption text-muted">{note}</p>}
    </div>
  );
}
export function Wrong({ children }: { children: ReactNode }) {
  return children ? <p role="alert" className="mb-3 whitespace-pre-wrap rounded-tile bg-danger-soft p-2 text-label text-danger">{children}</p> : null;
}
export function Nav<T extends string>({ items, value, onChange, footer }: {
  items: { key: T; name: string; icon: ReactNode }[]; value: T; onChange: (key: T) => void; footer?: ReactNode;
}) {
  return (
    <nav aria-label="Lab sections" className="flex w-52 shrink-0 flex-col gap-0.5 overflow-y-auto border-r border-line bg-surface p-2">
      {items.map((i) => (
        <button
          key={i.key}
          type="button"
          aria-current={value === i.key ? "page" : undefined}
          onClick={() => onChange(i.key)}
          className={cn("flex items-center gap-2 rounded-tile px-2.5 py-2 text-left text-body",
            value === i.key ? "bg-brand-soft font-medium text-brand" : "text-ink-soft hover:bg-surface-2")}
        >
          {i.icon}
          {i.name}
        </button>
      ))}
      <div className="mt-auto">{footer}</div>
    </nav>
  );
}

/** A log that follows its end until the reader scrolls up. */
export function Log({ text, className, label = "Log" }: { text: string; className?: string; label?: string }) {
  const ref = useRef<HTMLPreElement>(null);
  const follow = useRef(true);
  useEffect(() => {
    if (ref.current && follow.current) ref.current.scrollTop = ref.current.scrollHeight;
  }, [text]);
  return (
    <pre
      ref={ref}
      aria-label={label}
      tabIndex={0}
      onScroll={(e) => {
        const el = e.currentTarget;
        follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
      }}
      className={cn("overflow-auto whitespace-pre-wrap break-words bg-term-bg p-3 font-mono text-label text-term-text", className)}
    >
      {text || "No output yet."}
    </pre>
  );
}
const escapes = /\x1b\[[?0-9;]*[a-zA-Z]|\x1b\][^\x07]*\x07/g;
/** What a terminal would leave on screen of progress bars that rewrite their line. */
export const plain = (text: string) => text.replace(escapes, "").replace(/\r\n/g, "\n").replace(/[^\n]*\r(?=[^\n])/g, "");

/** Follow one background job. The text starts with the part that is already in its log file. */
export function useJob(id: string | undefined) {
  const { bridge, epoch } = useLab();
  const [state, setState] = useState<{ id?: string; text: string; info?: Job }>({ text: "" });
  useEffect(() => {
    if (!id || !epoch) return;
    let live = true;
    let early = "";
    let loaded = false;
    const off = bridge.on((e) => {
      if (e.job !== id) return;
      if (e.ev === "job.end") setState((s) => ({ ...s, info: e.info }));
      else if (loaded) setState((s) => ({ ...s, id, text: (s.text + e.data).slice(-400000) }));
      else early += e.data;
    });
    void bridge.ask<string>("job.log", { job: id }).then((text) => {
      if (!live) return;
      loaded = true;
      // Output that arrived while the file was being read can be in both.
      let same = Math.min(early.length, text.length);
      while (same && !text.endsWith(early.slice(0, same))) same--;
      setState((s) => ({ id, text: text + early.slice(same), info: s.id === id || !s.id ? s.info : undefined }));
    }, () => {});
    return () => {
      live = false;
      off();
    };
  }, [bridge, epoch, id]);
  return state.id === id ? state : { text: "", info: undefined };
}
export function useJobs(kind?: string) {
  const { bridge, epoch } = useLab();
  const [jobs, setJobs] = useState<Job[]>([]);
  useEffect(() => {
    if (!epoch) return;
    let live = true;
    const read = () => bridge.ask<Job[]>("job.list", kind ? { kind } : {}).then((rows) => live && setJobs(rows), () => {});
    void read();
    const off = bridge.on((e) => {
      if (e.ev === "job.end") void read();
    });
    return () => {
      live = false;
      off();
    };
  }, [bridge, epoch, kind]);
  const start = async (cmd: string, name: string, more: object = {}) => {
    const job = await bridge.ask<Job>("job.start", { cmd, name, kind: kind ?? "job", ...more });
    setJobs((rows) => [job, ...rows]);
    return job;
  };
  return { jobs, start };
}
export const jobTone = (state: string) =>
  state === "Succeeded" ? "success" : state === "Failed" ? "danger" : state === "Running" ? "info" : ("neutral" as const);
export const mib = (bytes: number) => (bytes >= 1073741824 ? (bytes / 1073741824).toFixed(1) + " GB" : Math.round(bytes / 1048576) + " MB");
export const clock = (seconds: number) => new Date(seconds * 1000).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
