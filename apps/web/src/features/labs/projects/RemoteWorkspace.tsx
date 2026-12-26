"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { Activity, ArrowLeft, CircleHelp, Download, Eye, Maximize, RotateCw, Square } from "lucide-react";
import { ApiError } from "@/lib/api";
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui";
import { duration } from "./runtime";
import { date, machineImages, message, pretty, type CheckResult, type Project, type Snapshot } from "./model";
import { projects } from "./storage";
import { cloud } from "./access";
import { assignments, type Context } from "./services";
import { exportZip, isGpu, launch, machineOf, operate, profile, snapshot, type Queued, type Start, type Usage } from "./workspaces";
import { LabContext, useBridge, useStats, type Lab } from "./domain/bridge";
import { kindNames, kindOf, type Kind } from "./domain/kind";
import { ChoiceHost } from "./domain/Choice";
import { mib, Tool } from "./domain/kit";
import Frame from "./domain/Frame";
import Preview from "./domain/Preview";
import Submit from "./Submit";

const loading = () => <p role="status" className="m-auto text-muted">Opening the lab…</p>;
const LinuxLab = dynamic(() => import("./domain/LinuxLab"), { ssr: false, loading });
const CloudLab = dynamic(() => import("./domain/CloudLab"), { ssr: false, loading });
const WebLab = dynamic(() => import("./domain/WebLab"), { ssr: false, loading });
const DatabaseLab = dynamic(() => import("./domain/DatabaseLab"), { ssr: false, loading });
const DevOpsLab = dynamic(() => import("./domain/DevOpsLab"), { ssr: false, loading });
const NetworkLab = dynamic(() => import("./domain/NetworkLab"), { ssr: false, loading });
const DataLab = dynamic(() => import("./domain/NotebookLab").then((m) => m.DataLab), { ssr: false, loading });
const AiLab = dynamic(() => import("./domain/NotebookLab").then((m) => m.AiLab), { ssr: false, loading });

const help: Record<Kind, string> = {
  code: "Write code in the editor and press Run at the top right. The program runs in the terminal below. Preview in the header opens a web page that your program serves.",
  linux: "This is your own Ubuntu machine. You may use sudo. Open more tabs with New terminal, or put two next to each other with Split.",
  cloud: "The local sandbox emulates AWS services on your own machine, without costs. Real AWS needs an approved request.",
  data: "Run a cell with Shift+Enter, or use Run All in the notebook toolbar. The panel on the right shows the variables of the running notebook.",
  ai: "Train in a notebook or run a Python script. Report progress with irep_ml.Run and the charts on the right follow it.",
  web: "Edit files on the left, press Run, and use the page on the right. Its console messages appear below the preview.",
  database: "Write SQL and press Run, or Ctrl+Enter. The databases belong to this workspace only.",
  devops: "Images, containers, pipelines and Kubernetes run on your own machine. The Terminal page has the same tools.",
  network: "Drag devices to the canvas, connect them, press Apply, and test from a device terminal. Each device is a separate Linux network.",
};

/** The frame around every lab: the same header everywhere, and a screen of its own for each kind of lab. */
export default function RemoteWorkspace({ initial }: { initial: { ctx: Context; p: Project; history: Snapshot[] } }) {
  const router = useRouter();
  const { ctx } = initial;
  const [p, setP] = useState(initial.p);
  const [history, setHistory] = useState(initial.history);
  const [grant, setGrant] = useState<Start>();
  const [usage, setUsage] = useState<Usage>();
  const [state, setState] = useState("Starting");
  const [queued, setQueued] = useState<Queued>();
  const turn = useRef(0); // A later start, a stop or leaving the page ends an earlier wait.
  const [notice, setNotice] = useState("");
  const [panel, setPanel] = useState<"" | "help" | "usage">("");
  const [submit, setSubmit] = useState<Project>();
  const [preview, setPreview] = useState(false);
  const [checks, setChecks] = useState<CheckResult[]>();
  const [busy, setBusy] = useState("");
  const [unsaved, setUnsaved] = useState<string[]>([]);
  const root = useRef<HTMLDivElement>(null);
  const store = projects(ctx.owner);
  const session = grant?.session.session;
  const kind = kindOf(p);
  const task = ctx.tasks.find((t) => t.id === p.assignment);
  const canSwitch = p.lab.modes.includes("Notebook") && p.lab.modes.includes("Code Editor") && !task?.mode;
  const { bridge, epoch, error, failures } = useBridge(p.id, session);
  const { stats, past, cpu } = useStats(bridge, epoch);
  const setDirty = useCallback((key: string, dirty: boolean) =>
    setUnsaved((all) => (all.includes(key) === dirty ? all : dirty ? [...all, key] : all.filter((k) => k !== key))), []);
  const lab = useMemo<Lab | null>(() => (bridge ? { bridge, epoch, stats, cpu, past, notify: setNotice, setDirty } : null), [bridge, epoch, stats, cpu, past, setDirty]);

  async function capture(project: Project) {
    const current = await snapshot(project);
    await store.save(current);
    setP(current);
    return current;
  }
  async function start(project: Project, restart = false) {
    const mine = ++turn.current;
    setState("Starting");
    setQueued(undefined);
    setGrant(undefined);
    setNotice("");
    setUsage(undefined);
    setPreview(false);
    setUnsaved([]);
    try {
      const next = { ...project, runtime: machineOf(project) };
      let result = await launch(next, restart);
      while (result.state === "Queued") {
        if (mine !== turn.current) return;
        setQueued(result);
        setState("Queued");
        await new Promise((done) => setTimeout(done, 5000));
        if (mine !== turn.current) return;
        result = await launch(next); // Asking again keeps the place.
      }
      if (mine !== turn.current) return;
      setQueued(undefined);
      const row = { ...next, volume: true, opened: Date.now() };
      setP(row);
      setGrant(result);
      setState("Running");
      await store.save(row);
      if (new URLSearchParams(location.search).has("submit")) setSubmit(await capture(row));
    } catch (e) {
      if (mine !== turn.current) return;
      setQueued(undefined);
      setNotice(message(e));
      setState("Failed");
    }
  }
  async function leaveQueue() {
    turn.current++;
    await operate("stop", p.id).catch(() => {}); // Without this the place is given up after 30 seconds.
    router.push("/student/labs");
  }
  useEffect(() => {
    const timer = setTimeout(() => void start(initial.p), 0);
    return () => {
      clearTimeout(timer);
      turn.current++;
    };
    // Only bootstrap on mount. Changes use explicit actions.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!session) return;
    let live = true;
    let soon: ReturnType<typeof setTimeout>;
    async function pulse() {
      clearTimeout(soon);
      try {
        const status = await operate<Usage>(document.visibilityState === "visible" ? "heartbeat" : "status", p.id, { session });
        if (live) {
          setUsage(status);
          setState("Running");
        }
      } catch (e) {
        if (!live) return;
        // Only the manager ends a session (409). A network failure keeps the lab open: its own sockets
        // reconnect, and closing the frame here would throw away running terminals.
        if (e instanceof ApiError && e.status === 409) {
          setGrant(undefined);
          setState("Disconnected");
          setNotice(e.detail);
        } else {
          setState("Reconnecting");
          soon = setTimeout(pulse, 3000);
        }
      }
    }
    void pulse();
    const timer = setInterval(pulse, 15000);
    document.addEventListener("visibilitychange", pulse);
    return () => {
      live = false;
      clearTimeout(soon);
      clearInterval(timer);
      document.removeEventListener("visibilitychange", pulse);
    };
  }, [session, p.id]);
  useEffect(() => {
    if (!unsaved.length) return;
    const ask = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener("beforeunload", ask);
    return () => removeEventListener("beforeunload", ask);
  }, [unsaved]);
  const leave = () => !unsaved.length || confirm("Some files have unsaved changes. Continue without saving them?");

  async function stop() {
    if (!leave()) return;
    turn.current++;
    setState("Stopping");
    // At once, so that a heartbeat during the shutdown does not report a lost session.
    setGrant(undefined);
    try {
      await operate("stop", p.id);
      setUnsaved([]);
      setState("Stopped");
      await capture(p).catch((e) => setNotice("The files are kept in the workspace. " + message(e)));
    } catch (e) {
      setNotice(message(e));
      setState("Failed");
    }
  }
  async function act(name: string, work: () => Promise<unknown>) {
    setBusy(name);
    setNotice("");
    try {
      await work();
    } catch (e) {
      setNotice(message(e));
    } finally {
      setBusy("");
    }
  }
  const runChecks = () => act("checks", async () => setChecks((await assignments.check(task!.id, p.id, session!)).results));
  const connectCloud = () => act("cloud", async () => {
    const active = (await cloud.get()).requests.find((r) => r.status === "active");
    if (!active) return setNotice("No approved cloud access. Request it on the Virtual Lab page.");
    const { seconds, tag } = await cloud.connect(active.id, p.id, session!);
    setNotice(
      `Real AWS access is ready for ${Math.floor(seconds / 60)} minutes. Choose Real AWS on the left, or add --profile company to aws commands. ` +
        (active.template === "storage" ? `Bucket names must start with irep-${tag}-.` : `Tag the instance and volume with irep-request=${tag}.`) +
        " If you opened this lab before the approval, restart the workspace first.",
    );
  });
  function changeRuntime(machine: string) {
    if (isGpu(machine) && profile(p.tech, p.lab.id, p.mode) !== "torch")
      return setNotice("The GPU runtime needs a PyTorch project. Create one with the technology PyTorch.");
    void start({ ...p, runtime: machine }, true);
  }
  // The same session goes on. Only the notebook page is replaced, so terminals and training continue.
  const openNotebook = (path: string) => act("notebook", async () => {
    const next = await launch(p, false, path);
    if (next.state !== "Queued") setGrant(next);
  });

  // The lab's own connection proves itself every 3 seconds. One missed status request, for example while the lab service
  // restarts, does not interrupt it.
  const connected = epoch > 0 && (state === "Running" || state === "Reconnecting");
  const lost = failures >= 8; // About a minute of attempts. They go on, every 10 seconds.
  const connection = connected ? "Connected" : state === "Running" ? (lost ? "Disconnected" : failures ? "Reconnecting" : "Connecting") : state;
  const saved = busy === "submit" ? "Saving…" : unsaved.length ? "Unsaved changes" : ["code", "data", "ai"].includes(kind) ? "Saved by the editor" : "All changes saved";
  const reviews = ctx.board?.progress.flatMap((r) => r.versions).filter((v) => v.assignment && v.assignment === task?.id) ?? [];
  const reviewed = reviews.findLast((v) => v.feedback || v.marks != null);
  const memory = stats?.memory ?? usage?.memory;
  return (
    <div ref={root} data-testid="lab-shell" data-kind={kind} className="fixed inset-0 z-50 flex flex-col bg-surface-2 text-body text-ink">
      <header className="flex min-h-12 shrink-0 flex-wrap items-center gap-x-2 gap-y-1 whitespace-nowrap border-b py-1 border-line bg-surface px-3">
        <Tool title="Back to Virtual Labs" onClick={() => leave() && router.push("/student/labs")}><ArrowLeft size={16} /><span className="hidden 2xl:inline">Back to Virtual Labs</span></Tool>
        <div className="w-44 shrink-0 border-l border-line pl-3">
          <h1 className="truncate text-label font-semibold leading-tight" title={kindNames[kind]}>{kindNames[kind]}</h1>
          <p className="truncate text-caption leading-tight text-muted" title={p.name}>{p.name}</p>
        </div>
        <span role="status" aria-label="Connection status" className={cn("flex shrink-0 items-center gap-1.5 text-label", connected ? "text-success" : state === "Failed" ? "text-danger" : "text-warning")}>
          <span className="size-2 rounded-full bg-current" />{connection}
        </span>
        {grant && <span data-testid="save-status" className={cn("hidden text-label md:inline", unsaved.length ? "text-warning" : "text-muted")}>{saved}</span>}
        <span className="mr-auto" />
        {grant && (
          <Tool title="Resource usage" active={panel === "usage"} aria-expanded={panel === "usage"} onClick={() => setPanel(panel === "usage" ? "" : "usage")}>
            <Activity size={15} /><span className="tabular-nums">{stats && <span className="hidden 2xl:inline">{cpu.toFixed(0)}% CPU · </span>}{memory ? mib(memory) : "…"}{usage && ` · ${duration(usage.left)} left`}</span>
          </Tool>
        )}
        {canSwitch && grant && <Tool title="Switch workspace" onClick={() => leave() && void start({ ...p, mode: p.mode === "Notebook" ? "Code Editor" : "Notebook" }, true)}>{p.mode === "Notebook" ? "Open in code editor" : "Open in JupyterLab"}</Tool>}
        {grant && kind === "cloud" && <Tool disabled={!!busy} onClick={connectCloud}>Connect real cloud</Tool>}
        {grant && !!task?.checks?.length && <Button size="sm" variant="secondary" disabled={!!busy} onClick={runChecks}>{busy === "checks" ? "Checking…" : "Run checks"}</Button>}
        {grant && <>
          {kind !== "web" && <Tool title="Preview" aria-label="Preview" active={preview} onClick={() => setPreview(!preview)}><Eye size={15} /><span className="hidden 2xl:inline">Preview</span></Tool>}
          <Tool title="Download project as ZIP" onClick={() => act("zip", () => exportZip(p))}><Download size={15} /></Tool>
          <Tool title="Restart workspace" onClick={() => leave() && void start(p, true)}><RotateCw size={15} /></Tool>
          <Button size="sm" disabled={!!busy} onClick={() => act("submit", async () => setSubmit(await capture(p)))}>Submit project</Button>
        </>}
        <Tool title="Help" aria-label="Help" active={panel === "help"} aria-expanded={panel === "help"} onClick={() => setPanel(panel === "help" ? "" : "help")}><CircleHelp size={15} /><span className="hidden 2xl:inline">Help</span></Tool>
        <Tool title="Fullscreen" onClick={() => (document.fullscreenElement ? document.exitFullscreen() : root.current?.requestFullscreen())}><Maximize size={15} /></Tool>
        {grant && <Button size="sm" variant="danger" onClick={() => void stop()}><Square size={12} />Stop Workspace</Button>}
      </header>
      {panel === "help" && (
        <section aria-label="Help" className="shrink-0 border-b border-line bg-brand-soft px-4 py-3 text-label">
          <p>{help[kind]} Files in your workspace stay when you stop it.</p>
          {task && <p className="mt-2 whitespace-pre-line"><b className="font-semibold">{task.title}</b> · due {date(task.due)}{"\n"}{task.instructions}{"\n"}Evaluation: {task.criteria}</p>}
          {reviewed && <div data-testid="feedback" className="mt-2 rounded-tile border border-line bg-surface p-3"><p><b className="font-semibold">Your trainer’s evaluation</b> · {reviewed.status}{reviewed.marks != null && ` · ${reviewed.marks} of 100 marks`}{reviewed.reviewed && " · " + date(reviewed.reviewed)}</p><p className="whitespace-pre-line">{reviewed.feedback}</p></div>}
        </section>
      )}
      {panel === "usage" && grant && (
        <section aria-label="Resource usage" className="flex shrink-0 flex-wrap gap-x-6 gap-y-1 border-b border-line bg-surface px-4 py-2 text-label">
          <span>Processor {cpu.toFixed(0)}% of {grant.session.cpu} vCPU</span>
          <span>Memory {memory ? mib(memory) : "…"} of {grant.session.ram} GB</span>
          {usage?.disk !== undefined && <span>Storage {pretty(usage.disk * 1048576)} of {pretty((usage.diskLimit ?? 0) * 1048576)}</span>}
          {stats?.gpu ? <span>{stats.gpu.name}: {stats.gpu.load}%, {stats.gpu.memory} of {stats.gpu.total} MiB</span> : <span>No GPU in this workspace</span>}
          {usage && <span>{isGpu(grant.session.machine) ? "GPU" : "CPU"} time left today {duration(usage.remaining)}</span>}
        </section>
      )}
      {checks && (
        <div role="status" className="flex shrink-0 flex-wrap items-center gap-2 border-b border-line bg-surface px-4 py-2 text-label">
          {checks.filter((c) => c.ok).length} of {checks.length} checks passed · {checks.map((c) => (c.ok ? "✓ " : "✗ ") + c.name).join(" · ")}
          <Tool onClick={() => setChecks(undefined)}>Dismiss</Tool>
        </div>
      )}
      {(notice || (error && grant)) && (
        <div role="alert" className="flex max-h-40 shrink-0 items-start gap-2 overflow-auto border-b border-warning-line bg-warning-faint px-4 py-2 text-label">
          <span className="mr-auto whitespace-pre-wrap break-words">{notice || error}</span>{!notice && failures > 0 && <Tool onClick={() => bridge?.again()}>Connect now</Tool>}{notice && <Tool onClick={() => setNotice("")}>Dismiss</Tool>}
        </div>
      )}
      {!grant || !lab ? (
        <div className="m-auto space-y-4 text-center">
          <h2 className="text-heading font-semibold">{state} · {p.name}</h2>
          {machineImages[p.lab.id] && state === "Starting" && <p>Your Ubuntu machine is starting. This takes about 15 to 45 seconds.</p>}
          {queued && <div data-testid="queue" className="space-y-2"><p>{queued.reason}</p><p>You are number {queued.position} in the queue. The workspace starts by itself. Keep this page open.</p><Button variant="secondary" onClick={() => void leaveQueue()}>Leave the queue</Button></div>}
          {["Starting", "Stopping", "Running", "Queued"].includes(state)
            ? <div className="mx-auto size-7 animate-spin rounded-full border-2 border-brand border-t-transparent" />
            : <div className="flex justify-center gap-2"><Button onClick={() => void start(p)}>{state === "Stopped" ? "Start workspace" : "Retry connection"}</Button><Button variant="secondary" onClick={() => router.push("/student/labs")}>Back to Virtual Labs</Button></div>}
        </div>
      ) : (
        <LabContext value={lab}>
          <ChoiceHost />
          <div className="relative flex min-h-0 w-full min-w-0 flex-1 overflow-hidden" key={session}>
            {kind === "linux" ? <LinuxLab /> : kind === "cloud" ? <CloudLab /> : kind === "devops" ? <DevOpsLab /> : kind === "network" ? <NetworkLab /> : kind === "database" ? <DatabaseLab />
              : kind === "web" ? <WebLab project={p.id} session={session!} /> : kind === "data" ? <DataLab grant={grant} />
              : kind === "ai" ? <AiLab grant={grant} host={ctx.host} machine={p.runtime} change={changeRuntime} openNotebook={openNotebook} />
              : <div className="min-w-0 flex-1"><Frame title="OpenVSCode Server" key={grant.origin} grant={grant} /></div>}
            {preview && <Preview project={p.id} session={session!} close={() => setPreview(false)} />}
          </div>
        </LabContext>
      )}
      {submit && (
        <Submit p={submit} session={session} history={history} close={() => setSubmit(undefined)}
          save={async (snap) => {
            const row = { ...submit, status: snap.status };
            await store.save(row, snap);
            setHistory([snap, ...history]);
            setP(row);
          }} />
      )}
    </div>
  );
}
