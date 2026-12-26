"use client";
import { useEffect, useState } from "react";
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Download, Pause, Play, RotateCw, Square, Upload } from "lucide-react";
import { cn } from "@/lib/cn";
import { message } from "../model";
import { isGpu, type Report, type Start } from "../workspaces";
import Frame from "./Frame";
import { q, useAction, useLab, useLoad, type Item } from "./bridge";
import { bytesOf, downloadFile, uploadFiles, useDocs, type Content } from "./docs";
import { Editors } from "./Files";
import { Bar, clock, jobTone, Log, mib, plain, Tool, useJob, useJobs, Wrong } from "./kit";
import { Badge } from "@/components/ui";
import Terminals from "./Terminals";

type Kernel = { id: string; path: string; state: string };
type Sample = { columns: string[]; rows: string[][]; types: string[]; missing: number[] };
type Variable = { name: string; type: string; shape?: string; value?: string; bytes?: number; table?: Sample };
const models = [".pt", ".pth", ".ckpt", ".keras", ".h5", ".pkl", ".joblib", ".onnx", ".safetensors"];
const datasets = [".csv", ".tsv", ".json", ".jsonl", ".xlsx", ".xls", ".parquet"];
const pictures = [".png", ".jpg", ".jpeg"];
const ends = (f: Item, list: string[]) => list.some((e) => f.name.toLowerCase().endsWith(e));

function useKernels() {
  const { bridge } = useLab();
  const { data } = useLoad(() => bridge.ask<Kernel[]>("kernel.list"), "kernels", 2500);
  return data ?? [];
}
function KernelButtons({ kernels }: { kernels: Kernel[] }) {
  const { bridge } = useLab();
  const { busy, act } = useAction();
  const k = kernels.find((x) => x.state === "busy") ?? kernels[0];
  return (
    <>
      <span className="px-2 text-label" data-testid="kernel-state">{k ? `${k.path} · kernel ${k.state}` : "No kernel is running. Open a notebook to start one."}</span>
      <Tool disabled={!k || !!busy} onClick={() => void act("interrupt", () => bridge.ask("kernel.act", { kernel: k!.id, action: "interrupt" }))}><Pause size={14} /> Interrupt kernel</Tool>
      <Tool disabled={!k || !!busy} onClick={() => confirm("Restart the kernel? All variables are lost.") && void act("restart", () => bridge.ask("kernel.act", { kernel: k!.id, action: "restart" }))}><RotateCw size={14} /> Restart kernel</Tool>
    </>
  );
}
function Preview({ table }: { table: Sample }) {
  return (
    <div className="overflow-auto rounded-tile border border-line">
      <table className="text-caption"><thead className="bg-surface-2"><tr>{table.columns.map((c, i) => <th key={i} className="whitespace-nowrap px-2 py-1 text-left font-medium">{c}<br /><span className="font-normal text-muted">{table.types[i]}{table.missing[i] ? ` · ${table.missing[i]} missing` : ""}</span></th>)}</tr></thead>
        <tbody>{table.rows.map((r, i) => <tr key={i} className="border-t border-line-soft">{r.map((v, j) => <td key={j} className="whitespace-nowrap px-2 py-0.5">{v}</td>)}</tr>)}</tbody></table>
    </div>
  );
}
function Variables({ kernels }: { kernels: Kernel[] }) {
  const { bridge } = useLab();
  const [chosen, setChosen] = useState("");
  const k = kernels[0];
  const { data, error } = useLoad(async () => (k && k.state !== "busy" ? bridge.ask<Variable[]>("kernel.variables", { kernel: k.id }) : k ? Promise.reject(Error("The kernel is busy. Variables appear when it is ready.")) : []), "variables" + (k?.id ?? ""), 3000);
  const shown = data?.find((v) => v.name === chosen);
  return (
    <div className="space-y-2 p-3 text-label" data-testid="variables">
      {error && <p className="text-muted">{error}</p>}
      {!data?.length && !error && <p className="text-muted">Run a cell. Its variables appear here.</p>}
      <ul className="divide-y divide-line-soft">{data?.map((v) => (
        <li key={v.name}><button type="button" className={cn("w-full py-1.5 text-left", v.name === chosen && "text-brand")} onClick={() => setChosen(v.name === chosen ? "" : v.name)}>
          <span className="flex"><b className="mr-auto font-medium">{v.name}</b><span className="text-muted">{v.type}{v.shape && " " + v.shape}</span></span>
          {v.value && <span className="block truncate text-caption text-muted">{v.value}</span>}
          {v.bytes !== undefined && <span className="text-caption text-muted">{(v.bytes / 1024).toFixed(1)} KB</span>}
        </button></li>
      ))}</ul>
      {shown?.table && <Preview table={shown.table} />}
    </div>
  );
}
/** Read with pandas in the environment, so types and missing values are what the notebook will see. */
const describe = (path: string, sheet = "") => `python -m irep_inspect ${q(path)} ${sheet && q(sheet)}`;
type Info = { path: string; rows: number; columns: number; table: Sample; sheets: string[]; sheet: string };
function Datasets({ files, reread }: { files: Item[]; reread: () => void }) {
  const { bridge, notify } = useLab();
  const { busy, act } = useAction();
  const [info, setInfo] = useState<Info>();
  const [wrong, setWrong] = useState("");
  const list = files.filter((f) => ends(f, datasets));
  const look = (path: string, sheet = "") => act(path, async () => {
    setWrong("");
    try {
      setInfo({ path, sheet, ...(await bridge.json<Omit<Info, "path" | "sheet">>(describe(path, sheet), 60)) });
    } catch (e) {
      setInfo(undefined);
      setWrong(path + ": " + message(e));
    }
  });
  return (
    <div className="space-y-2 p-3 text-label">
      <label className="inline-flex cursor-pointer items-center gap-1.5 text-brand"><Upload size={14} /> Upload dataset
        <input type="file" multiple className="sr-only" aria-label="Upload dataset" onChange={(e) => {
          const chosen = [...(e.target.files ?? [])];
          e.target.value = "";
          void act("upload", async () => { await uploadFiles(bridge, chosen, "", notify); notify(""); reread(); });
        }} /></label>
      <ul className="divide-y divide-line-soft">{list.map((f) => (
        <li key={f.path} className="flex items-center gap-2 py-1.5"><button type="button" className="mr-auto truncate text-left hover:text-brand" onClick={() => void look(f.rel!)}>{f.rel}</button><span className="text-caption text-muted">{busy === f.rel ? "Reading…" : mib(f.size)}</span></li>
      ))}</ul>
      {!list.length && <p className="text-muted">No CSV, Excel, JSON or Parquet files yet.</p>}
      <Wrong>{wrong}</Wrong>
      {info && <><p className="font-medium">{info.path} · {info.rows} rows · {info.columns} columns</p>
        {info.sheets.length > 1 && <label className="flex items-center gap-2">Sheet<select aria-label="Sheet" className="h-7 rounded-tile border border-line px-1" value={info.sheet || info.sheets[0]} onChange={(e) => void look(info.path, e.target.value)}>{info.sheets.map((n) => <option key={n}>{n}</option>)}</select></label>}
        <Preview table={info.table} /></>}
    </div>
  );
}
function Picture({ item }: { item: Item }) {
  const { bridge } = useLab();
  const { data } = useLoad(() => bridge.ask<Content>("fs.read", { path: item.path, binary: true }), item.path + item.time);
  const [url, setUrl] = useState("");
  useEffect(() => {
    if (!data?.binary) return;
    const made = URL.createObjectURL(new Blob([bytesOf(data.binary)]));
    const timer = setTimeout(() => setUrl(made), 0);
    return () => { clearTimeout(timer); URL.revokeObjectURL(made); };
  }, [data]);
  // eslint-disable-next-line @next/next/no-img-element -- from the workspace, not from a URL
  return <figure className="rounded-tile border border-line p-2"><figcaption className="mb-1 text-caption text-muted">{item.rel}</figcaption>{url && <img alt={item.rel} src={url} className="w-full" />}</figure>;
}

/** JupyterLab itself, with a panel that reads the running kernel and the project's files. */
export function DataLab({ grant }: { grant: Start }) {
  const { bridge } = useLab();
  const kernels = useKernels();
  const [side, setSide] = useState<"variables" | "datasets" | "outputs" | "">("variables");
  const { data: files = [], refresh } = useLoad(() => bridge.ask<Item[]>("fs.find", { ext: [...datasets, ...pictures] }), "files", 5000);
  const outputs = files.filter((f) => ends(f, pictures)).sort((a, b) => b.time - a.time);
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-surface text-body text-ink" data-testid="data-lab">
      <Bar><KernelButtons kernels={kernels} /><span className="ml-auto" />
        {([["variables", "Variables"], ["datasets", "Datasets"], ["outputs", "Outputs"]] as const).map(([key, name]) => <Tool key={key} active={side === key} onClick={() => setSide(side === key ? "" : key)}>{name}</Tool>)}</Bar>
      <div className="flex min-h-0 flex-1">
        <div className="min-w-0 flex-1"><Frame title="JupyterLab" key={grant.origin} grant={grant} /></div>
        {side && <aside aria-label="Notebook details" className="w-80 shrink-0 overflow-auto border-l border-line">
          {side === "variables" ? <Variables kernels={kernels} /> : side === "datasets" ? <Datasets files={files} reread={refresh} /> : (
            <div className="space-y-3 p-3">{outputs.slice(0, 12).map((f) => <Picture key={f.path} item={f} />)}{!outputs.length && <p className="text-label text-muted">Charts that you save as PNG or JPG appear here.</p>}</div>
          )}</aside>}
      </div>
    </div>
  );
}

type Run = { name: string; total?: number; job?: string; time: number; points: Record<string, number>[] };
const colors = ["var(--color-brand)", "var(--color-danger-fill)", "var(--color-success-fill)", "var(--color-violet)", "var(--color-warning-fill)"];
function Chart({ data, keys, unit = "" }: { data: Record<string, number>[]; keys: string[]; unit?: string }) {
  return (
    <div className="h-36"><ResponsiveContainer><LineChart data={data} margin={{ left: -18, right: 6, top: 6 }}>
      <CartesianGrid stroke="var(--color-line-soft)" /><XAxis dataKey="step" tick={{ fontSize: 12 }} /><YAxis tick={{ fontSize: 12 }} unit={unit} domain={unit ? [0, 100] : ["auto", "auto"]} />
      <Tooltip /><Legend wrapperStyle={{ fontSize: 12 }} />
      {keys.map((k, i) => <Line key={k} dataKey={k} dot={false} isAnimationActive={false} stroke={colors[i % colors.length]} strokeWidth={2} />)}
    </LineChart></ResponsiveContainer></div>
  );
}
function Meter({ label, value, text, warn = true }: { label: string; value: number; text: string; warn?: boolean }) {
  return <div className="text-label"><p className="flex"><span className="mr-auto">{label}</span>{text}</p><div className="h-1.5 rounded-full bg-line-soft"><div className={cn("h-full rounded-full", warn && value > 90 ? "bg-danger-fill" : "bg-brand")} style={{ width: Math.min(100, value) + "%" }} /></div></div>;
}

export function AiLab({ grant, host, machine, change, openNotebook }: {
  grant: Start; host?: Report | null; machine: string; change: (machine: string) => void; openNotebook: (path: string) => void;
}) {
  const { bridge, stats, cpu, past, notify } = useLab();
  const kernels = useKernels();
  const docs = useDocs("ai");
  const { busy, act } = useAction();
  const { jobs, start } = useJobs("training");
  const [center, setCenter] = useState<"notebook" | "editor">("notebook");
  const [bottom, setBottom] = useState<"log" | "terminal" | "">("log");
  const [picked, setPicked] = useState("");
  const [args, setArgs] = useState("");
  const { data: files = [], refresh } = useLoad(() => bridge.ask<Item[]>("fs.find", {}), "files", 5000);
  const { data: runs = [] } = useLoad(() => bridge.ask<Run[]>("runs"), "runs", 2000);
  const job = jobs.find((j) => j.id === picked) ?? jobs[0];
  const log = useJob(job?.id);
  const running = jobs.find((j) => j.state === "Running");
  const run = runs[0];
  const last = run?.points.at(-1);
  const names = [...new Set((run?.points ?? []).flatMap(Object.keys))].filter((k) => !["step", "epoch", "time"].includes(k));
  const losses = names.filter((n) => /loss|error/.test(n));
  const others = names.filter((n) => !losses.includes(n));
  const script = docs.active.endsWith(".py") && center === "editor" ? docs.active : (files.find((f) => f.rel === "train.py")?.rel ?? "");
  const gpu = !!host?.gpu;
  const torch = grant.session.profile === "torch"; // The only environment that is built for the GPU.
  const groups: [string, Item[]][] = [
    ["Notebooks", files.filter((f) => ends(f, [".ipynb"]))], ["Datasets", files.filter((f) => ends(f, datasets) && !f.rel!.startsWith("runs/"))],
    ["Python scripts", files.filter((f) => ends(f, [".py"]))], ["Models and checkpoints", files.filter((f) => ends(f, models))],
  ];
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-surface text-body text-ink" data-testid="ai-lab">
      <Bar>
        <label className="flex items-center gap-1.5 text-label">Runtime
          <select aria-label="Runtime" className="h-7 rounded-tile border border-line px-1" value={machine} onChange={(e) => confirm("Changing the runtime restarts the workspace. Files stay, variables and running training end.") && change(e.target.value)}>
            {Object.entries(host?.machines ?? { [machine]: [0, 0] }).filter(([n]) => n !== "Virtual Machine" && (!isGpu(n) || torch)).map(([n, [c, r]]) => <option key={n} value={n}>{n}{c ? ` · ${c} vCPU · ${r} GB` : ""}</option>)}
            {(!gpu || !torch) && <option disabled>{gpu ? "GPU · needs a PyTorch project" : "GPU · not available on this server"}</option>}
          </select></label>
        <KernelButtons kernels={kernels} />
        <span className="ml-auto" />
        <Tool active={center === "notebook"} onClick={() => setCenter("notebook")}>Notebook</Tool>
        <Tool active={center === "editor"} onClick={() => setCenter("editor")}>Python editor</Tool>
      </Bar>
      <div className="flex min-h-0 flex-1">
        <aside aria-label="Project" className="w-60 shrink-0 overflow-auto border-r border-line p-2 text-label">
          <label className="mb-2 inline-flex cursor-pointer items-center gap-1.5 text-brand"><Upload size={14} /> Upload files
            <input type="file" multiple className="sr-only" aria-label="Upload files" onChange={(e) => {
              const chosen = [...(e.target.files ?? [])];
              e.target.value = "";
              void act("upload", async () => { await uploadFiles(bridge, chosen, "", notify); notify(""); refresh(); });
            }} /></label>
          {groups.map(([name, list]) => (
            <div key={name} className="mb-3"><p className="font-medium">{name}</p>
              {list.map((f) => (
                <div key={f.path} className="flex items-center gap-1 py-0.5"><button type="button" className="mr-auto truncate text-left hover:text-brand" title={f.rel} onClick={() => {
                  if (name === "Notebooks") { setCenter("notebook"); openNotebook(f.rel!); }
                  else if (name !== "Models and checkpoints") { setCenter("editor"); void docs.open(f.rel!); }
                }}>{f.rel}</button><span className="text-caption text-muted">{f.size < 1048576 ? Math.ceil(f.size / 1024) + " KB" : mib(f.size)}</span>
                  <button type="button" title={"Download " + f.rel} onClick={() => void act("download", () => downloadFile(bridge, f.path))}><Download size={13} /></button></div>
              ))}
              {!list.length && <p className="text-caption text-muted">None</p>}</div>
          ))}
        </aside>
        <div className="flex min-w-0 flex-1 flex-col">
          <div className={cn("min-h-0 flex-1", center !== "notebook" && "hidden")}><Frame title="JupyterLab" key={grant.ticket} grant={grant} /></div>
          {center === "editor" && <div className="min-h-0 flex-1"><Editors docs={docs} empty="Open a Python script from the left." /></div>}
          <Bar dark>
            <Tool dark active={bottom === "log"} onClick={() => setBottom(bottom === "log" ? "" : "log")}>Training log</Tool>
            <Tool dark active={bottom === "terminal"} onClick={() => setBottom(bottom === "terminal" ? "" : "terminal")}>Terminal</Tool>
            <span className="ml-auto text-label">{script ? "python " + script : "Add a train.py script"}</span>
            <input aria-label="Script arguments" placeholder="--epochs 40" className="h-7 w-32 rounded-tile bg-term-line px-2 text-label" value={args} onChange={(e) => setArgs(e.target.value)} />
            {running ? <Tool dark className="bg-danger" onClick={() => void act("stop", () => bridge.ask("job.stop", { job: running.id }))}><Square size={13} /> Stop training</Tool>
              : <Tool dark className="bg-action" disabled={!script || !!busy} onClick={() => void act("train", async () => { await docs.saveAll(); setBottom("log"); setPicked((await start("python " + q(script) + " " + args, script)).id); })}><Play size={13} /> Start training</Tool>}
          </Bar>
          {bottom && <div className="flex h-52 shrink-0">
            {bottom === "terminal" ? <div className="min-w-0 flex-1"><Terminals /></div> : <>
              <ul aria-label="Training jobs" className="w-52 shrink-0 overflow-auto border-r border-term-line bg-term-chrome p-1 text-label text-term-text">{jobs.map((j) => <li key={j.id}><button type="button" className={cn("w-full rounded-tile px-2 py-1 text-left", j.id === job?.id && "bg-term-line")} onClick={() => setPicked(j.id)}>{j.name} · {clock(j.start)}<br /><Badge tone={jobTone(j.state)}>{j.state}</Badge></button></li>)}{!jobs.length && <li className="p-2 opacity-70">No training yet.</li>}</ul>
              <Log className="min-w-0 flex-1" label="Training log" text={plain(log.text)} /></>}
          </div>}
        </div>
        <aside aria-label="Resources and metrics" className="w-80 shrink-0 space-y-4 overflow-auto border-l border-line p-3">
          <section className="space-y-2"><h3 className="font-semibold">Resources</h3>
            <Meter label="Processor" value={cpu} text={cpu.toFixed(0) + "%"} />
            {stats?.memory_limit && <Meter label="Memory" value={(stats.memory / stats.memory_limit) * 100} text={mib(stats.memory) + " of " + mib(stats.memory_limit)} />}
            {stats?.gpu ? <><Meter label={stats.gpu.name} value={stats.gpu.load} text={stats.gpu.load + "%"} /><Meter label="GPU memory" value={(stats.gpu.memory / stats.gpu.total) * 100} text={stats.gpu.memory + " of " + stats.gpu.total + " MB"} /></>
              : <p className="text-caption text-muted">{gpu && !torch ? "This project has no GPU software. Create a project with the technology PyTorch to use the GPU." : gpu ? "This runtime has no GPU. Choose GPU Standard above to use " + host?.gpuName + "." : "No GPU is available on this lab server."}</p>}
            <Chart data={past.map((p, i) => ({ step: i * 3, CPU: Math.round(p.cpu), Memory: Math.round(p.memory), ...(stats?.gpu ? { GPU: p.gpu } : {}) }))} keys={["CPU", "Memory", ...(stats?.gpu ? ["GPU"] : [])]} unit="%" />
          </section>
          <section className="space-y-2" data-testid="metrics"><h3 className="font-semibold">Experiment {run && "· " + run.name}</h3>
            {!run ? <p className="text-label text-muted">Record metrics with irep_ml in a script or notebook, for example: run = Run(&quot;test&quot;); run.log(loss=0.4).{files.some((f) => f.rel === "train.py") && " See train.py."}</p> : <>
              {run.total && <Meter label="Progress" value={(run.points.length / run.total) * 100} text={run.points.length + " of " + run.total} warn={false} />}
              <p className="text-label">{names.map((n) => n + " " + (typeof last?.[n] === "number" ? last[n].toFixed(4) : "—")).join(" · ")}</p>
              {losses.length > 0 && <Chart data={run.points} keys={losses} />}{others.length > 0 && <Chart data={run.points} keys={others} />}</>}
            <Wrong>{job?.state === "Failed" ? "The last training failed with exit code " + job.code + ". See the training log." : ""}</Wrong>
          </section>
        </aside>
      </div>
    </div>
  );
}
