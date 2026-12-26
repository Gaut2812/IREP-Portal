"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import {
  Activity,
  ArrowLeft,
  Box,
  ClipboardList,
  Database,
  Files,
  Fullscreen,
  History,
  List,
  Menu,
  Moon,
  Package,
  Redo2,
  Save,
  Search,
  Server,
  Settings,
  Sun,
  Undo2,
  Variable,
  X,
  MessageSquare,
} from "lucide-react";
import { useAuth } from "@/lib/AuthContext";
import { Button } from "@/components/ui";
import { bytes, ext, language, message, type Entry, type Project, type Snapshot } from "./model";
import { mergeHistory, ownerKey, studentContext, usedBytes, type Context } from "./services";
import { backup, createFile, download, MB, projects, validate } from "./storage";
import { duration, inactive, online, runtime } from "./runtime";
import { useRuntime } from "./useRuntime";
import Explorer from "./Explorer";
import { Panels } from "./Panels";
import s from "./studio.module.css";

import { keepCopy, openProject, saveProject, synced, takeNewest, type Outcome } from "./account";
import { ChoiceHost, choose } from "./domain/Choice";
import { demoMode, lightweight } from "./workspaces";
const RemoteWorkspace = dynamic(() => import("./RemoteWorkspace"), { ssr: false });
const Book = dynamic(() => import("./Book"), { ssr: false });
const Coding = dynamic(() => import("./Coding"), { ssr: false });
const Editor = dynamic(() => import("./Editor"), { ssr: false });
const Submit = dynamic(() => import("./Submit"), { ssr: false });
const home = "/student/labs";
type Loaded = { p: Project; ctx: Context; history: Snapshot[]; budget: number; note?: string };

export default function Studio({ id }: { id: string }) {
  const { user } = useAuth();
  return user ? <Loader key={ownerKey(user) + id} owner={ownerKey(user)} id={id} /> : null;
}
function Loader({ owner, id }: { owner: string; id: string }) {
  const [loaded, setLoaded] = useState<Loaded>();
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    const store = projects(owner);
    Promise.all([openProject(owner, id), store.history(id), studentContext(owner), store.list()])
      .then(([{ p, note }, history, ctx, list]) => {
        if (!live) return;
        if (!p) throw new Error("Project unavailable in this account or browser.");
        p = { ...p, opened: Date.now() };
        if (synced(p)) void store.save(p);
        const budget = ctx.config.policy.storage * MB - usedBytes(list.filter((r) => r.id !== id));
        const snapshots = mergeHistory(history, ctx);
        setLoaded({
          p: { ...p, status: snapshots[0]?.status ?? p.status },
          history: snapshots,
          ctx,
          budget,
          note,
        });
      })
      .catch((e) => {
        if (live) setError(message(e));
      });
    return () => {
      live = false;
    };
  }, [owner, id]);
  if (error)
    return (
      <div className="p-8">
        <p role="alert">{error}</p>
        <a href={home}>Back to Virtual Lab</a>
      </div>
    );
  if (loaded && !demoMode() && !lightweight(loaded.p.mode)) return <RemoteWorkspace initial={loaded} />;
  return loaded ? (
    <Workspace initial={loaded} />
  ) : (
    <div className="m-6 h-96 rounded-card animate-pulse bg-line" aria-busy>
      Opening project…
    </div>
  );
}

function Workspace({ initial }: { initial: Loaded }) {
  const { ctx, budget } = initial;
  const router = useRouter();
  const [p, setProject] = useState(initial.p);
  const [history, setHistory] = useState(initial.history);
  const [submit, setSubmit] = useState(
    () => typeof window !== "undefined" && new URLSearchParams(window.location.search).has("submit"),
  );
  const [notice, setNotice] = useState(initial.note ?? "");
  const [place, setPlace] = useState<Outcome>(initial.p.version && !initial.p.unsent ? "account" : "browser");
  const [retry, setRetry] = useState(0);
  const asking = useRef(false);
  const mine = synced(initial.p);
  const [saved, setSaved] = useState<Project | undefined>(initial.p.version && !initial.p.unsent ? initial.p : undefined);
  const kept = useRef(saved);
  const [dark, setDark] = useState(false);
  const [preview, setPreview] = useState(
    initial.p.mode === "Full Stack IDE" && typeof window !== "undefined" && window.innerWidth > 900,
  );
  const [database, setDatabase] = useState("employees");
  const [cursor, setCursor] = useState("Ln 1, Col 1");
  const [panel, setPanel] = useState(() =>
    typeof window !== "undefined" && window.innerWidth <= 800
      ? ""
      : ctx.demo && p.mode === "SQL Workspace"
        ? "Database"
        : "Explorer",
  );
  const [menu, setMenu] = useState("");
  const [tabs, setTabs] = useState(() =>
    p.files
      .filter((f) => !f.folder)
      .slice(0, 4)
      .map((f) => f.path),
  );
  const [active, setActive] = useState(tabs[0] ?? "");
  const [epoch, setEpoch] = useState(0);
  const entry = p.files.find((f) => !f.folder && f.path === active);
  const store = useMemo(() => projects(ctx.owner), [ctx.owner]);
  const undo = useRef<Project[]>([]);
  const redo = useRef<Project[]>([]);
  const current = useRef(p);
  const fail = useCallback((e: unknown) => setNotice(message(e)), []);
  const engine = useRuntime(ctx, p.runtime, fail);
  const { session, act, metrics, policy, m } = engine;
  const connected = online(session.phase);
  const task = ctx.tasks.find((t) => t.id === p.assignment);
  const lab = ctx.labs.find((l) => l.id === p.lab.id);
  const canStart = !!lab && !!m && (!m.gpu || lab.gpu) && (!task?.runtime || task.runtime === p.runtime);
  const dirty = saved !== p;
  const totalBytes = useMemo(() => bytes(p.files), [p.files]);
  const studios = useRef<HTMLDivElement>(null);
  const persist = useCallback(
    async (row: Project, snapshot?: Snapshot, leaving = false) => {
      if (asking.current) return; // The student is choosing between two versions.
      validate(row.files, budget);
      if (!row.name.trim()) throw new Error("Enter a project name to save.");
      if (snapshot) await store.save(row, snapshot);
      const where = await saveProject(ctx.owner, row, { leaving });
      setPlace(where);
      setSaved(row);
      kept.current = row;
      if (where !== "changed" || asking.current) return;
      asking.current = true;
      const answer = await choose({
        title: "This project was changed in another window or browser",
        text: "Keep both to save your text as a new project, or load the newer version. Loading it drops the changes you made here since the last save.",
        answers: [{ key: "both", label: "Keep both" }, { key: "load", label: "Load newer version", danger: true }],
      });
      if (answer?.key !== "load") await keepCopy(ctx.owner, current.current);
      const next = await takeNewest(ctx.owner, row);
      asking.current = false;
      current.current = next;
      undo.current = [];
      redo.current = [];
      setProject(next);
      setSaved(next);
      kept.current = next;
      setPlace("account");
      setEpoch((n) => n + 1);
      if (answer?.key !== "load") setNotice("Your text is in the new project “" + row.name.slice(0, 80) + " (this browser)”.");
    },
    [store, budget, ctx.owner],
  );
  // Work that did not reach the account is sent again until it does.
  useEffect(() => {
    if (!mine || place !== "browser" || !saved) return;
    const again = () => void persist(current.current).then(() => setRetry((n) => n + 1), fail);
    const timer = setTimeout(again, 8000);
    window.addEventListener("online", again);
    return () => { clearTimeout(timer); window.removeEventListener("online", again); };
  }, [mine, place, saved, persist, fail, retry]);
  useEffect(() => {
    const timer = dirty ? setTimeout(() => void persist(p).catch(fail), 450) : undefined;
    // Nothing new, nothing to send: a second tab that was only opened must not produce a new version.
    const flush = (e?: Event) => kept.current !== current.current && void persist(current.current, undefined, e?.type === "pagehide").catch(fail);
    const keys = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "s") {
        e.preventDefault();
        flush();
      }
    };
    window.addEventListener("pagehide", flush);
    window.addEventListener("keydown", keys);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("pagehide", flush);
      window.removeEventListener("keydown", keys);
    };
  }, [p, dirty, persist, fail]);
  useEffect(
    () => () => {
      if (kept.current !== current.current) void persist(current.current, undefined, true).catch(fail);
    },
    [persist, fail],
  );
  function change(values: Partial<Project>, remember = true) {
    const prev = current.current;
    const next = { ...prev, ...values, updated: new Date().getTime() };
    if (next.status === "Draft" && values.files) next.status = "In progress";
    if (remember) {
      undo.current = [...undo.current.slice(-24), prev];
      redo.current = [];
    }
    current.current = next;
    setProject(next);
  }
  function travel(back: boolean) {
    const stack = back ? undo : redo;
    const prev = stack.current.pop();
    if (!prev) return;
    (back ? redo : undo).current.push(p);
    if (prev.runtime !== p.runtime) act("disconnect");
    change({ ...prev, status: p.status }, false);
    setEpoch((n) => n + 1);
    if (!prev.files.some((f) => f.path === active)) open(prev.files.find((f) => !f.folder)?.path ?? "");
  }
  function open(path: string) {
    if (!path) {
      setActive("");
      return;
    }
    setTabs((t) => (t.includes(path) ? t : [...t, path]));
    setActive(path);
    if (window.innerWidth <= 800) setPanel("");
  }
  function replace(files: Entry[], next?: string) {
    validate(files, budget);
    change({ files });
    setTabs((t) => t.filter((path) => files.some((f) => f.path === path)));
    if (next) open(next);
    else if (!files.some((f) => f.path === active)) open(files.find((f) => !f.folder)?.path ?? "");
  }
  function update(path: string, text: string) {
    const prev = current.current.files;
    if (prev.find((f) => f.path === path)?.text === text) return;
    change({ files: prev.map((f) => (f.path === path ? { ...f, text } : f)) });
  }
  function add(f: Entry) {
    try {
      if (p.files.some((row) => row.path === f.path)) open(f.path);
      else replace([...p.files, f], f.path);
    } catch (e) {
      fail(e);
    }
  }
  const notebook = ctx.demo && entry && ext(entry.path) === "ipynb" && !entry.data;
  const panels = {
    Explorer: Files,
    Search,
    Datasets: Database,
    Resources: Activity,
    History,
    Packages: Package,
    Settings,
    ...(p.mode === "SQL Workspace" ? { Database } : {}),
    ...(p.mode === "Notebook" || notebook ? { Contents: List, Variables: Variable, "Model files": Box } : {}),
    ...(p.lab.id === "gen" ? { Prompts: MessageSquare } : {}),
    ...(p.lab.id === "ops" ? { Infrastructure: Server } : {}),
  };
  async function back() {
    try {
      await persist(p);
      act("disconnect");
      router.push(home);
    } catch (e) {
      fail(e);
    }
  }
  function full() {
    if (document.fullscreenElement) void document.exitFullscreen().catch(fail);
    else if (studios.current?.requestFullscreen) void studios.current.requestFullscreen().catch(fail);
    else setNotice("Fullscreen is unavailable on this device.");
  }
  const menus: Record<string, Record<string, () => void>> = {
    File: {
      "Save draft": () => void persist(p).catch(fail),
      "Download project": () => void backup(p).catch(fail),
      ...(entry ? { "Download file": () => download(entry.path, entry.data ?? entry.text) } : {}),
    },
    Edit: { Undo: () => travel(true), Redo: () => travel(false), Search: () => setPanel("Search") },
    View: {
      Fullscreen: full,
      "Toggle theme": () => setDark(!dark),
      "Toggle sidebar": () => setPanel(panel ? "" : "Explorer"),
    },
    Insert: {
      "New notebook": () => add(createFile("notebook-" + (p.files.length + 1) + ".ipynb")),
      "New file": () => {
        const path = prompt("New file path", "untitled.py");
        if (path) add(createFile(path));
      },
    },
    Runtime: {
      Resources: () => setPanel("Resources"),
      ...(canStart ? { Restart: () => act("restart") } : {}),
      Stop: () => act("stop"),
    },
    Tools: {
      Packages: () => setPanel("Packages"),
      History: () => setPanel("History"),
      Settings: () => setPanel("Settings"),
    },
    Help: {
      Shortcuts: () =>
        setNotice(
          "Ctrl+S saves · Ctrl+H replaces · Ctrl+Enter runs · Shift+Enter advances in notebooks. Click a cell to edit it.",
        ),
      Simulation: () =>
        setNotice("Example results only. No code is executed. Local drafts are saved in this browser."),
    },
  };
  return (
    <div
      ref={studios}
      className={s.studio + (dark ? " " + s.dark : "")}
      onPointerDown={() => act("activity")}
      onKeyDown={(e) => {
        act("activity");
        if (e.key === "Escape") setMenu("");
      }}
    >
      <header className={s.strip + " !py-2"}>
        <button className={s.tool} title="Back to Virtual Lab" onClick={back}>
          <ArrowLeft size={16} />
          Virtual Lab
        </button>
        <input
          aria-label="Project name"
          className={s.field + " !min-w-32 w-64 font-semibold"}
          maxLength={100}
          value={p.name}
          onChange={(e) => change({ name: e.target.value })}
        />
        <button className={s.tool} title="Save draft" onClick={() => void persist(p).catch(fail)}>
          <Save size={15} />
          {dirty || (mine && place !== "account") ? "Unsaved" : "Saved"}
        </button>
        <button className={s.tool} title="Undo" onClick={() => travel(true)}>
          <Undo2 size={15} />
        </button>
        <button className={s.tool} title="Redo" onClick={() => travel(false)}>
          <Redo2 size={15} />
        </button>
        <span className="ml-auto rounded-full text-warning bg-warning-soft px-2 py-1 text-caption font-semibold">
          {ctx.demo
            ? runtime.mode
            : p.mode === "SQL Workspace"
              ? "SQLite · private database"
              : "Monaco · CPU practice"}
        </span>
        {ctx.demo && (
          <>
            <select
              aria-label="Runtime"
              className={s.field + " !min-w-32"}
              value={p.runtime}
              onChange={(e) => {
                act("disconnect");
                change({ runtime: e.target.value });
              }}
            >
              <option value="">No runtime</option>
              {ctx.config.machines
                .filter((m) => !m.gpu || p.lab.gpu)
                .map((m) => (
                  <option key={m.name} disabled={!!task?.runtime && task.runtime !== m.name}>
                    {m.name}
                  </option>
                ))}
            </select>
            <button
              className={s.tool + " border border-slate-400/50"}
              disabled={inactive(session.phase) && !canStart}
              onClick={() => act(connected ? "disconnect" : inactive(session.phase) ? "connect" : "cancel")}
            >
              {connected ? "Disconnect" : inactive(session.phase) ? "Connect" : "Cancel queue"}
            </button>
            <button className={s.tool} title="Resource monitor" onClick={() => setPanel("Resources")}>
              <Activity size={15} />
              GPU {duration(policy.gpu * 60 - session.usage.gpu)}
            </button>
          </>
        )}
        <button className={s.tool} title="Editor theme" onClick={() => setDark(!dark)}>
          {dark ? <Sun size={16} /> : <Moon size={16} />}
        </button>
        <button className={s.tool} title="Fullscreen" onClick={full}>
          <Fullscreen size={16} />
        </button>
        <Button size="sm" className="shrink-0" onClick={() => setSubmit(true)}>
          <ClipboardList size={15} />
          Submit project
        </Button>
      </header>
      <div className={s.strip}>
        <Menu size={15} />
        {Object.keys(menus)
          .filter((k) => ctx.demo || !["Runtime", "Tools", "Help"].includes(k))
          .map((k) => (
            <button
              key={k}
              className={s.tool}
              aria-pressed={menu === k}
              onClick={() => setMenu(k === menu ? "" : k)}
            >
              {k}
            </button>
          ))}
        <span className="ml-auto font-medium" role="status">
          {ctx.demo ? session.phase : p.mode === "SQL Workspace" ? "SQLite · 6 s per query" : "No network · short runs"}
          {session.position > 0 && " · #" + session.position + " · ~" + session.position * 2 + "s"}
        </span>
        {connected && (
          <button className={s.tool} onClick={() => act("stop")}>
            Stop
          </button>
        )}
      </div>
      {menu && (
        <div className={s.strip}>
          {Object.entries(menus[menu]).map(([key, fn]) => (
            <button
              className={s.tool}
              key={key}
              onClick={() => {
                setMenu("");
                fn();
              }}
            >
              {key}
            </button>
          ))}
        </div>
      )}
      {(!lab || session.warning || notice) && (
        <div className="bg-warning-soft text-warning flex px-3 py-1 items-center gap-3" role="alert">
          {!lab ? "Lab disabled. Files remain available." : session.warning} {notice}
          {notice && (
            <button className={s.tool} onClick={() => setNotice("")}>
              Dismiss
            </button>
          )}
        </div>
      )}
      {task && (
        <details className="px-3 py-1 max-h-32 overflow-auto">
          <summary>
            {task.title} · {p.status} · Due {task.due}
          </summary>
          <p>{task.instructions}</p>
          <p>Criteria · {task.criteria}</p>
        </details>
      )}
      <div className="flex relative flex-1 min-h-0">
        <nav className={s.rail}>
          {Object.entries(panels)
            .filter(([key]) => ctx.demo || ["Explorer", "Search", "History"].includes(key))
            .map(([key, Icon]) => (
              <button
                key={key}
                className={s.tool}
                title={key}
                aria-pressed={panel === key}
                onClick={() => setPanel(panel === key ? "" : key)}
              >
                <Icon size={19} />
              </button>
            ))}
        </nav>
        {panel && (
          <aside className={s.side}>
            <div className="flex items-center justify-between mb-2">
              <strong>{panel}</strong>
              <button className={s.tool} title="Hide panel" onClick={() => setPanel("")}>
                <X size={15} />
              </button>
            </div>
            {["Explorer", "Search", "Datasets"].includes(panel) ? (
              <Explorer
                key={panel}
                files={p.files}
                active={active}
                open={open}
                replace={replace}
                fail={fail}
                budget={budget}
                datasets={panel === "Datasets"}
                search={panel === "Search"}
              />
            ) : (
              <Panels {...{ panel, p, engine, open, database, active }} choose={setDatabase} />
            )}
          </aside>
        )}
        <main className={s.section}>
          <div className={s.strip}>
            {tabs
              .filter((t) => p.files.some((f) => f.path === t))
              .map((t) => (
                <div key={t} className="flex items-center">
                  <button className={s.tool} aria-pressed={active === t} onClick={() => open(t)}>
                    {t.split("/").at(-1)}
                    {active === t && dirty ? " •" : ""}
                  </button>
                  <button
                    className={s.tool}
                    title={"Close " + t}
                    onClick={() => {
                      const next = tabs.filter((v) => v !== t);
                      setTabs(next);
                      if (active === t) setActive(next.at(-1) ?? "");
                    }}
                  >
                    <X size={12} />
                  </button>
                </div>
              ))}
          </div>
          {entry ? (
            <>
              <div className="px-3 py-1 truncate text-caption opacity-80">
                {p.name} / {entry.path.split("/").join(" / ")}
              </div>
              {notebook ? (
                <Book
                  key={entry.path + epoch}
                  text={entry.text}
                  change={(v) => update(entry.path, v)}
                  {...{ engine, dark, fail, canStart }}
                />
              ) : p.mode === "Coding Workspace" && !ctx.demo && !entry.data && !["csv", "json", "txt", "md"].includes(ext(entry.path)) ? (
                <Coding key={"coding" + epoch} {...{ p, entry, dark, add }} change={update} cursor={setCursor} />
              ) : (
                <Editor
                  key={entry.path}
                  {...{ p, entry, engine, dark, preview, database, add }}
                  change={update}
                  cursor={setCursor}
                  toggle={() => setPreview(!preview)}
                />
              )}
            </>
          ) : (
            <button className={s.tool + " m-auto"} onClick={() => setPanel("Explorer")}>
              Open or create a file in Explorer
            </button>
          )}
        </main>
      </div>
      <footer className={s.strip + " !bg-navy !text-white text-caption !gap-4"}>
        <span>{entry ? (language[ext(entry.path)] ?? p.tech) : p.tech}</span>
        {cursor}
        {ctx.demo && (
          <>
            <span>{session.phase}</span>
            <span>CPU {metrics.cpu}%</span>
            <span>RAM {metrics.ram.toFixed(1)} GB</span>
          </>
        )}
        <span>{(totalBytes / 1048576).toFixed(2)} MB</span>
        <span className="ml-auto"><span data-testid="save-status">{dirty ? "Saving…" : !mine ? "Saved on this device" : place === "account" ? "Saved to your account" : "Saved in this browser only. Trying to reach your account…"}</span></span>
      </footer>
      <ChoiceHost />
      {submit && (
        <div className="text-ink [color-scheme:light]">
          <Submit
            p={p}
            history={history}
            close={() => setSubmit(false)}
            save={async (snapshot) => {
              const next = { ...p, status: snapshot.status, description: snapshot.description };
              await persist(next, snapshot);
              setHistory([snapshot, ...history]);
              current.current = next;
              setProject(next);
            }}
          />
        </div>
      )}
    </div>
  );
}
