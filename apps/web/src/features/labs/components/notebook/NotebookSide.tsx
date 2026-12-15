"use client";

/**
 * The AI Notebook's extra sections under the file tree (plan §5.3): Datasets (read-only, with "Copy path" on each
 * file) and Variables (asked for after each cell ends, never while one runs; name, type, shape and a short preview).
 */
import { type ReactNode, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, Copy, Lock } from "lucide-react";
import { fill, labsCopy } from "@/components/labs/copy";
import { labsApi } from "../../api/endpoints";
import { labsKeys } from "../../api/queries";
import type { NotebookStatus } from "./Notebook";

const n = labsCopy.notebook;
type Say = (text: string, tone?: "info" | "error") => void;

const size = (bytes: number) => (bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : bytes >= 1024 ? `${Math.round(bytes / 1024)} KB` : `${bytes} B`);

function Section({ title, testId, children, badge }: { title: string; testId: string; children: ReactNode; badge?: ReactNode }) {
  const [open, setOpen] = useState(true);
  return (
    <section className="border-t border-term-line" data-testid={testId}>
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open}
        className="flex w-full items-center gap-1 px-3 py-1.5 text-caption font-medium text-term-path hover:bg-term-line">
        {open ? <ChevronDown className="h-3 w-3" aria-hidden /> : <ChevronRight className="h-3 w-3" aria-hidden />}
        {title}{badge}
      </button>
      {open && <div className="max-h-48 overflow-y-auto pb-2 font-mono text-label">{children}</div>}
    </section>
  );
}

export function DatasetsSection({ sessionId, onMessage }: { sessionId: string; onMessage: Say }) {
  const q = useQuery({ queryKey: labsKeys.datasets(sessionId), queryFn: () => labsApi.datasets(sessionId), staleTime: Infinity });
  const copy = async (path: string) => {
    try { await navigator.clipboard.writeText(path); } catch { /* no clipboard (an http page): the message still shows the path */ }
    onMessage(fill(n.copied, { path }));
  };
  return (
    <Section title={n.datasets} testId="nb-datasets">
      {q.data?.length === 0 && <p className="px-3 py-1 font-sans text-caption opacity-70">{n.datasets_none}</p>}
      {q.data?.map((d) => (
        <div key={d.path}>
          <p className="flex items-center gap-1.5 px-3 py-1" title={d.path}>
            <span className="truncate">{d.name}</span>
            <Lock className="h-3 w-3 shrink-0 text-warning" aria-hidden />
            <span className="sr-only">{n.read_only}</span>
            <span className="ml-auto shrink-0 text-caption opacity-60">{d.sizeMb} MB</span>
          </p>
          <ul>
            {d.files.map((f) => {
              const path = `${d.path}/${f.name}`;
              return (
                <li key={f.name} className="group flex items-center gap-1 py-0.5 pl-6 pr-2 hover:bg-term-line">
                  <span className="min-w-0 flex-1 truncate opacity-90" title={path}>{f.name}</span>
                  <span className="shrink-0 text-caption opacity-50">{size(f.sizeBytes)}</span>
                  <button type="button" onClick={() => void copy(path)} title={n.copy_path} aria-label={fill(n.copy_path_label, { name: f.name })}
                    className="shrink-0 rounded-tile p-1 opacity-60 hover:opacity-100 focus-visible:opacity-100" data-testid="nb-copy-path">
                    <Copy className="h-3 w-3" aria-hidden />
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </Section>
  );
}

export function VariablesSection({ sessionId, nb }: { sessionId: string; nb?: NotebookStatus }) {
  const kernelId = nb?.kernelId;
  const running = nb?.kernel === "busy" || nb?.running !== undefined;
  const ready = !!kernelId && nb?.kernel === "idle" && !running;
  const q = useQuery({
    queryKey: labsKeys.variables(sessionId, kernelId ?? "", nb?.varsVersion ?? 0),
    queryFn: () => labsApi.variables(sessionId, kernelId!),
    enabled: ready,
    staleTime: Infinity,
    placeholderData: keepPreviousData,   // the old list stays while a cell runs, then changes in one go
  });
  const vars = kernelId && nb?.kernel !== "dead" ? q.data ?? [] : [];
  return (
    <Section title={n.variables} testId="nb-variables">
      {!kernelId ? <p className="px-3 py-1 font-sans text-caption opacity-70">{n.variables_no_kernel}</p>
        : vars.length === 0 ? <p className="px-3 py-1 font-sans text-caption opacity-70">{n.variables_none}</p>
        : (
          <ul aria-busy={running}>
            {vars.map((v) => (
              <li key={v.name} className="px-3 py-0.5" title={v.preview} aria-label={fill(n.var_label, { name: v.name, type: v.type })} data-testid="nb-variable">
                <div className="flex items-baseline gap-2">
                  <span className="truncate text-term-text">{v.name}</span>
                  <span className="truncate text-caption text-term-path">{v.type}</span>
                  {v.shape && <span className="ml-auto shrink-0 text-caption opacity-70">{v.shape}</span>}
                </div>
                <p className="truncate text-caption opacity-50">{v.preview}</p>
              </li>
            ))}
          </ul>
        )}
      {running && kernelId && <p className="px-3 pt-1 font-sans text-caption opacity-60" role="status">{n.variables_running}</p>}
    </Section>
  );
}
