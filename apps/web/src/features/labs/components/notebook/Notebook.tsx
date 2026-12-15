"use client";

/**
 * The AI Notebook editor (plan §5.3, step N3): a Colab-style notebook on the Jupyter protocol.
 * - Cells: code and text; one Monaco editor for the selected cell, colourised code elsewhere.
 * - Jupyter's keys: Shift/Ctrl/Alt+Enter in edit mode; A, B, DD, Z, M, Y, J/K, Enter, II and ? in command mode.
 * - Outputs follow decision D6 (sanitised HTML, never JavaScript).
 * - Autosave 2 s after the last change and right after each cell ends, with `ifMatch`: a file changed elsewhere
 *   (JupyterLab) asks "Keep mine / Load theirs" instead of overwriting it.
 * - Step N4: the out-of-memory and crash cards (`kernel_died`), "Open in JupyterLab" (practice), and what the
 *   workspace needs for the Variables panel and the slow-cell status bar (`NotebookStatus`).
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleHelp, Eraser, ExternalLink, FileText, MemoryStick, Play, Plus, RotateCcw, Square, X } from "lucide-react";
import { fill, labsCopy } from "@/components/labs/copy";
import { cn } from "@/lib/cn";
import { LabsApiError } from "../../api/client";
import { labsApi } from "../../api/endpoints";
import { labsKeys } from "../../api/queries";
import { codeCellIds, initialState, notebookReducer } from "../../notebook/model";
import { type Nb, NotebookFormatError, parseNotebook, serializeNotebook } from "../../notebook/nbformat";
import type { KernelState } from "../../transport/kernel";
import { labButton } from "../common/buttons";
import LabDialog from "../common/LabDialog";
import Cell, { type CellActions } from "./Cell";
import type { RunKind } from "./CellEditor";
import { useKernel } from "./useKernel";

const n = labsCopy.notebook;
type Say = (text: string, tone?: "info" | "error") => void;

export interface NotebookStatus {
  kernel: KernelState;
  version?: string;
  dirty: boolean;
  kernelId?: string;
  /** Bumps when the kernel's variables may have changed (a cell ended, a restart, a death): the panel asks again. */
  varsVersion: number;
  /** The running cell: its number on screen and when it started. */
  running?: { n: number; since: number };
  interrupt?(): void;
  /**
   * Saves now, before an assessment check or submit (plan §5.4: checks run the saved notebook). True when the lab's
   * file is what the student sees. Stable across renders.
   */
  flush?(): Promise<boolean>;
}

/** The lab's report that a kernel died (`kernel_died`); a new object for each event. */
export interface KernelDeath { kernelId: string; reason: "oom" | "crash" }

export async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export default function NotebookTab({ sessionId, path, active, practice, onMessage, onStatus, onOpenAsText, kernelDied, jupyterLab, memLimitMb }: {
  sessionId: string; path: string; active: boolean; practice: boolean; onMessage: Say;
  onStatus?(s: NotebookStatus): void; onOpenAsText?(): void;
  kernelDied?: KernelDeath; jupyterLab?: boolean; memLimitMb?: number;
}) {
  const file = useQuery({ queryKey: labsKeys.file(sessionId, path), queryFn: () => labsApi.readFile(sessionId, path), staleTime: Infinity });
  // The editor keeps its own state once it has the file; later cache updates (our own saves) do not reload it.
  const [first, setFirst] = useState<string>();
  if (first === undefined && file.data !== undefined) setFirst(file.data);
  const parsed = useMemo(() => {
    if (first === undefined) return null;
    try { return { nb: parseNotebook(first) }; } catch (e) { return { error: e instanceof NotebookFormatError ? e.message : String(e) }; }
  }, [first]);

  if (file.isError && first === undefined) return <p className="p-6 text-body text-term-text">{labsCopy.common.something_wrong}</p>;
  if (!parsed) return <p className="p-6 text-body text-term-text">{n.loading}</p>;
  if ("error" in parsed) {
    return (
      <div className="space-y-3 p-6 text-body text-term-text" role="alert">
        <p>{fill(n.not_notebook, { reason: parsed.error ?? "" })}</p>
        {onOpenAsText && <button type="button" className={labButton.secondary} onClick={onOpenAsText}><FileText className="h-4 w-4" aria-hidden />{n.open_as_text}</button>}
      </div>
    );
  }
  return <NotebookEditor sessionId={sessionId} path={path} active={active} practice={practice} initialText={first!} nb={parsed.nb!} onMessage={onMessage} onStatus={onStatus}
    kernelDied={kernelDied} jupyterLab={jupyterLab} memLimitMb={memLimitMb} />;
}

const memText = (mb: number) => (mb >= 1024 ? `${Math.round((mb / 1024) * 10) / 10} GB` : `${Math.round(mb)} MB`);

function NotebookEditor({ sessionId, path, active, practice, initialText, nb, onMessage, onStatus, kernelDied, jupyterLab, memLimitMb }: {
  sessionId: string; path: string; active: boolean; practice: boolean; initialText: string; nb: Nb; onMessage: Say; onStatus?(s: NotebookStatus): void;
  kernelDied?: KernelDeath; jupyterLab?: boolean; memLimitMb?: number;
}) {
  const qc = useQueryClient();
  const [s, dispatch] = useReducer(notebookReducer, nb, initialState);
  // Handlers read the latest state and kernel through refs. Layout effects update them during the commit, so a click
  // can never see the new screen (say "Python ready") while the refs still hold the old values.
  const sRef = useRef(s);
  useLayoutEffect(() => { sRef.current = s; });
  const kernel = useKernel(sessionId, path, useCallback((t: string) => onMessage(t), [onMessage]));
  const kernelRef = useRef(kernel.client);
  useLayoutEffect(() => { kernelRef.current = kernel.client; });

  // ---------------------------------------------------------------- saving
  const saved = useRef<{ text: string; hash?: string }>({ text: initialText });
  const [savedVersion, setSavedVersion] = useState(0);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(0);   // bumps on each failure, so a retry is scheduled
  const [conflict, setConflict] = useState(false);
  const busy = useRef(false);
  const again = useRef(false);
  const soon = useRef(false);

  useEffect(() => {
    let live = true;
    sha256(initialText).then((h) => { if (live && saved.current.text === initialText) saved.current.hash = h; });
    return () => { live = false; };
  }, [initialText]);

  const save = useCallback(async (force = false) => {
    if (busy.current) { again.current = true; return; }
    const st = sRef.current;
    const text = serializeNotebook(st.nb);
    if (text === saved.current.text && !force) { setSavedVersion(st.version); return; }
    busy.current = true;
    setSaving(true);
    try {
      await labsApi.writeFile(sessionId, path, text, force ? undefined : saved.current.hash);
      saved.current = { text, hash: await sha256(text) };
      qc.setQueryData(labsKeys.file(sessionId, path), text);
      setSavedVersion(st.version);
      setSaveError(0);
      setConflict(false);
    } catch (e) {
      if (e instanceof LabsApiError && e.code === "CONFLICT") setConflict(true);
      else { setSaveError((x) => { if (!x) onMessage(n.save_failed, "error"); return x + 1; }); }
    } finally {
      busy.current = false;
      setSaving(false);
      if (again.current) { again.current = false; setTimeout(() => void saveRef.current(), 0); }   // edits made while it saved
    }
  }, [sessionId, path, qc, onMessage]);
  const saveRef = useRef(save);
  useEffect(() => { saveRef.current = save; });
  const flush = useCallback(async () => {
    for (let i = 0; busy.current && i < 100; i++) await new Promise((r) => setTimeout(r, 50));   // a save is going: wait for it
    await saveRef.current();
    return saved.current.text === serializeNotebook(sRef.current.nb);
  }, []);

  useEffect(() => {
    if (conflict || s.version === savedVersion) return;
    const wait = saveError ? 10_000 : soon.current ? 0 : 2000;
    soon.current = false;
    const t = setTimeout(() => void save(), wait);
    return () => clearTimeout(t);
  }, [s.version, savedVersion, conflict, saveError, save]);

  const loadTheirs = async () => {
    try {
      const text = await labsApi.readFile(sessionId, path);
      const theirs = parseNotebook(text);
      saved.current = { text, hash: await sha256(text) };
      qc.setQueryData(labsKeys.file(sessionId, path), text);
      dispatch({ type: "load", nb: theirs });
      setSavedVersion(sRef.current.version + 1);
      setConflict(false);
    } catch { onMessage(labsCopy.common.something_wrong, "error"); }
  };

  const dirty = s.version !== savedVersion || conflict || saveError > 0;
  // ---------------------------------------------------------------- kernel deaths (plan §5.3: the out-of-memory card)
  const [death, setDeath] = useState<KernelDeath | { kernelId?: string; reason: "crash" } | null>(null);
  // The Variables panel asks again whenever a cell ends or the kernel loses its state.
  const [varsVersion, bumpVars] = useReducer((x: number) => x + 1, 0);
  const [seenDeath, setSeenDeath] = useState<KernelDeath>();
  if (kernelDied && kernelDied !== seenDeath && kernelDied.kernelId === kernel.kernelId) {
    setSeenDeath(kernelDied);
    setDeath(kernelDied);
  }
  useEffect(() => {
    if (!death) return;
    kernelRef.current?.markDead();
    bumpVars();
  }, [death]);
  const [deadSeen, setDeadSeen] = useState(false);   // the socket said "dead" before the lab said why
  if (kernel.state === "dead" && !deadSeen) { setDeadSeen(true); if (!death) setDeath({ kernelId: kernel.kernelId, reason: "crash" }); }
  if (kernel.state !== "dead" && deadSeen) setDeadSeen(false);

  const runningIdx = s.nb.cells.findIndex((c) => s.run[c.id]?.status === "running");
  const runningSince = runningIdx >= 0 ? s.run[s.nb.cells[runningIdx].id]?.startedAt : undefined;
  const interruptRef = useRef<() => void>(() => {});
  const stableInterrupt = useCallback(() => interruptRef.current(), []);
  useEffect(() => {
    onStatus?.({
      kernel: kernel.state, version: kernel.version, dirty, kernelId: kernel.kernelId, varsVersion,
      running: runningIdx >= 0 && runningSince !== undefined ? { n: runningIdx + 1, since: runningSince } : undefined,
      interrupt: stableInterrupt,
      flush,
    });
  }, [onStatus, kernel.state, kernel.version, kernel.kernelId, dirty, varsVersion, runningIdx, runningSince, stableInterrupt, flush]);

  // ---------------------------------------------------------------- running
  const runIds = useCallback((ids: string[], latest?: { id: string; source: string }) => {
    const client = kernelRef.current;
    if (!client) return;
    for (const id of ids) {
      const cell = sRef.current.nb.cells.find((c) => c.id === id);
      if (!cell || cell.cell_type !== "code") continue;
      dispatch({ type: "queued", id });
      const { done } = client.execute(latest?.id === id ? latest.source : cell.source, {
        onStart: (count) => dispatch({ type: "started", id, executionCount: count, at: Date.now() }),
        onOutput: (output) => dispatch({ type: "output", id, output }),
        onClear: () => dispatch({ type: "clear", id }),
      });
      void done.then((result) => {
        soon.current = true;
        dispatch({ type: "finished", id, result, at: Date.now() });
        bumpVars();
        // a cell may have written files (model.joblib, predictions.csv): the file panel looks again
        void qc.invalidateQueries({ queryKey: [...labsKeys.session(sessionId), "tree"] });
      });
    }
  }, [qc, sessionId]);

  const runCell = useCallback((id: string, kind: RunKind, source?: string) => {
    const st = sRef.current;
    const i = st.nb.cells.findIndex((c) => c.id === id);
    if (i < 0) return;
    // From the editor: its text now. Monaco's change events reach React a little later, so the state may lag
    // fast typing by a few characters; the cell must run what is on screen.
    if (source !== undefined && source !== st.nb.cells[i].source) dispatch({ type: "edit", id, source });
    if (st.nb.cells[i].cell_type === "code") runIds([id], source !== undefined ? { id, source } : undefined);
    if (kind === "insert" || (kind === "next" && i === st.nb.cells.length - 1)) {
      dispatch({ type: "select", id });
      dispatch({ type: "insert", where: "below", edit: true });
    } else if (kind === "next") {
      dispatch({ type: "select", id: st.nb.cells[i + 1].id, mode: "command" });
    } else {
      dispatch({ type: "select", id, mode: "command" });
    }
  }, [runIds]);

  const [confirmRestart, setConfirmRestart] = useState<null | "restart" | "restart-run">(null);
  const [showKeys, setShowKeys] = useState(false);
  const restart = async (thenRunAll: boolean) => {
    setConfirmRestart(null);
    setDeath(null);
    const client = kernelRef.current;
    if (!client) return;
    try {
      await client.restart();
      bumpVars();
      dispatch({ type: "kernelReset" });
      if (thenRunAll) runIds(codeCellIds(sRef.current));
    } catch { onMessage(labsCopy.common.something_wrong, "error"); }
  };
  const interrupt = () => { kernelRef.current?.interrupt().catch(() => onMessage(labsCopy.common.something_wrong, "error")); };
  useLayoutEffect(() => { interruptRef.current = interrupt; });

  // "Open in JupyterLab" (practice, D2): the tab opens at once (so no popup blocker stops it), the notebook is saved,
  // then the tab goes to the one-time link.
  const openJupyterLab = async () => {
    const w = window.open("", "_blank");
    if (w) w.opener = null;
    try {
      if (dirty && !conflict) await saveRef.current();
      const link = await labsApi.jupyterLabLink(sessionId, path);
      if (w) w.location.href = link.url;
      else window.open(link.url, "_blank", "noopener");
    } catch {
      w?.close();
      onMessage(n.jupyterlab_failed, "error");
    }
  };

  // ---------------------------------------------------------------- keyboard and focus
  const root = useRef<HTMLDivElement>(null);
  const lastKey = useRef<{ key: string; at: number }>({ key: "", at: 0 });
  useEffect(() => {
    if (active && s.mode === "command") root.current?.focus({ preventScroll: true });
  }, [active, s.mode, s.selected]);
  useEffect(() => {
    if (!s.selected) return;
    const el = [...(root.current?.querySelectorAll<HTMLElement>("[data-cell-id]") ?? [])].find((x) => x.dataset.cellId === s.selected);
    el?.scrollIntoView?.({ block: "nearest" });
  }, [s.selected]);

  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") { e.preventDefault(); void save(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, save]);

  const onCommandKey = (e: React.KeyboardEvent) => {
    if (s.mode !== "command" || e.target !== root.current) return;
    const id = s.selected;
    const twice = (k: string) => {
      const hit = lastKey.current.key === k && Date.now() - lastKey.current.at < 600;
      lastKey.current = hit ? { key: "", at: 0 } : { key: k, at: Date.now() };
      return hit;
    };
    const k = e.key;
    let handled = true;
    if (k === "Enter" && (e.shiftKey || e.ctrlKey || e.altKey || e.metaKey)) { if (id) runCell(id, e.shiftKey ? "next" : e.altKey ? "insert" : "stay"); }
    else if (k === "Enter") { if (id) dispatch({ type: "select", id, mode: "edit" }); }
    else if (e.ctrlKey || e.metaKey || e.altKey) handled = false;
    else if (k === "a" || k === "A") dispatch({ type: "insert", where: "above" });
    else if (k === "b" || k === "B") dispatch({ type: "insert", where: "below" });
    else if (k === "d" || k === "D") { if (twice("d") && id) dispatch({ type: "remove", id }); }
    else if (k === "i" || k === "I") { if (twice("i")) interrupt(); }
    else if (k === "z" || k === "Z") dispatch({ type: "undoRemove" });
    else if (k === "m" || k === "M") { if (id) dispatch({ type: "setType", id, cellType: "markdown" }); }
    else if (k === "y" || k === "Y") { if (id) dispatch({ type: "setType", id, cellType: "code" }); }
    else if (k === "ArrowDown" || k === "j" || k === "J") dispatch({ type: "selectNext" });
    else if (k === "ArrowUp" || k === "k" || k === "K") dispatch({ type: "selectPrev" });
    else if (k === "?") setShowKeys(true);
    else handled = false;
    if (handled) e.preventDefault();
  };

  const actions: CellActions = useMemo(() => ({
    select: (id, edit) => dispatch({ type: "select", id, mode: edit ? "edit" : "command" }),
    edit: (id, source) => dispatch({ type: "edit", id, source }),
    run: (id, kind, source) => runCell(id, kind, source),
    escape: () => dispatch({ type: "mode", mode: "command" }),
    move: (id, by) => dispatch({ type: "move", id, by }),
    remove: (id) => dispatch({ type: "remove", id }),
    setType: (id, cellType) => dispatch({ type: "setType", id, cellType }),
  }), [runCell]);

  const ready = !!kernel.client && !["failed", "dead", "closed", "connecting"].includes(kernel.state);
  const anyRunning = Object.values(s.run).some((r) => r.status === "running" || r.status === "queued");
  const saveText = conflict ? n.save_state.error : saving ? n.save_state.saving : saveError ? n.save_state.error : dirty ? n.save_state.unsaved : n.save_state.saved;
  const kernelText = n.kernel[kernel.state as keyof typeof n.kernel] ?? kernel.state;
  const bar = "flex items-center gap-1 rounded-tile px-2 py-1 text-label text-term-text hover:bg-term-line disabled:opacity-40";

  return (
    <div className="flex h-full min-h-0 flex-col bg-term-bg" data-testid="notebook" data-kernel={kernel.state}>
      <div className="flex flex-wrap items-center gap-1 border-b border-term-line bg-term-chrome px-2 py-1" role="toolbar" aria-label={path}>
        <button type="button" className={bar} onClick={() => dispatch({ type: "insert", where: "below", edit: true })} aria-label={n.add_code_label} data-testid="nb-add-code"><Plus className="h-3.5 w-3.5" aria-hidden />{n.add_code}</button>
        <button type="button" className={bar} onClick={() => dispatch({ type: "insert", where: "below", cellType: "markdown", edit: true })} aria-label={n.add_text_label} data-testid="nb-add-text"><Plus className="h-3.5 w-3.5" aria-hidden />{n.add_text}</button>
        <span className="mx-1 h-4 w-px bg-term-line" aria-hidden />
        <button type="button" className={bar} disabled={!ready} onClick={() => runIds(codeCellIds(s))} data-testid="nb-run-all"><Play className="h-3.5 w-3.5" aria-hidden />{n.run_all}</button>
        <button type="button" className={bar} disabled={!ready || !anyRunning} onClick={interrupt} data-testid="nb-interrupt"><Square className="h-3.5 w-3.5" aria-hidden />{n.interrupt}</button>
        <button type="button" className={bar} disabled={!kernel.client} onClick={() => setConfirmRestart("restart")} data-testid="nb-restart"><RotateCcw className="h-3.5 w-3.5" aria-hidden />{n.restart}</button>
        <button type="button" className={bar} onClick={() => dispatch({ type: "clearOutputs" })} data-testid="nb-clear"><Eraser className="h-3.5 w-3.5" aria-hidden />{n.clear_outputs}</button>
        <div className="ml-auto flex items-center gap-3 font-mono text-caption text-term-text">
          <span className="opacity-70" data-testid="nb-save-state">{saveText}</span>
          <span className="flex items-center gap-1.5" role="status" data-testid="nb-kernel-state">
            <span className={cn("h-2 w-2 rounded-full", kernel.state === "idle" ? "bg-term-prompt" : ["failed", "dead"].includes(kernel.state) ? "bg-danger" : "bg-warning")} aria-hidden />
            {kernelText}
            {kernel.state === "failed" && <button type="button" className="underline" onClick={kernel.retry}>{n.retry}</button>}
          </span>
          {jupyterLab && practice && (
            <button type="button" className={bar} onClick={() => void openJupyterLab()} aria-label={n.open_jupyterlab_label} title={n.open_jupyterlab_label} data-testid="nb-open-jupyterlab">
              {n.open_jupyterlab}<ExternalLink className="h-3.5 w-3.5" aria-hidden />
            </button>
          )}
          <button type="button" className={bar} onClick={() => setShowKeys(true)} aria-label={n.keys_open} title={n.keys_open}><CircleHelp className="h-3.5 w-3.5" aria-hidden /></button>
        </div>
      </div>
      {kernel.state === "reconnecting" && <p role="status" className="bg-warning-soft px-4 py-2 text-label text-warning" data-testid="nb-reconnecting">{n.kernel.reconnecting}</p>}

      {death && (
        <div role="alert" className="mx-2 mt-3 rounded-card border border-danger bg-danger-soft px-4 py-3 text-body text-ink" data-testid="nb-kernel-died" data-reason={death.reason}>
          <div className="flex items-start gap-3">
            <MemoryStick className="mt-0.5 h-5 w-5 shrink-0 text-danger" aria-hidden />
            <div className="min-w-0 flex-1 space-y-1">
              <p className="font-semibold text-danger">{death.reason === "oom" ? fill(n.oom_title, { mem: memText(memLimitMb ?? 4096) }) : n.crash_title}</p>
              <p>{death.reason === "oom" ? n.oom_body : n.crash_body}</p>
              {death.reason === "oom" && <p className="text-label text-ink-soft">{n.oom_tip}</p>}
              <div className="flex flex-wrap gap-2 pt-2">
                <button type="button" className={labButton.secondary} onClick={() => void restart(false)} data-testid="nb-died-restart">{n.restart}</button>
                <button type="button" className={labButton.action} onClick={() => void restart(true)} data-testid="nb-died-restart-run">{n.restart_run_all}</button>
              </div>
            </div>
            {kernel.state !== "dead" && (
              <button type="button" onClick={() => setDeath(null)} aria-label={labsCopy.common.close} className="rounded-tile p-1 text-muted hover:bg-surface"><X className="h-4 w-4" aria-hidden /></button>
            )}
          </div>
        </div>
      )}

      <div ref={root} tabIndex={0} onKeyDown={onCommandKey} className="min-h-0 flex-1 space-y-2 overflow-y-auto px-2 py-4 outline-none" data-testid="nb-cells" data-mode={s.mode}>
        {s.nb.cells.map((cell, i) => (
          <Cell key={cell.id} cell={cell} index={i} count={s.nb.cells.length} run={s.run[cell.id]} selected={cell.id === s.selected}
            editing={cell.id === s.selected && s.mode === "edit"} kernel={kernel.client} practice={practice} uriBase={`nb://${sessionId}/${path}`} loads={s.loads} actions={actions} />
        ))}
        <div className="flex justify-center gap-2 pt-2">
          <button type="button" className={bar} onClick={() => dispatch({ type: "insert", where: "end", edit: true })} data-testid="nb-add-code-end"><Plus className="h-3.5 w-3.5" aria-hidden />{n.add_code}</button>
          <button type="button" className={bar} onClick={() => dispatch({ type: "insert", where: "end", cellType: "markdown", edit: true })}><Plus className="h-3.5 w-3.5" aria-hidden />{n.add_text}</button>
        </div>
      </div>

      {confirmRestart && (
        <LabDialog title={n.restart_title} onClose={() => setConfirmRestart(null)} testId="nb-restart-dialog"
          actions={<>
            <button type="button" className={labButton.secondary} onClick={() => setConfirmRestart(null)}>{labsCopy.common.cancel}</button>
            <button type="button" className={labButton.secondary} onClick={() => void restart(true)} data-testid="nb-restart-run">{n.restart_run_all}</button>
            <button type="button" className={labButton.danger} onClick={() => void restart(false)} data-testid="nb-restart-confirm">{n.restart}</button>
          </>}>
          <p>{n.restart_body}</p>
        </LabDialog>
      )}
      {conflict && (
        <LabDialog title={n.conflict_title} testId="nb-conflict"
          actions={<>
            <button type="button" className={labButton.secondary} onClick={() => void loadTheirs()} data-testid="nb-load-theirs">{n.load_theirs}</button>
            <button type="button" className={labButton.action} onClick={() => void save(true)} data-testid="nb-keep-mine">{n.keep_mine}</button>
          </>}>
          <p>{n.conflict_body}</p>
        </LabDialog>
      )}
      {showKeys && (
        <LabDialog title={n.keys_title} onClose={() => setShowKeys(false)} testId="nb-keys"
          actions={<button type="button" className={labButton.secondary} onClick={() => setShowKeys(false)}>{labsCopy.common.close}</button>}>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-body">
            {n.keymap.map(([k, what]) => <div key={k} className="contents"><dt className="font-mono text-label">{k}</dt><dd>{what}</dd></div>)}
          </dl>
        </LabDialog>
      )}
    </div>
  );
}
