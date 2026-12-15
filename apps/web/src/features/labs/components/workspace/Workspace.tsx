"use client";

/**
 * The lab workspace. Practice (S3, UI reference p4 Linux, p5 Docker & K8s): time, resources, Extend, Reset, Stop;
 * file panel; terminals and open files. Assessment (S6, p8): timer, Submit for grading; task panel; terminals plus
 * a read-only Files tab (transfer is off). Docker & K8s adds the YAML, Cluster and Logs tabs; Cloud adds Console,
 * Credentials and (practice only) Cost, and its practice bar shows the cloud's summary and Reset cloud in place of
 * Reset machine (AI_NOTEBOOK_AND_CLOUD_LABS_PLAN.md §5.5). Terminals stay mounted while hidden, so switching tabs
 * keeps their screen.
 */
import { useCallback, useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Cloud, FileText, Loader2, NotebookPen, Plus, RotateCcw, Square, TerminalSquare, Timer, X } from "lucide-react";
import { Badge } from "@/components/ui";
import { fill, labError, labsCopy } from "@/components/labs/copy";
import { cn } from "@/lib/cn";
import { LabsApiError } from "../../api/client";
import { labsApi } from "../../api/endpoints";
import { useExtendSession, useResetCloud, useResetMachine, useStopSession } from "../../api/mutations";
import { labsKeys, useAssessment, usePracticeEnvs } from "../../api/queries";
import type { AssessmentForStudent, LabSession } from "../../api/schemas";
import { fmtRunTime, fmtTime } from "../../lib/format";
import { labRoutes } from "../../lib/routes";
import { useNow } from "../../lib/useNow";
import type { useSessionEvents } from "../../lib/useSessionEvents";
import { MAX_TRIES, type TransportStatus } from "../../transport";
import TaskPanel from "../assessment/TaskPanel";
import { labButton } from "../common/buttons";
import LabDialog from "../common/LabDialog";
import LabToast from "../common/LabToast";
import type { NotebookStatus } from "../notebook/Notebook";
import { DatasetsSection, VariablesSection } from "../notebook/NotebookSide";

import FilePanel from "./FilePanel";
import IdleDialog, { mmss } from "./IdleDialog";
import { ViewingBanner, ViewRequestDialog } from "./Viewing";

const c = labsCopy.workspace;
const ac = labsCopy.assessment;
const blank = () => <div className="h-full bg-term-bg" />;
const LabTerminal = dynamic(() => import("./LabTerminal"), { ssr: false, loading: blank });
const FileEditor = dynamic(() => import("./FileEditor"), { ssr: false, loading: blank });
const YamlTab = dynamic(() => import("./YamlTab"), { ssr: false, loading: blank });
const ClusterTab = dynamic(() => import("./ClusterTab"), { ssr: false, loading: blank });
const LogsTab = dynamic(() => import("./LogsTab"), { ssr: false, loading: blank });
const NotebookTab = dynamic(() => import("../notebook/Notebook"), { ssr: false, loading: blank });
const ConsoleTab = dynamic(() => import("./CloudTabs").then((m) => m.ConsoleTab), { ssr: false, loading: blank });
const CredentialsTab = dynamic(() => import("./CloudTabs").then((m) => m.CredentialsTab), { ssr: false, loading: blank });
const CostTab = dynamic(() => import("./CloudTabs").then((m) => m.CostTab), { ssr: false, loading: blank });

type Tool = "files" | "yaml" | "cluster" | "logs" | "console" | "credentials" | "cost";
const cc = labsCopy.cloud;
const TOOL_LABEL: Record<Tool, string> = {
  files: ac.files, yaml: c.yaml, cluster: c.cluster, logs: c.logs, console: cc.console, credentials: cc.credentials, cost: cc.cost,
};
/** The fixed tabs after the divider, per kind and mode (plan §5.5, §5.6: the Cost tab is hidden in assessments). */
export function toolsFor(s: Pick<LabSession, "kind" | "mode">): Tool[] {
  return [
    ...(s.mode === "assessment" ? ["files" as const] : []),
    ...(s.kind === "docker_k8s" ? ["yaml", "cluster", "logs"] as const : []),
    ...(s.kind === "cloud" ? ["console", "credentials", ...(s.mode === "practice" ? ["cost" as const] : [])] as const : []),
  ];
}
type Tab = { type: "term"; id: string; name: string } | { type: "file"; path: string } | { type: "notebook"; path: string } | { type: "tool"; tool: Tool };
const tabKey = (t: Tab) => (t.type === "term" ? `term:${t.id}` : t.type === "file" ? `file:${t.path}` : t.type === "notebook" ? `nb:${t.path}` : `tool:${t.tool}`);
const nc = labsCopy.notebook;

/** The tabs a lab opens with: AI Notebook opens its notebook first (plan §5.3, §5.4), then the terminals. */
function firstTabs(s: LabSession): Tab[] {
  const terms = s.terminals.map((t) => ({ type: "term" as const, id: t.terminalId, name: t.name }));
  return s.kind === "ai_notebook" && s.notebook?.defaultPath ? [{ type: "notebook", path: s.notebook.defaultPath }, ...terms] : terms;
}

const KIND_LINE: Record<LabSession["kind"], string> = {
  linux: ac.kind_line_linux, docker_k8s: ac.kind_line_docker, ai_notebook: ac.kind_line_notebook, cloud: ac.kind_line_cloud,
};
type Events = ReturnType<typeof useSessionEvents>;
type Say = (text: string, tone?: "info" | "error") => void;

export function fmtDuration(ms: number): string {
  const min = Math.max(0, Math.floor(ms / 60_000));
  const h = Math.floor(min / 60);
  return h ? `${h} h ${min % 60} min` : `${min} min`;
}
const mem = (mb: number) => (mb >= 1024 ? `${Math.round((mb / 1024) * 10) / 10} GB` : `${Math.round(mb)} MB`);
/** "210 / 512 MB", "0.4 / 2 GB": both sides in the limit's unit, as the reference writes them. */
/** [4] → "4", [1, 2, 3] → "1, 2 and 3". */
export function listNumbers(ns: number[]): string {
  return ns.length < 2 ? ns.join("") : `${ns.slice(0, -1).join(", ")} ${ac.and} ${ns[ns.length - 1]}`;
}

export const memPair = (usedMb: number, limitMb: number) => {
  if (limitMb < 1024) return `${Math.round(usedMb)} / ${Math.round(limitMb)} MB`;
  const gb = (n: number) => Math.round((n / 1024) * 10) / 10;
  return `${gb(usedMb)} / ${gb(limitMb)} GB`;
};

export default function Workspace({ session: s, skewMs, events }: { session: LabSession; skewMs: number; events: Events }) {
  const assessment = useAssessment(s.assessmentId ?? "");
  const a = s.mode === "assessment" ? assessment.data : undefined;
  const env = usePracticeEnvs().data?.find((e) => e.kind === s.kind);
  const stop = useStopSession();
  const [tabs, setTabs] = useState<Tab[]>(() => firstTabs(s));
  const [activeKey, setActiveKey] = useState(() => { const t = firstTabs(s)[0]; return t ? tabKey(t) : ""; });
  const [nbStatus, setNbStatus] = useState<Record<string, NotebookStatus>>({});
  const [visited, setVisited] = useState<Set<string>>(() => new Set());
  const [dirty, setDirty] = useState<Record<string, boolean>>({});
  const [conn, setConn] = useState<Record<string, { status: TransportStatus; tryNo?: number; ms?: number }>>({});
  const [generation, setGeneration] = useState(0);          // bumped by Reset and Retry: remounts the terminals
  const [confirm, setConfirm] = useState<"reset" | "reset_cloud" | "stop" | "submit" | null>(null);
  const [toast, setToast] = useState<{ text: string; tone: "info" | "error" } | null>(null);
  const [closedMessageAt, setClosedMessageAt] = useState<string>();
  const clearToast = useCallback(() => setToast(null), []);
  const say: Say = useCallback((text, tone = "info") => setToast({ text, tone }), []);
  const { dismiss } = events;
  const dismissViewRequest = useCallback(() => dismiss("viewRequest"), [dismiss]);

  const tools = toolsFor(s);
  const allTabs: Tab[] = [...tabs, ...tools.map((tool) => ({ type: "tool" as const, tool }))];
  const active = allTabs.find((t) => tabKey(t) === activeKey) ?? allTabs[0];
  const activeTerm = active?.type === "term" ? conn[active.id] : Object.values(conn)[0];
  const selectTab = (t: Tab) => {
    setActiveKey(tabKey(t));
    if (t.type === "tool") setVisited((v) => (v.has(t.tool) ? v : new Set(v).add(t.tool)));
  };
  // a new message from the trainer shows again even after the last one was closed
  const messageOpen = !!s.trainerMessage && closedMessageAt !== s.trainerMessage.at;

  const openFile = (path: string, asText = false) => {
    const t: Tab = s.kind === "ai_notebook" && path.endsWith(".ipynb") && !asText ? { type: "notebook", path } : { type: "file", path };
    if (!tabs.some((x) => tabKey(x) === tabKey(t))) setTabs((xs) => [...xs, t]);
    setActiveKey(tabKey(t));
  };
  const newTerminal = async () => {
    try {
      const n = tabs.filter((t) => t.type === "term").length + 1;
      const g = await labsApi.openTerminal(s.sessionId, { name: fill(c.terminal, { n }) });
      setTabs((xs) => [...xs, { type: "term", id: g.terminalId, name: fill(c.terminal, { n }) }]);
      setActiveKey(`term:${g.terminalId}`);
    } catch { say(labsCopy.common.something_wrong, "error"); }
  };
  const closeTab = (t: Tab) => {
    if (t.type === "term") labsApi.closeTerminal(s.sessionId, t.id).catch(() => {});
    const rest = tabs.filter((x) => tabKey(x) !== tabKey(t));
    setTabs(rest);
    if (activeKey === tabKey(t)) setActiveKey(rest[0] ? tabKey(rest[0]) : "");
  };
  const setTermStatus = (id: string) => (status: TransportStatus, tryNo?: number) => setConn((m) => ({ ...m, [id]: { ...m[id], status, tryNo } }));
  const setTermLatency = (id: string) => (ms: number) => setConn((m) => ({ ...m, [id]: { ...m[id], status: m[id]?.status ?? "open", ms } }));
  const remount = () => { setConn({}); setGeneration((g) => g + 1); };

  const termCount = tabs.filter((t) => t.type === "term").length;
  const fileTabs = tabs.filter((t) => t.type === "file" || t.type === "notebook").length;
  const activeNb = active?.type === "notebook" ? nbStatus[active.path] : undefined;
  // the Variables panel follows the notebook on screen, or the last one shown while a terminal is in front
  const [lastNbPath, setLastNbPath] = useState<string>();
  if (active?.type === "notebook" && active.path !== lastNbPath) setLastNbPath(active.path);
  const panelNb = activeNb ?? (lastNbPath && tabs.some((t) => t.type === "notebook" && t.path === lastNbPath) ? nbStatus[lastNbPath] : undefined);
  const notebookStatus = (path: string) => (st: NotebookStatus) => setNbStatus((m) => {
    const old = m[path];
    const same = old && old.kernel === st.kernel && old.version === st.version && old.dirty === st.dirty && old.kernelId === st.kernelId
      && old.varsVersion === st.varsVersion && old.running?.n === st.running?.n && old.running?.since === st.running?.since;
    return same ? m : { ...m, [path]: st };
  });
  const notebookLab = s.kind === "ai_notebook";
  const notebookPanels = notebookLab ? <><DatasetsSection sessionId={s.sessionId} onMessage={say} /><VariablesSection sessionId={s.sessionId} nb={panelNb} /></> : undefined;
  // Checks and submit grade the saved notebook (plan §5.4): save every open notebook first.
  const saveNotebooks = async () => {
    const saved = await Promise.all(Object.values(nbStatus).map((st) => st.flush?.() ?? Promise.resolve(true)));
    if (saved.some((ok) => !ok)) say(ac.save_before_check_failed, "error");
  };

  return (
    <div className="flex h-[calc(100dvh-6.5rem)] min-h-[520px] lg:h-[calc(100dvh-1.25rem)] flex-col overflow-hidden rounded-card border border-line bg-surface shadow-card" lang="en"
      data-testid={s.mode === "assessment" ? "assessment-workspace" : "lab-workspace"}>
      {s.mode === "assessment"
        ? <AssessmentBar s={s} a={a} skewMs={skewMs} onSubmit={() => setConfirm("submit")} />
        : <PracticeBar s={s} title={env?.title ?? labsCopy.kinds[s.kind]} skewMs={skewMs} onReset={() => setConfirm(s.kind === "cloud" ? "reset_cloud" : "reset")} onStop={() => setConfirm("stop")} />}
      {events.viewing && <ViewingBanner trainerName={events.viewing.trainerName} startedAt={events.viewing.startedAt} />}
      {a && <AssessmentStrips a={a} events={events} />}

      <div className={cn("grid min-h-0 flex-1 grid-cols-1", s.mode === "assessment" ? "md:grid-cols-[340px_1fr]" : "md:grid-cols-[240px_1fr]")}>
        <div className="hidden min-h-0 border-r border-line md:block">
          {s.mode === "assessment"
            ? a && <TaskPanel a={a} onMessage={say} beforeCheck={notebookLab ? saveNotebooks : undefined} extra={notebookPanels} />
            : <FilePanel sessionId={s.sessionId} kind={s.kind} openPath={active?.type === "file" || active?.type === "notebook" ? active.path : undefined} onOpen={(p) => openFile(p)} onMessage={say}
                extra={notebookPanels} />}
        </div>
        <div className="flex min-h-0 min-w-0 flex-col bg-term-bg">
          <div className="flex items-stretch overflow-x-auto border-b border-term-line bg-term-chrome" role="tablist">
            {allTabs.map((t, i) => {
              const key = tabKey(t);
              const isActive = key === tabKey(active!);
              const label = t.type === "term" ? t.name : t.type === "file" || t.type === "notebook" ? t.path.split("/").pop()! : TOOL_LABEL[t.tool];
              const count = t.type === "tool" && t.tool === "console" ? s.resources?.cloudResourceCount : undefined;
              const unsaved = (t.type === "file" && dirty[t.path]) || (t.type === "notebook" && nbStatus[t.path]?.dirty);
              const firstTool = t.type === "tool" && allTabs[i - 1]?.type !== "tool";
              const closable = (t.type === "term" && termCount > 1) || t.type === "file" || t.type === "notebook";
              return (
                <div key={key} className={cn("flex items-center", firstTool && "ml-2 border-l border-term-line pl-2")}>
                  {firstTool && (
                    <button type="button" onClick={newTerminal} aria-label={c.new_terminal} title={c.new_terminal} className="mr-2 px-1 text-term-text opacity-70 hover:opacity-100" data-testid="new-terminal">
                      <Plus className="h-4 w-4" aria-hidden />
                    </button>
                  )}
                  <button type="button" role="tab" aria-selected={isActive} onClick={() => selectTab(t)} data-testid={`tab-${key}`}
                    className={cn("flex items-center gap-1.5 px-3 py-2 font-mono text-label text-term-text", isActive ? "bg-term-bg" : "opacity-70 hover:opacity-100")}>
                    {t.type === "term" ? <TerminalSquare className="h-3.5 w-3.5" aria-hidden /> : t.type === "file" ? <FileText className="h-3.5 w-3.5" aria-hidden /> : t.type === "notebook" ? <NotebookPen className="h-3.5 w-3.5" aria-hidden /> : null}
                    {t.type === "tool" && t.tool === "console" && <Cloud className="h-3.5 w-3.5" aria-hidden />}
                    {label}{unsaved && <span className="text-warning" aria-label={c.unsaved}>●</span>}
                    {count !== undefined && count > 0 && (
                      <span className="rounded-full bg-term-line px-1.5 text-caption tabular-nums" data-testid="console-count" aria-label={fill(cc.console_badge, { n: count })}>{count}</span>
                    )}
                  </button>
                  {closable && (
                    <button type="button" onClick={() => closeTab(t)} aria-label={fill(c.close_tab, { name: label })} className="mr-1 rounded-tile p-1 text-term-text opacity-60 hover:bg-term-line hover:opacity-100">
                      <X className="h-3 w-3" aria-hidden />
                    </button>
                  )}
                </div>
              );
            })}
            {!tools.length && (
              <button type="button" onClick={newTerminal} aria-label={c.new_terminal} title={c.new_terminal} className="px-3 text-term-text opacity-70 hover:opacity-100" data-testid="new-terminal">
                <Plus className="h-4 w-4" aria-hidden />
              </button>
            )}
          </div>

          {activeTerm?.status === "reconnecting" && (
            <p role="status" className="flex items-center gap-2 bg-warning-soft px-4 py-2 text-label text-warning" data-testid="reconnect-strip">
              <Loader2 className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
              {fill(c.reconnecting, { n: activeTerm.tryNo ?? 1, max: MAX_TRIES })}
            </p>
          )}
          {activeTerm?.status === "failed" && (
            <p role="alert" className="flex items-center gap-3 bg-danger-soft px-4 py-2 text-label text-danger" data-testid="reconnect-failed">
              {c.cant_reach}
              <button type="button" className="underline" onClick={remount}>{c.reconnect}</button>
            </p>
          )}

          <div className="relative min-h-0 flex-1">
            {tabs.map((t) => {
              const key = tabKey(t);
              const shown = key === tabKey(active!);
              return (
                <div key={`${key}:${t.type === "term" ? generation : 0}`} className={cn("absolute inset-0", !shown && "invisible")} role="tabpanel" aria-hidden={!shown}>
                  {t.type === "term"
                    ? <LabTerminal sessionId={s.sessionId} terminalId={t.id} active={shown} onStatus={setTermStatus(t.id)} onLatency={setTermLatency(t.id)} />
                    : t.type === "notebook" ? (
                      <NotebookTab sessionId={s.sessionId} path={t.path} active={shown} practice={s.mode === "practice"} onMessage={say}
                        onStatus={notebookStatus(t.path)} onOpenAsText={() => openFile(t.path, true)}
                        kernelDied={events.kernelDied} jupyterLab={s.notebook?.jupyterLab} memLimitMb={s.resources?.memLimitMb ?? env?.spec.memMb} />
                    ) : t.type === "file" && (
                      <FileEditor sessionId={s.sessionId} path={t.path} active={shown} onMessage={say}
                        onDirty={(d) => setDirty((m) => (m[t.path] === d ? m : { ...m, [t.path]: d }))} />
                    )}
                </div>
              );
            })}
            {tools.filter((tool) => visited.has(tool)).map((tool) => {
              const shown = active?.type === "tool" && active.tool === tool;
              return (
                <div key={tool} className={cn("absolute inset-0", !shown && "invisible")} role="tabpanel" aria-hidden={!shown}>
                  {tool === "files" && <ReadOnlyFiles sessionId={s.sessionId} kind={s.kind} say={say} />}
                  {tool === "yaml" && <YamlTab sessionId={s.sessionId} onMessage={say} />}
                  {tool === "cluster" && <ClusterTab sessionId={s.sessionId} active={shown} />}
                  {tool === "logs" && <LogsTab sessionId={s.sessionId} active={shown} />}
                  {tool === "console" && <ConsoleTab sessionId={s.sessionId} active={shown} />}
                  {tool === "credentials" && <CredentialsTab sessionId={s.sessionId} onMessage={say} />}
                  {tool === "cost" && <CostTab sessionId={s.sessionId} active={shown} />}
                </div>
              );
            })}
            {fileTabs === 0 && tabs.length === 0 && <p className="p-6 text-body text-term-text">{c.connecting}</p>}
          </div>
        </div>
      </div>

      <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-term-line bg-term-chrome px-4 py-1.5 font-mono text-caption text-term-text has-[[data-slow=true]]:bg-warning-soft has-[[data-slow=true]]:text-warning" data-testid="lab-status-bar">
        {activeNb?.running && <SlowCell running={activeNb.running} onInterrupt={activeNb.interrupt} />}
        <span className="flex items-center gap-2 [[data-slow=true]~&]:hidden">
          <span className={cn("h-2 w-2 rounded-full", (activeNb ? activeNb.kernel === "idle" || activeNb.kernel === "busy" : activeTerm?.status === "open") ? "bg-term-prompt"
            : (activeNb ? ["failed", "dead"].includes(activeNb.kernel) : activeTerm?.status === "failed") ? "bg-danger" : "bg-warning")} aria-hidden />
          {activeNb
            ? fill(nc.kernel_line, { state: nc.kernel[activeNb.kernel as keyof typeof nc.kernel] ?? activeNb.kernel, version: activeNb.version ?? "3" })
            : activeTerm?.status === "open" && env
            ? fill(c.connected, { ms: activeTerm.ms ?? "…", os: env.spec.os, vcpu: env.spec.vcpu, mem: mem(env.spec.memMb) })
            : c.connecting}
          {s.mode === "assessment" && s.resources && (
            <span className="opacity-70">· {fill(c.cpu, { n: Math.round(s.resources.cpuPct) })} · {fill(c.ram, { used: mem(s.resources.memMb), limit: mem(s.resources.memLimitMb) })}</span>
          )}
        </span>
        <span className="hidden opacity-70 sm:inline">{activeNb ? nc.status_keys : c.keys}</span>
      </footer>

      {confirm === "reset" && <ResetDialog sessionId={s.sessionId} onClose={() => setConfirm(null)} onDone={remount} />}
      {confirm === "reset_cloud" && <ResetCloudDialog sessionId={s.sessionId} onClose={() => setConfirm(null)} say={say} />}
      {confirm === "stop" && (
        <LabDialog title={c.stop_title} onClose={() => setConfirm(null)} testId="stop-dialog"
          actions={<>
            <button type="button" className={labButton.secondary} onClick={() => setConfirm(null)}>{labsCopy.common.cancel}</button>
            <button type="button" className={labButton.danger} disabled={stop.isPending} data-testid="stop-confirm"
              onClick={() => stop.mutate(s.sessionId, { onSuccess: () => setConfirm(null) })}>{c.stop}</button>
          </>}>
          <p>{c.stop_body}</p>
        </LabDialog>
      )}
      {confirm === "submit" && a && <SubmitDialog a={a} onClose={() => setConfirm(null)} say={say} beforeSubmit={notebookLab ? saveNotebooks : undefined} />}
      {events.idle && s.mode === "practice" && (
        <IdleDialog sessionId={s.sessionId} stopsAt={events.idle.stopsAt} idleMin={events.idle.idleMin} skewMs={skewMs}
          onHere={() => events.dismiss("idle")} onStop={() => { events.dismiss("idle"); stop.mutate(s.sessionId); }} />
      )}
      {events.viewRequest && (
        <ViewRequestDialog requestId={events.viewRequest.requestId} trainerName={events.viewRequest.trainerName}
          expiresAt={events.viewRequest.expiresAt} skewMs={skewMs} onDone={dismissViewRequest} />
      )}
      {s.trainerMessage && messageOpen && (
        <div role="status" className="fixed bottom-6 right-6 z-40 flex max-w-sm items-start gap-2 rounded-card border border-line bg-surface px-4 py-3 text-body text-ink shadow-pop" data-testid="trainer-message">
          <p><span className="font-semibold text-brand">{fill(c.trainer_says, { name: s.trainerMessage.from })}</span> {s.trainerMessage.text}</p>
          <button type="button" onClick={() => setClosedMessageAt(s.trainerMessage?.at)} aria-label={labsCopy.common.close} className="rounded-tile p-1 text-muted hover:bg-line-soft"><X className="h-3.5 w-3.5" aria-hidden /></button>
        </div>
      )}
      {events.broadcast && (
        <div role="status" className="fixed bottom-24 right-6 z-40 flex max-w-sm items-start gap-2 rounded-card border border-line bg-surface px-4 py-3 text-body text-ink shadow-pop" data-testid="trainer-broadcast">
          <p><span className="font-semibold text-brand">{fill(c.trainer_says, { name: events.broadcast.from })}</span> {events.broadcast.text ?? fill(ac.extended_trainer, { name: events.broadcast.from, min: events.broadcast.addMinutes ?? 0 })}</p>
          <button type="button" onClick={() => events.dismiss("broadcast")} aria-label={labsCopy.common.close} className="rounded-tile p-1 text-muted hover:bg-line-soft"><X className="h-3.5 w-3.5" aria-hidden /></button>
        </div>
      )}
      {toast && <LabToast text={toast.text} tone={toast.tone} onDone={clearToast} />}
    </div>
  );
}

/** Plan §5.3: a cell busy for more than a minute turns the status bar amber, with Interrupt. */
export const SLOW_CELL_MS = 60_000;
export function SlowCell({ running, onInterrupt }: { running: { n: number; since: number }; onInterrupt?: () => void }) {
  const now = useNow(1000);
  const ms = now - running.since;
  if (ms < SLOW_CELL_MS) return <span hidden data-slow="false" />;
  return (
    <span className="flex items-center gap-3" role="status" data-slow="true" data-testid="nb-slow-cell">
      <Loader2 className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
      {fill(nc.still_running, { n: running.n, time: fmtRunTime(ms) })}
      {onInterrupt && <button type="button" onClick={onInterrupt} className="rounded-tile border border-warning px-2 py-0.5 hover:bg-warning hover:text-white" data-testid="nb-slow-interrupt">{nc.interrupt}</button>}
    </span>
  );
}

/** RAM as a bar (AI Notebook, as in Colab): amber from 80 %, red from 95 %. */
export function ramTone(usedMb: number, limitMb: number): "ok" | "high" | "full" {
  const pct = limitMb > 0 ? usedMb / limitMb : 0;
  return pct >= 0.95 ? "full" : pct >= 0.8 ? "high" : "ok";
}
function RamBar({ usedMb, limitMb }: { usedMb: number; limitMb: number }) {
  const tone = ramTone(usedMb, limitMb);
  const pct = Math.min(100, Math.round((usedMb / Math.max(1, limitMb)) * 100));
  return (
    <span className="flex items-center gap-1.5" data-testid="lab-ram" data-tone={tone}>
      <span className="text-muted">{c.res_ram}</span>
      <span role="meter" aria-valuemin={0} aria-valuemax={limitMb} aria-valuenow={Math.round(usedMb)} aria-label={fill(nc.ram_label, { used: mem(usedMb), limit: mem(limitMb) })}
        className="relative h-2 w-16 overflow-hidden rounded-full bg-line">
        <span className={cn("absolute inset-y-0 left-0 rounded-full", tone === "full" ? "bg-danger" : tone === "high" ? "bg-warning" : "bg-success")} style={{ width: `${pct}%` }} />
      </span>
      <span className={cn("font-semibold", tone === "full" ? "text-danger" : tone === "high" ? "text-warning" : "text-ink")}>{memPair(usedMb, limitMb)}</span>
      {tone !== "ok" && <span className="sr-only">{nc.ram_high}</span>}
    </span>
  );
}

function PracticeBar({ s, title, skewMs, onReset, onStop }: { s: LabSession; title: string; skewMs: number; onReset: () => void; onStop: () => void }) {
  const now = useNow(15_000) + skewMs;
  const extend = useExtendSession();
  const r = s.resources;
  return (
    <header className="space-y-2 border-b border-line px-4 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <Link href={labRoutes.home} className="inline-flex items-center gap-1 text-body text-brand hover:underline">
          <ArrowLeft className="h-4 w-4" aria-hidden />{c.back}
        </Link>
        <span className="text-line-strong" aria-hidden>|</span>
        <h1 className="text-heading font-semibold text-ink">{title}</h1>
        <Badge tone="success">{labsCopy.pills.running}</Badge>
        <Badge tone="neutral">{c.practice_chip}</Badge>
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <p className="text-label text-muted" data-testid="lab-time">
          {[
            s.expiresAt ? fill(c.stops_at, { time: fmtTime(s.expiresAt), left: fmtDuration(Date.parse(s.expiresAt) - now) }) : "",
            s.idleStopAfterMin ? fill(c.idle_after, { min: s.idleStopAfterMin }) : "",
          ].filter(Boolean).join(" · ")}
        </p>
        {s.kind === "cloud" && s.cloud && <CloudSummary sessionId={s.sessionId} region={s.cloud.region} count={r?.cloudResourceCount ?? 0} />}
        {r && s.kind !== "cloud" && (
          <p className="flex items-center gap-3 rounded-tile bg-surface-2 px-3 py-1 text-caption" data-testid="lab-resources">
            {([[c.res_cpu, `${Math.round(r.cpuPct)}%`], [c.res_ram, memPair(r.memMb, r.memLimitMb)], [c.res_disk, memPair(r.diskMb, r.diskLimitMb)]] as const).map(([label, value]) => (
              label === c.res_ram && r.kernelMemMb !== undefined ? <RamBar key={label} usedMb={r.memMb} limitMb={r.memLimitMb} />
                : <span key={label}><span className="text-muted">{label}</span> <span className="font-semibold text-ink">{value}</span></span>
            ))}
          </p>
        )}
        <div className="ml-auto flex flex-wrap gap-2">
          {s.canExtend && (
            <button type="button" className={labButton.secondary} disabled={extend.isPending} onClick={() => extend.mutate(s.sessionId)} data-testid="lab-extend">{c.extend}</button>
          )}
          <button type="button" className={labButton.secondary} onClick={onReset} data-testid={s.kind === "cloud" ? "cloud-reset" : "lab-reset"}>
            <RotateCcw className="h-3.5 w-3.5" aria-hidden />{s.kind === "cloud" ? cc.reset : c.reset}
          </button>
          <button type="button" className={labButton.danger} onClick={onStop} data-testid="lab-stop">
            <Square className="h-3.5 w-3.5" aria-hidden />{c.stop}
          </button>
        </div>
      </div>
    </header>
  );
}

function AssessmentBar({ s, a, skewMs, onSubmit }: { s: LabSession; a?: AssessmentForStudent; skewMs: number; onSubmit: () => void }) {
  const now = useNow(1000) + skewMs;
  const deadline = s.deadlineAt ?? a?.deadlineAt;
  const left = deadline ? Date.parse(deadline) - now : null;
  const red = left !== null && left <= 60_000;
  return (
    <header className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line px-4 py-3">
      {/* p8: chip, title and environment on one line */}
      <Badge tone="violet">{ac.chip}</Badge>
      <h1 className="min-w-0 truncate text-heading font-semibold text-ink">{a?.title ?? labsCopy.common.loading}</h1>
      <span className="text-label text-muted">{KIND_LINE[s.kind]}</span>
      <div className="ml-auto flex flex-wrap items-center gap-3">
        {left !== null && (
          <span className={cn("inline-flex items-center gap-1.5 rounded-tile px-3 py-1 text-body font-semibold tabular-nums", red ? "bg-danger text-white" : "bg-warning-soft text-warning")}
            role="timer" aria-live="off" data-testid="assessment-timer" data-red={red ? "true" : "false"}>
            <Timer className="h-3.5 w-3.5" aria-hidden />{fill(ac.timer_left, { time: mmss(left) })}
          </span>
        )}
        <span className="text-label text-muted">{ac.autosave}</span>
        <button type="button" className={labButton.action} onClick={onSubmit} disabled={!a} data-testid="submit-open">{ac.submit}</button>
      </div>
    </header>
  );
}

function AssessmentStrips({ a, events }: { a: AssessmentForStudent; events: Events }) {
  const strips: { key: string; text: string; cls: string }[] = [];
  if (events.extended) {
    strips.push({
      key: "ext", cls: "bg-info-soft text-info",
      text: events.extended.by === "trainer"
        ? fill(ac.extended_trainer, { name: events.extended.trainerName ?? labsCopy.ended.your_trainer, min: events.extended.addedMin })
        : fill(ac.extended_outage, { min: events.extended.addedMin }),
    });
  }
  if (events.secondsLeftWarning === 300) strips.push({ key: "w5", cls: "bg-warning-soft text-warning", text: ac.warn_5 });
  if (events.secondsLeftWarning === 60) strips.push({ key: "w1", cls: "bg-danger-soft text-danger", text: ac.warn_1 });
  if (a.selfChecksUsed >= a.selfChecksAllowed && a.selfChecksAllowed > 0) strips.push({ key: "nochecks", cls: "bg-surface-2 text-muted", text: ac.no_checks });
  if (!strips.length) return null;
  return (
    <div>
      {strips.map((x) => <p key={x.key} role="status" className={cn("px-4 py-2 text-label", x.cls)} data-testid={`strip-${x.key}`}>{x.text}</p>)}
    </div>
  );
}

function ReadOnlyFiles({ sessionId, kind, say }: { sessionId: string; kind: LabSession["kind"]; say: Say }) {
  const [path, setPath] = useState<string>();
  return (
    <div className="grid h-full grid-cols-[220px_1fr]">
      <FilePanel sessionId={sessionId} kind={kind} openPath={path} onOpen={setPath} onMessage={say} readOnly />
      {path ? <FileEditor key={path} sessionId={sessionId} path={path} active onDirty={() => {}} onMessage={say} readOnly /> : <div className="bg-term-bg" />}
    </div>
  );
}

function ResetDialog({ sessionId, onClose, onDone }: { sessionId: string; onClose: () => void; onDone: () => void }) {
  const reset = useResetMachine();
  return (
    <LabDialog title={c.reset_title} onClose={onClose} testId="reset-dialog"
      actions={<>
        <button type="button" className={labButton.secondary} onClick={onClose}>{labsCopy.common.cancel}</button>
        <button type="button" className={labButton.danger} disabled={reset.isPending} data-testid="reset-confirm"
          onClick={() => reset.mutate(sessionId, { onSuccess: () => { onClose(); onDone(); } })}>{c.reset}</button>
      </>}>
      <p>{c.reset_body}</p>
    </LabDialog>
  );
}

/** "ap-south-1 · 7 resources · ≈ ₹180/month" in the practice bar (plan §5.5). */
function CloudSummary({ sessionId, region, count }: { sessionId: string; region: string; count: number }) {
  const cost = useQuery({ queryKey: labsKeys.cloudCost(sessionId), queryFn: () => labsApi.cloudCost(sessionId), refetchInterval: 15_000 });
  const inr = Math.round(cost.data?.monthlyInr ?? 0).toLocaleString("en-IN");
  return (
    <p className="rounded-tile bg-surface-2 px-3 py-1 text-caption text-ink" data-testid="cloud-summary">
      {fill(count === 1 ? cc.summary_one : cc.summary, { region, n: count, inr })}
    </p>
  );
}

function ResetCloudDialog({ sessionId, onClose, say }: { sessionId: string; onClose: () => void; say: Say }) {
  const reset = useResetCloud();
  return (
    <LabDialog title={cc.reset_title} onClose={onClose} testId="reset-cloud-dialog"
      actions={<>
        <button type="button" className={labButton.secondary} onClick={onClose}>{labsCopy.common.cancel}</button>
        <button type="button" className={labButton.danger} disabled={reset.isPending} data-testid="reset-cloud-confirm"
          onClick={() => reset.mutate(sessionId, {
            onSuccess: () => { onClose(); say(cc.reset_done); },
            onError: (e) => { onClose(); say(e instanceof LabsApiError ? labError(e.code) : labsCopy.common.something_wrong, "error"); },
          })}>{cc.reset_confirm}</button>
      </>}>
      <p>{cc.reset_body}</p>
    </LabDialog>
  );
}

function SubmitDialog({ a, onClose, say, beforeSubmit }: { a: AssessmentForStudent; onClose: () => void; say: Say; beforeSubmit?(): Promise<void> }) {
  const router = useRouter();
  const qc = useQueryClient();
  const submit = useMutation({
    mutationFn: async () => { await beforeSubmit?.(); return labsApi.submit(a.assessmentId); },
    onSuccess: (r) => {
      qc.setQueryData(labsKeys.myResult(a.assessmentId), r);
      qc.invalidateQueries({ queryKey: labsKeys.all });
      router.push(labRoutes.result(a.assessmentId));
    },
    onError: (e) => {
      if (e instanceof LabsApiError && e.code === "ALREADY_SUBMITTED") { router.push(labRoutes.result(a.assessmentId)); return; }
      say(e instanceof LabsApiError ? labError(e.code) : labsCopy.common.something_wrong, "error");
      onClose();
    },
  });
  const status = (taskId: string) => a.lastCheck?.find((r) => r.taskId === taskId)?.status ?? "not_checked";
  const unchecked = a.tasks.filter((t) => status(t.taskId) === "not_checked").map((t) => t.ordinal);
  const failing = a.tasks.filter((t) => !["pass", "not_checked"].includes(status(t.taskId))).map((t) => t.ordinal);
  const unfinished = [
    unchecked.length ? fill(unchecked.length === 1 ? ac.submit_unchecked_one : ac.submit_unchecked_many, { tasks: listNumbers(unchecked) }) : "",
    failing.length ? fill(failing.length === 1 ? ac.submit_failing_one : ac.submit_failing_many, { tasks: listNumbers(failing) }) : "",
  ].filter(Boolean).join(" ");
  return (
    <LabDialog eyebrow={ac.submit_eyebrow} title={ac.submit_title} onClose={onClose} testId="submit-dialog"
      actions={<>
        <button type="button" className={labButton.secondary} onClick={onClose} data-autofocus>{ac.keep_working}</button>
        <button type="button" className={labButton.action} disabled={submit.isPending} onClick={() => submit.mutate()} data-testid="submit-confirm">
          {submit.isPending ? ac.submitting : ac.submit_now}
        </button>
      </>}>
      <p>{unfinished && <span data-testid="submit-unfinished">{unfinished} </span>}{ac.submit_body}</p>
    </LabDialog>
  );
}
