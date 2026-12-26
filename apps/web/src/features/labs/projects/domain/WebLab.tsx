"use client";
import { useEffect, useRef, useState } from "react";
import { Monitor, Play, RefreshCw, Smartphone, Square, Tablet } from "lucide-react";
import { cn } from "@/lib/cn";
import { operate, type Grant } from "../workspaces";
import Frame from "./Frame";
import { useAction, useLab, useLoad, type Item } from "./bridge";
import { useDocs } from "./docs";
import { Editors, Tree } from "./Files";
import { Bar, Log, plain, Tool, useJob, useJobs } from "./kit";
import Terminals from "./Terminals";

const ports = [3000, 5173, 8000, 5000, 8080, 8501];
const sizes = [["Desktop", 0, Monitor], ["Tablet", 768, Tablet], ["Mobile", 375, Smartphone]] as const;
/** The command that starts this project, from the files it really has. */
async function guess(read: (path: string) => Promise<string>, files: Item[]) {
  const has = (name: string) => files.some((f) => f.rel === name);
  if (has("package.json")) {
    try {
      const { scripts = {}, dependencies, devDependencies } = JSON.parse(await read("package.json"));
      const script = scripts.dev ? "dev" : scripts.start ? "start" : "";
      const install = dependencies || devDependencies ? "[ -d node_modules ] || npm install --no-audit --no-fund; " : "";
      if (script) return install + "npm run " + script;
    } catch {}
  }
  for (const name of ["main.py", "app.py", "server.py"]) {
    if (!has(name)) continue;
    const text = await read(name);
    const app = name.replace(".py", "");
    const setup = has("requirements.txt") ? "pip install -q -r requirements.txt && " : "";
    if (/FastAPI\(/.test(text)) return setup + `uvicorn ${app}:app --reload --port 8000`;
    if (/Flask\(/.test(text)) return setup + `flask --app ${app} run --debug --port 5000`;
    if (/import streamlit/.test(text)) return setup + `streamlit run ${name} --server.port 8501 --server.headless true`;
    return setup + "python " + name;
  }
  for (const name of ["server.js", "index.js", "app.js"]) if (has(name) && !has("index.html")) return "node " + name;
  return "python -m http.server 3000";
}

export default function WebLab({ project, session }: { project: string; session: string }) {
  const { bridge, epoch, stats, notify } = useLab();
  const docs = useDocs("web");
  const { busy, act } = useAction();
  const { jobs, start } = useJobs("server");
  const running = jobs.find((j) => j.state === "Running");
  const log = useJob(running?.id ?? jobs[0]?.id);
  const [command, setCommand] = useState("");
  const [preview, setPreview] = useState<Grant & { port: number }>();
  const [chosen, setChosen] = useState(0);
  const [width, setWidth] = useState(0);
  const [bottom, setBottom] = useState<"terminal" | "server" | "console">("terminal");
  const [messages, setMessages] = useState<{ level: string; text: string }[]>([]);
  // Every port that a program of the student listens on, the usual ones first.
  const found = stats?.ports ?? [];
  const open = [...ports.filter((p) => found.includes(p)), ...found.filter((p) => !ports.includes(p))];
  const port = open.includes(chosen) ? chosen : open[0];
  const { data: project_ } = useLoad(async () => {
    const files = await bridge.ask<Item[]>("fs.find", {});
    return { files, command: await guess(async (path) => (await bridge.ask<{ text?: string }>("fs.read", { path })).text ?? "", files) };
  }, "files");
  const started = useRef(false);
  useEffect(() => {
    if (!project_ || started.current) return;
    started.current = true;
    const first = ["index.html", "src/App.jsx", "src/App.tsx", "app.py", "main.py"].find((n) => project_.files.some((f) => f.rel === n)) ?? project_.files[0]?.rel;
    if (first) setTimeout(() => void docs.open(first), 0);
  }, [project_, docs]);
  const request = async (target: number) => setPreview({ ...(await operate<Grant>("preview", project, { session, port: target })), port: target });
  const latest = useRef(request);
  useEffect(() => {
    latest.current = request;
  });
  // The preview opens by itself when the application starts to listen.
  useEffect(() => {
    if (!epoch) return;
    const timer = setTimeout(() => {
      if (port) latest.current(port).catch((e) => notify(String(e.message ?? e)));
      else setPreview(undefined);
    }, port ? 300 : 0);
    return () => clearTimeout(timer);
  }, [port, epoch, notify]);
  useEffect(() => {
    if (!preview) return;
    const receive = (e: MessageEvent) => {
      const row = e.origin === preview.origin && e.data?.irepConsole;
      if (row) setMessages((all) => [...all, { level: String(row.level), text: String(row.text) }].slice(-500));
    };
    addEventListener("message", receive);
    return () => removeEventListener("message", receive);
  }, [preview]);
  const errors = messages.filter((m) => m.level === "error").length;
  const usual = project_?.command ?? "";
  return (
    <div className="flex min-h-0 w-full min-w-0 flex-1 flex-col bg-surface text-body text-ink" data-testid="web-lab">
      <Bar>
        {running ? (
          <Tool className="bg-danger text-white hover:bg-danger" onClick={() => void act("stop", () => bridge.ask("job.stop", { job: running.id }))}><Square size={13} /> Stop</Tool>
        ) : (
          <Tool className="bg-action text-white hover:bg-action-hover" disabled={!!busy || !epoch || !(command || usual)} onClick={() => void act("run", async () => {
            await docs.saveAll();
            setBottom("server");
            await start(command || usual, "Development server");
          })}><Play size={13} /> Run</Tool>
        )}
        <input aria-label="Start command" className="h-7 min-w-0 flex-1 rounded-tile border border-line px-2 font-mono text-label" placeholder={usual} value={command} onChange={(e) => setCommand(e.target.value)} />
        <Tool disabled={!port} title="Refresh preview" onClick={() => void act("refresh", () => request(port))}><RefreshCw size={14} /> Refresh</Tool>
        {sizes.map(([name, w, Icon]) => <Tool key={name} title={name} aria-label={name} active={width === w} onClick={() => setWidth(w)}><Icon size={15} /></Tool>)}
      </Bar>
      <div className="flex min-h-0 flex-1">
        <aside className="w-56 shrink-0 border-r border-line"><Tree search active={docs.active} onOpen={(p) => void docs.open(p)} /></aside>
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="min-h-0 flex-1"><Editors docs={docs} /></div>
          <div className="flex h-64 shrink-0 flex-col border-t border-line">
            <Bar dark>
              {([["terminal", "Terminal"], ["server", "Server output"], ["console", "Browser console" + (errors ? ` (${errors})` : "")]] as const).map(([key, name]) => (
                <Tool dark key={key} active={bottom === key} onClick={() => setBottom(key)}>{name}</Tool>
              ))}
              {bottom === "console" && <Tool dark className="ml-auto" onClick={() => setMessages([])}>Clear</Tool>}
            </Bar>
            <div className={cn("min-h-0 flex-1", bottom !== "terminal" && "hidden")}><Terminals /></div>
            {bottom === "server" && <Log className="min-h-0 flex-1" label="Server output" text={(jobs[0] ? "$ " + jobs[0].cmd + "\n" : "") + plain(log.text) + (log.info ? `\n[${log.info.state}, exit code ${log.info.code}]` : "")} />}
            {bottom === "console" && (
              <ul aria-label="Browser console" className="min-h-0 flex-1 overflow-auto bg-term-bg p-2 font-mono text-label text-term-text">
                {messages.map((m, i) => (
                  <li key={i} className={cn("whitespace-pre-wrap border-b border-term-line py-0.5", m.level === "error" ? "text-ansi-red" : m.level === "warn" ? "text-ansi-yellow" : m.level === "page" && "opacity-60")}>
                    {m.level === "page" ? "Page loaded: " + m.text : m.text}
                  </li>
                ))}
                {!messages.length && <li className="opacity-70">Messages from your page appear here.</li>}
              </ul>
            )}
          </div>
        </div>
        <section aria-label="Live preview" className="flex w-2/5 min-w-0 flex-col border-l border-line bg-line-soft">
          <Bar>
            <span className={cn("size-2 rounded-full", port ? "bg-success-fill" : "bg-subtle")} />
            {open.length > 1 ? (
              <select aria-label="Preview port" value={port} onChange={(e) => setChosen(Number(e.target.value))}>{open.map((p) => <option key={p}>{p}</option>)}</select>
            ) : <span className="text-label">{port ? "localhost:" + port : "No application is running"}</span>}
            {width > 0 && <span className="ml-auto text-caption text-muted">{width} px</span>}
          </Bar>
          {preview ? (
            <div className="min-h-0 flex-1 overflow-auto">
              <div className="mx-auto h-full bg-surface" style={{ width: width || "100%" }}><Frame title="Application preview" key={preview.ticket} grant={preview} /></div>
            </div>
          ) : <p className="m-auto max-w-60 text-center text-label text-muted">Click Run. Your application appears here as soon as it listens on a port.</p>}
        </section>
      </div>
    </div>
  );
}
