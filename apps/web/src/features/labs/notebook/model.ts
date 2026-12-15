/**
 * The notebook editor's state: the `.ipynb` content plus what is not saved (selection, command or edit mode, each
 * cell's run state, deleted cells for undo). A pure reducer, so every editing rule is unit-tested without a DOM.
 *
 * `version` goes up on every change that should be saved; autosave writes when it differs from the saved version.
 */
import type { ExecuteResult } from "../transport/kernel";
import { appendOutput, type Nb, type NbCell, type NbOutput, newCell } from "./nbformat";

export type RunStatus = "idle" | "queued" | "running" | "ok" | "error";
export interface RunState {
  status: RunStatus;
  /** When the kernel started the cell (ms since epoch). */
  startedAt?: number;
  durationMs?: number;
}

export interface NotebookState {
  nb: Nb;
  run: Record<string, RunState>;
  selected: string | null;
  mode: "command" | "edit";
  /** Deleted cells with their index, newest last (command mode Z puts the last one back). */
  deleted: { cell: NbCell; index: number }[];
  version: number;
  /** Bumps when the whole notebook is replaced ("Load theirs"): open editors start again from the new text. */
  loads: number;
}

export type NotebookAction =
  | { type: "load"; nb: Nb }
  | { type: "select"; id: string; mode?: "command" | "edit" }
  | { type: "mode"; mode: "command" | "edit" }
  | { type: "selectNext" } | { type: "selectPrev" }
  | { type: "edit"; id: string; source: string }
  | { type: "insert"; where: "above" | "below" | "end"; cellType?: NbCell["cell_type"]; source?: string; edit?: boolean }
  | { type: "remove"; id: string }
  | { type: "undoRemove" }
  | { type: "move"; id: string; by: -1 | 1 }
  | { type: "setType"; id: string; cellType: NbCell["cell_type"] }
  | { type: "clearOutputs"; id?: string }
  | { type: "queued"; id: string }
  | { type: "started"; id: string; executionCount: number | null; at: number }
  | { type: "output"; id: string; output: NbOutput }
  | { type: "clear"; id: string }
  | { type: "finished"; id: string; result: ExecuteResult; at: number }
  | { type: "kernelReset" };

const MAX_UNDO = 20;

export function initialState(nb: Nb): NotebookState {
  return { nb, run: {}, selected: nb.cells[0]?.id ?? null, mode: "command", deleted: [], version: 0, loads: 0 };
}

const indexOf = (s: NotebookState, id: string | null) => (id === null ? -1 : s.nb.cells.findIndex((c) => c.id === id));

function withCells(s: NotebookState, cells: NbCell[], extra: Partial<NotebookState> = {}): NotebookState {
  return { ...s, ...extra, nb: { ...s.nb, cells }, version: s.version + 1 };
}

function mapCell(s: NotebookState, id: string, f: (c: NbCell) => NbCell, save = true): NotebookState {
  const i = indexOf(s, id);
  if (i < 0) return s;
  const cells = s.nb.cells.slice();
  cells[i] = f(cells[i]);
  return save ? withCells(s, cells) : { ...s, nb: { ...s.nb, cells } };
}

function changeType(c: NbCell, cellType: NbCell["cell_type"]): NbCell {
  if (c.cell_type === cellType) return c;
  const next: NbCell = { ...c, cell_type: cellType };
  if (cellType === "code") { next.execution_count = null; next.outputs = []; }
  else { delete next.execution_count; delete next.outputs; }
  return next;
}

export function notebookReducer(s: NotebookState, a: NotebookAction): NotebookState {
  switch (a.type) {
    case "load":
      return { ...initialState(a.nb), version: s.version + 1, loads: s.loads + 1, selected: a.nb.cells.some((c) => c.id === s.selected) ? s.selected : a.nb.cells[0]?.id ?? null };
    case "select":
      return indexOf(s, a.id) < 0 ? s : { ...s, selected: a.id, mode: a.mode ?? s.mode };
    case "mode":
      return { ...s, mode: a.mode };
    case "selectNext":
    case "selectPrev": {
      const i = indexOf(s, s.selected);
      const j = Math.min(s.nb.cells.length - 1, Math.max(0, i + (a.type === "selectNext" ? 1 : -1)));
      return { ...s, selected: s.nb.cells[j]?.id ?? null, mode: "command" };
    }
    case "edit":
      return mapCell(s, a.id, (c) => (c.source === a.source ? c : { ...c, source: a.source }));
    case "insert": {
      const cell = newCell(a.cellType ?? "code", a.source ?? "");
      const i = indexOf(s, s.selected);
      const at = a.where === "end" || i < 0 ? s.nb.cells.length : a.where === "above" ? i : i + 1;
      const cells = s.nb.cells.slice();
      cells.splice(at, 0, cell);
      return withCells(s, cells, { selected: cell.id, mode: a.edit ? "edit" : "command" });
    }
    case "remove": {
      const i = indexOf(s, a.id);
      if (i < 0) return s;
      const cells = s.nb.cells.filter((c) => c.id !== a.id);
      const run = { ...s.run };
      delete run[a.id];
      const selected = s.selected === a.id ? (cells[Math.min(i, cells.length - 1)]?.id ?? null) : s.selected;
      return withCells(s, cells, { run, selected, mode: "command", deleted: [...s.deleted, { cell: s.nb.cells[i], index: i }].slice(-MAX_UNDO) });
    }
    case "undoRemove": {
      const last = s.deleted[s.deleted.length - 1];
      if (!last) return s;
      const cells = s.nb.cells.slice();
      cells.splice(Math.min(last.index, cells.length), 0, last.cell);
      return withCells(s, cells, { deleted: s.deleted.slice(0, -1), selected: last.cell.id, mode: "command" });
    }
    case "move": {
      const i = indexOf(s, a.id);
      const j = i + a.by;
      if (i < 0 || j < 0 || j >= s.nb.cells.length) return s;
      const cells = s.nb.cells.slice();
      [cells[i], cells[j]] = [cells[j], cells[i]];
      return withCells(s, cells);
    }
    case "setType":
      return mapCell(s, a.id, (c) => changeType(c, a.cellType));
    case "clearOutputs": {
      const clear = (c: NbCell): NbCell => (c.cell_type === "code" && (c.outputs?.length || c.execution_count !== null) ? { ...c, outputs: [], execution_count: null } : c);
      return a.id ? mapCell(s, a.id, clear) : withCells(s, s.nb.cells.map(clear), { run: {} });
    }
    case "queued":
      // JupyterLab clears a cell's outputs as soon as it is sent to run
      return { ...mapCell(s, a.id, (c) => ({ ...c, outputs: [] }), false), run: { ...s.run, [a.id]: { status: "queued" } } };
    case "started":
      return {
        ...mapCell(s, a.id, (c) => ({ ...c, execution_count: a.executionCount }), false),
        run: { ...s.run, [a.id]: { status: "running", startedAt: a.at } },
      };
    case "output":
      return mapCell(s, a.id, (c) => ({ ...c, outputs: appendOutput(c.outputs ?? [], a.output) }), false);
    case "clear":
      return mapCell(s, a.id, (c) => ({ ...c, outputs: [] }), false);
    case "finished": {
      const prev = s.run[a.id];
      const r = a.result;
      if (indexOf(s, a.id) < 0) return s;   // deleted while it ran
      // aborted with an error shown (a cell stopped by restarting the kernel): it failed, as Jupyter shows it
      const status: RunStatus = r.status === "ok" ? "ok"
        : r.status === "error" || r.outputs.some((o) => o.output_type === "error") ? "error" : "idle";
      const next = mapCell(s, a.id, (c) => ({
        ...c,
        outputs: r.outputs,
        execution_count: r.status === "aborted" && !prev?.startedAt ? c.execution_count ?? null : r.executionCount,
      }));
      return { ...next, run: { ...s.run, [a.id]: { status, durationMs: prev?.startedAt ? Math.max(0, a.at - prev.startedAt) : undefined } } };
    }
    case "kernelReset":
      return { ...s, run: Object.fromEntries(Object.entries(s.run).filter(([, r]) => r.status === "ok" || r.status === "error")) };
  }
}

/** Code cells from the selected one down (Run all below), or all of them. */
export function codeCellIds(s: NotebookState, from?: string): string[] {
  const start = from ? Math.max(0, indexOf(s, from)) : 0;
  return s.nb.cells.slice(start).filter((c) => c.cell_type === "code" && c.source.trim() !== "").map((c) => c.id);
}
