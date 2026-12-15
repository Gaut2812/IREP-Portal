"use client";

/**
 * One notebook cell (plan §5.3): the run state on the left ([ ], [*] with the time it has run, [n] with a tick and
 * its duration, or a red mark), the code or text in the middle, a toolbar on the selected cell, outputs below.
 */
import { memo } from "react";
import { ArrowDown, ArrowUp, Code2, Loader2, Play, Trash2, Type } from "lucide-react";
import { fill, labsCopy } from "@/components/labs/copy";
import { cn } from "@/lib/cn";
import type { RunState } from "../../notebook/model";
import type { NbCell } from "../../notebook/nbformat";
import type { KernelClient } from "../../transport/kernel";
import { fmtRunTime } from "../../lib/format";
import { useNow } from "../../lib/useNow";
import CellEditor, { Colorized, type RunKind } from "./CellEditor";
import NbMarkdown from "./NbMarkdown";
import Outputs from "./Outputs";

const n = labsCopy.notebook;


function Elapsed({ since }: { since: number }) {
  const now = useNow(1000);
  return <>{fmtRunTime(now - since)}</>;
}

export interface CellActions {
  select(id: string, edit?: boolean): void;
  edit(id: string, source: string): void;
  /** `source`: the editor's latest text, when the run came from the editor. */
  run(id: string, kind: RunKind, source?: string): void;
  escape(): void;
  move(id: string, by: -1 | 1): void;
  remove(id: string): void;
  setType(id: string, type: NbCell["cell_type"]): void;
}

const tool = "rounded-tile p-1.5 text-term-text opacity-70 hover:bg-term-line hover:opacity-100 disabled:opacity-30";

function Cell({ cell, index, count, run, selected, editing, kernel, practice, uriBase, loads, actions }: {
  cell: NbCell; index: number; count: number; run?: RunState; selected: boolean; editing: boolean; loads: number;
  kernel: KernelClient | null; practice: boolean; uriBase: string; actions: CellActions;
}) {
  const code = cell.cell_type === "code";
  const status = run?.status ?? "idle";
  const label = fill(code ? n.code_cell : n.text_cell, { n: index + 1 });
  const lang = code ? "python" : cell.cell_type === "raw" ? "plaintext" : "markdown";
  const showEditor = code ? selected : selected && editing;

  return (
    <div role="group" aria-label={label} data-testid="nb-cell" data-cell-id={cell.id} data-cell-type={cell.cell_type} data-status={status}
      onMouseDown={() => { if (!selected) actions.select(cell.id); }}
      onDoubleClick={() => { if (!code && !editing) actions.select(cell.id, true); }}
      className={cn("group relative flex gap-1 rounded-tile border py-1 pr-2", selected ? (editing ? "border-term-path" : "border-term-line bg-term-chrome") : "border-transparent hover:border-term-line")}>
      <div className={cn("w-1 shrink-0 rounded-full", selected ? "bg-term-path" : "bg-transparent")} aria-hidden />
      <div className="flex w-16 shrink-0 flex-col items-end gap-1 pt-2 font-mono text-caption text-term-text">
        {code ? (
          <>
            <button type="button" onClick={(e) => { e.stopPropagation(); actions.run(cell.id, "stay"); }} title={n.run_cell} aria-label={`${n.run_cell}: ${label}`}
              className={cn("flex items-center gap-1 rounded-tile px-1 hover:bg-term-line", status === "error" && "text-ansi-red")} data-testid="nb-run-cell">
              {status === "running" || status === "queued"
                ? <><Loader2 className="h-3 w-3 animate-spin motion-reduce:animate-none" aria-hidden /><span>[*]</span></>
                : <><Play className="h-3 w-3 opacity-0 group-hover:opacity-100" aria-hidden /><span data-testid="nb-count">[{cell.execution_count ?? " "}]</span></>}
            </button>
            <span className="text-right opacity-70" aria-live="off">
              {status === "running" && run?.startedAt ? <Elapsed since={run.startedAt} />
                : status === "queued" ? <span className="sr-only">{n.queued}</span>
                : status === "ok" && run?.durationMs !== undefined ? <span title={fill(n.ran_in, { time: fmtRunTime(run.durationMs) })} className="text-ansi-green">✓ {fmtRunTime(run.durationMs)}</span>
                : status === "error" ? <span className="text-ansi-red">✗ {n.failed}</span> : null}
            </span>
          </>
        ) : null}
      </div>

      <div className="min-w-0 flex-1">
        {showEditor ? (
          <div className="overflow-hidden rounded-tile bg-term-bg">
            <CellEditor key={`${loads}:${cell.cell_type}`} uri={`${uriBase}#${cell.id}`} value={cell.source} language={lang} kernel={code ? kernel : null} focus={editing} label={label}
              onChange={(v) => actions.edit(cell.id, v)} onRun={(k, src) => actions.run(cell.id, k, src)} onEscape={actions.escape}
              onFocus={() => { if (!editing) actions.select(cell.id, true); }} />
          </div>
        ) : code ? (
          <div className="rounded-tile bg-term-bg" onClick={() => actions.select(cell.id, true)}>
            <Colorized code={cell.source} language="python" />
          </div>
        ) : cell.cell_type === "raw" ? (
          <pre className="whitespace-pre-wrap px-4 py-2 font-mono text-label text-term-text opacity-80">{cell.source}</pre>
        ) : cell.source.trim() ? (
          <div className="px-4 py-1"><NbMarkdown text={cell.source} attachments={cell.extra.attachments} className="text-body text-term-text" /></div>
        ) : (
          <p className="px-4 py-2 text-body italic text-term-text opacity-60">{n.empty_text}</p>
        )}
        {code && <div className="px-2"><Outputs outputs={cell.outputs ?? []} practice={practice} /></div>}
      </div>

      {selected && (
        <div className="absolute -top-3 right-2 z-10 flex items-center gap-0.5 rounded-tile border border-term-line bg-term-chrome px-1 shadow-pop" data-testid="nb-cell-toolbar">
          <button type="button" className={tool} disabled={index === 0} onClick={() => actions.move(cell.id, -1)} aria-label={n.move_up} title={n.move_up}><ArrowUp className="h-3.5 w-3.5" aria-hidden /></button>
          <button type="button" className={tool} disabled={index === count - 1} onClick={() => actions.move(cell.id, 1)} aria-label={n.move_down} title={n.move_down}><ArrowDown className="h-3.5 w-3.5" aria-hidden /></button>
          {code
            ? <button type="button" className={tool} onClick={() => actions.setType(cell.id, "markdown")} aria-label={n.to_text} title={n.to_text}><Type className="h-3.5 w-3.5" aria-hidden /></button>
            : <button type="button" className={tool} onClick={() => actions.setType(cell.id, "code")} aria-label={n.to_code} title={n.to_code}><Code2 className="h-3.5 w-3.5" aria-hidden /></button>}
          <button type="button" className={tool} onClick={() => actions.remove(cell.id)} aria-label={n.delete_cell} title={n.delete_cell} data-testid="nb-delete-cell"><Trash2 className="h-3.5 w-3.5" aria-hidden /></button>
        </div>
      )}
    </div>
  );
}

export default memo(Cell);
