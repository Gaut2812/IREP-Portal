"use client";
import { useState } from "react";
import { Activity, Box, Container, FileText, GitBranch, Layers, LayoutDashboard, Play, RefreshCw, Rocket, Ship, SquareTerminal, Trash2, Workflow } from "lucide-react";
import { Badge, Button } from "@/components/ui";
import { q, useAction, useLab, useLoad, type Item, type Job } from "./bridge";
import { useDocs } from "./docs";
import { Editors, Tree } from "./Files";
import { clock, Grid, Head, jobTone, Log, mib, Nav, plain, Tile, Tool, useJob, useJobs, Wrong } from "./kit";
import Pipelines from "./Pipelines";
import Terminals, { type Shell } from "./Terminals";

type Section = "overview" | "repositories" | "containers" | "images" | "pipelines" | "kubernetes" | "deployments" | "monitoring" | "logs" | "terminal";
const icon = 16;
const sections: { key: Section; name: string; icon: React.ReactNode }[] = [
  { key: "overview", name: "Overview", icon: <LayoutDashboard size={icon} /> }, { key: "repositories", name: "Repositories", icon: <GitBranch size={icon} /> },
  { key: "containers", name: "Containers", icon: <Container size={icon} /> }, { key: "images", name: "Images", icon: <Layers size={icon} /> },
  { key: "pipelines", name: "Pipelines", icon: <Workflow size={icon} /> }, { key: "kubernetes", name: "Kubernetes", icon: <Ship size={icon} /> },
  { key: "deployments", name: "Deployments", icon: <Rocket size={icon} /> }, { key: "monitoring", name: "Monitoring", icon: <Activity size={icon} /> },
  { key: "logs", name: "Logs", icon: <FileText size={icon} /> }, { key: "terminal", name: "Terminal", icon: <SquareTerminal size={icon} /> },
];
const lines = <T,>(text: string) => text.split("\n").filter((l) => l.startsWith("{")).map((l) => JSON.parse(l) as T);
type Box_ = { ID: string; Names: string; Image: string; State: string; Status: string; Ports: string; Labels: string };
type Image = { ID: string; Repository: string; Tag: string; Size: string; CreatedSince: string };
type Usage = { Name: string; CPUPerc: string; MemUsage: string; MemPerc: string; NetIO: string; BlockIO: string };
type Kube = { items: { kind: string; metadata: { name: string; namespace: string }; spec: { replicas?: number; ports?: { port: number; nodePort?: number }[]; type?: string }; status: { phase?: string; readyReplicas?: number; containerStatuses?: { ready: boolean; restartCount: number; state: Record<string, { reason?: string }> }[]; conditions?: { type: string; status: string }[] } }[] };
export type Go = (section: Section, extra?: { job?: string; shell?: Shell; container?: string }) => void;

const useContainers = (ms = 4000) => {
  const { bridge } = useLab();
  return useLoad(async () => lines<Box_>(await bridge.run("docker ps -a --no-trunc --format json")), "containers", ms);
};
const usePods = () => {
  const { bridge } = useLab();
  const active = useLoad(async () => (await bridge.ask<{ out: string }>("exec", { cmd: "systemctl is-active k3s" })).out.trim(), "k3s", 4000);
  const up = active.data === "active";
  const all = useLoad(async () => (up ? bridge.json<Kube>("kubectl get nodes,deployments,pods,services -A -o json", 20) : { items: [] }), "kube" + up, 5000);
  return { state: active.data, up, items: all.data?.items ?? [], error: up ? all.error : "", refresh: all.refresh };
};
function JobView({ job }: { job?: Job }) {
  const { bridge } = useLab();
  const { act } = useAction();
  const log = useJob(job?.id);
  if (!job) return null;
  const now = log.info ?? job;
  return (
    <div className="mt-4 overflow-hidden rounded-card border border-line">
      <div className="flex items-center gap-2 bg-surface-2 px-3 py-1.5 text-label"><Badge tone={jobTone(now.state)}>{now.state}</Badge><span className="truncate font-mono">{job.cmd}</span>
        {now.end && <span className="ml-auto text-muted">{(now.end - now.start).toFixed(1)} s</span>}
        {now.state === "Running" && <Tool className="ml-auto text-danger" onClick={() => void act("stop", () => bridge.ask("job.stop", { job: job.id }))}>Stop</Tool>}</div>
      <Log className="h-72" text={plain(log.text)} />
    </div>
  );
}

function Overview({ go }: { go: Go }) {
  const { bridge, stats, cpu } = useLab();
  const { data: boxes = [], error } = useContainers();
  const { data: images } = useLoad(async () => lines<Image>(await bridge.run("docker images --format json")).length, "count");
  const kube = usePods();
  const { jobs } = useJobs();
  const running = boxes.filter((b) => b.State === "running");
  const pods = kube.items.filter((i) => i.kind === "Pod");
  return (
    <>
      <Head title="Overview" note="Everything here runs in your own virtual machine." />
      <Wrong>{error}</Wrong>
      <div className="grid gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Tile label="Running containers" value={running.length} note={boxes.length - running.length + " stopped"} /><Tile label="Images" value={images ?? "—"} />
        <Tile label="Kubernetes" value={kube.up ? "Running" : "Stopped"} note={kube.up ? pods.length + " pods" : "Start it under Kubernetes"} /><Tile label="Processor" value={cpu.toFixed(0) + "%"} note={stats && stats.cores + " cores"} />
        <Tile label="Memory" value={stats ? mib(stats.memory) : "—"} note={stats?.memory_limit && "of " + mib(stats.memory_limit)} /><Tile label="Disk free" value={stats?.root_free ? mib(stats.root_free) : "—"} />
      </div>
      <h3 className="mb-2 mt-5 font-semibold">Recent jobs</h3>
      <Grid head={["Job", "State", "Started", "Command"]} empty="No builds or deployments yet." rows={jobs.slice(0, 8).map((j) => ({ key: j.id, cells: [<button key="n" type="button" className="text-brand" onClick={() => go("logs", { job: j.id })}>{j.name}</button>, <Badge key="s" tone={jobTone(j.state)}>{j.state}</Badge>, clock(j.start), <span key="c" className="font-mono text-caption">{j.cmd.slice(0, 90)}</span>] }))} />
    </>
  );
}

function Repositories() {
  const { bridge, notify } = useLab();
  const { busy, act } = useAction();
  const docs = useDocs("repository");
  const [repo, setRepo] = useState("");
  const [note, setNote] = useState("");
  const [url, setUrl] = useState("");
  const { data: repos, error, refresh } = useLoad(async () => (await bridge.run("find . -maxdepth 4 -name .git -not -path '*/node_modules/*' -printf '%h\\n' | sort")).split("\n").filter(Boolean), "repos", 6000);
  const here = repo || repos?.[0] || "";
  const git = "git -C " + q(here) + " ";
  const { data: info, refresh: again } = useLoad(async () => {
    if (!here) return null;
    const out = await bridge.run(`${git}status --porcelain=v1 -b; echo @@; ${git}log -20 --format='%h%x09%an%x09%ar%x09%s' 2>/dev/null; echo @@; ${git}branch --format='%(refname:short)'`);
    const [status, log, branches] = out.split("@@\n");
    return { branch: status.split("\n")[0].slice(3), changes: status.split("\n").slice(1).filter(Boolean), log: log.split("\n").filter(Boolean).map((l) => l.split("\t")), branches: branches.split("\n").filter(Boolean) };
  }, "repo" + here, 5000);
  const run = (label: string, cmd: string) => act(label, async () => { await bridge.run(cmd, 120); refresh(); again(); });
  return (
    <div className="flex h-full flex-col">
      <Head title="Repositories" note="Git repositories in your workspace.">
        <input aria-label="Repository address" placeholder="https://github.com/…" className="h-8 w-64 rounded-tile border border-line px-2 text-label" value={url} onChange={(e) => setUrl(e.target.value)} />
        <Button size="sm" variant="secondary" disabled={!!busy || !/^https:\/\//.test(url)} onClick={() => void run("clone", "git clone -- " + q(url))}>{busy === "clone" ? "Cloning…" : "Clone"}</Button>
        {repos && !repos.includes(".") && <Button size="sm" disabled={!!busy} onClick={() => void run("init", "git init -b main . && { [ -e .gitignore ] || printf '.irep/\\n.terraform/\\n*.tfstate*\\n' > .gitignore; }")}>Initialize this workspace</Button>}
      </Head>
      <Wrong>{error}</Wrong>
      <div className="flex min-h-0 flex-1 gap-3">
        <div className="w-80 shrink-0 space-y-3 overflow-auto text-label">
          {repos?.map((r) => <button type="button" key={r} aria-pressed={r === here} className={"block w-full rounded-tile border px-3 py-2 text-left " + (r === here ? "border-brand bg-brand-soft" : "border-line bg-surface")} onClick={() => setRepo(r)}>{r === "." ? "workspace" : r.replace("./", "")}</button>)}
          {repos && !repos.length && <p className="text-muted">No repository yet.</p>}
          {info && <div className="space-y-2 rounded-card border border-line bg-surface p-3">
            <label className="flex items-center gap-2">Branch<select aria-label="Branch" className="rounded-tile border border-line px-1" value={info.branches.find((b) => info.branch.startsWith(b)) ?? ""} onChange={(e) => void run("switch", git + "switch " + q(e.target.value))}>{!info.branches.length && <option value="">{info.branch}</option>}{info.branches.map((b) => <option key={b}>{b}</option>)}</select>
              <button type="button" className="text-brand" onClick={() => { const n = prompt("Branch name")?.trim(); if (n) void run("branch", git + "switch -c " + q(n)); }}>New branch</button></label>
            <p className="font-medium">{info.changes.length} changed files</p>
            <ul className="max-h-28 overflow-auto font-mono text-caption">{info.changes.map((c) => <li key={c}>{c}</li>)}</ul>
            <input aria-label="Commit message" placeholder="Commit message" className="h-8 w-full rounded-tile border border-line px-2" value={note} onChange={(e) => setNote(e.target.value)} />
            <Button size="sm" disabled={!!busy || !note.trim() || !info.changes.length} onClick={() => void run("commit", `${git}config user.email >/dev/null || ${git}config user.email student@irep.lab; ${git}config user.name >/dev/null || ${git}config user.name Student; ${git}add -A && ${git}commit -qm ${q(note.trim())}`).then(() => { setNote(""); notify(""); })}>Commit all</Button>
            <p className="font-medium">History</p>
            <ul className="space-y-1">{info.log.map(([id, who, when, text]) => <li key={id}><span className="font-mono text-caption text-brand">{id}</span> {text}<br /><span className="text-caption text-muted">{who}, {when}</span></li>)}</ul></div>}
        </div>
        <div className="flex min-w-0 flex-1 overflow-hidden rounded-card border border-line bg-surface"><div className="w-56 shrink-0 border-r border-line"><Tree search active={docs.active} onOpen={(p) => void docs.open(p)} /></div><Editors docs={docs} /></div>
      </div>
    </div>
  );
}

function Containers({ go }: { go: Go }) {
  const { bridge, notify } = useLab();
  const { busy, act } = useAction();
  const { data = [], error, refresh } = useContainers(3000);
  const [form, setForm] = useState({ image: "", name: "", port: "" });
  const does = (verb: string, id: string) => act(verb + id, async () => { await bridge.run(`docker ${verb} ${q(id)}`, 40); refresh(); });
  /** Look first: the list is some seconds old, and small images have no bash, or no shell at all. */
  const shell = (c: { ID: string; Names: string }) => act("shell", async () => {
    const state = (await bridge.ask<{ out: string }>("exec", { cmd: `docker inspect -f '{{.State.Status}}' ${q(c.ID)}` })).out.trim();
    refresh();
    if (state !== "running") throw Error(state ? `The container ${c.Names} is not running (${state}). Start it first.` : `The container ${c.Names} no longer exists.`);
    const found = await bridge.ask<{ code: number; out: string }>("exec", { cmd: `for s in bash ash sh; do docker exec ${q(c.ID)} $s -c exit >/dev/null 2>&1 && echo $s && exit; done; exit 1` });
    if (found.code) throw Error(`The image of ${c.Names} contains no shell. Look at its Logs, or use docker commands in the Terminal.`);
    go("terminal", { shell: { title: c.Names, argv: ["docker", "exec", "-it", c.ID, found.out.trim()], fresh: true } });
  });
  return (
    <>
      <Head title="Containers"><Tool title="Refresh" onClick={refresh}><RefreshCw size={14} /></Tool></Head>
      <Wrong>{error}</Wrong>
      <form className="mb-3 flex flex-wrap gap-2" onSubmit={(e) => {
        e.preventDefault();
        if (form.port && !/^\d{1,5}(:\d{1,5})?$/.test(form.port)) return notify("Write ports as 8080:80 (machine:container).");
        void act("run", async () => { await bridge.run(`docker run -d ${form.name ? "--name " + q(form.name) : ""} ${form.port ? "-p " + form.port : ""} -- ${q(form.image)}`, 180); refresh(); });
      }}>
        {([["image", "Image, for example nginx:alpine"], ["name", "Name (optional)"], ["port", "Ports, 8080:80"]] as const).map(([k, label]) => <input key={k} aria-label={label} placeholder={label} required={k === "image"} className="h-8 rounded-tile border border-line px-2 text-label" value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value.trim() })} />)}
        <Button size="sm" type="submit" disabled={!!busy}><Play size={13} /> {busy === "run" ? "Starting…" : "Run container"}</Button>
      </form>
      <Grid head={["Name", "State", "Image", "Ports", "Actions"]} empty="No containers. Build an image or run one from Docker Hub." rows={data.map((c) => ({ key: c.ID, cells: [
        <b key="n" className="font-medium">{c.Names}</b>, <span key="s"><Badge tone={c.State === "running" ? "success" : "neutral"}>{c.State}</Badge> <span className="text-caption text-muted">{c.Status}</span></span>, c.Image, c.Ports || "—",
        <span key="a" className="flex">{c.State === "running" ? <><Tool disabled={!!busy} onClick={() => void does("stop -t 3", c.ID)}>Stop</Tool><Tool disabled={!!busy} onClick={() => void does("restart -t 3", c.ID)}>Restart</Tool><Tool disabled={!!busy} onClick={() => void shell(c)}>Shell</Tool></> : <Tool disabled={!!busy} onClick={() => void does("start", c.ID)}>Start</Tool>}
          <Tool onClick={() => go("logs", { container: c.Names })}>Logs</Tool><Tool className="text-danger" title={"Remove " + c.Names} disabled={!!busy} onClick={() => confirm("Remove the container " + c.Names + "?") && void does("rm -f", c.ID)}><Trash2 size={13} /></Tool></span>] }))} />
    </>
  );
}

function Images() {
  const { bridge } = useLab();
  const { busy, act } = useAction();
  const { data = [], error, refresh } = useLoad(async () => lines<Image>(await bridge.run("docker images --format json")), "images", 5000);
  const { data: contexts = [] } = useLoad(async () => (await bridge.ask<Item[]>("fs.find", {})).filter((f) => /^dockerfile/i.test(f.name)).map((f) => f.rel!), "dockerfiles", 8000);
  const { jobs, start } = useJobs("build");
  const [tag, setTag] = useState("app:1");
  const [file, setFile] = useState("");
  const from = file || contexts[0] || "";
  return (
    <>
      <Head title="Images"><Tool title="Refresh" onClick={refresh}><RefreshCw size={14} /></Tool></Head>
      <Wrong>{error}</Wrong>
      <div className="mb-3 flex flex-wrap items-center gap-2 text-label">
        <select aria-label="Dockerfile" className="h-8 rounded-tile border border-line px-2" value={from} onChange={(e) => setFile(e.target.value)}>{contexts.map((c) => <option key={c}>{c}</option>)}{!contexts.length && <option value="">No Dockerfile in the project</option>}</select>
        <input aria-label="Image name" className="h-8 rounded-tile border border-line px-2" value={tag} onChange={(e) => setTag(e.target.value.trim())} />
        <Button size="sm" disabled={!!busy || !from || !tag} onClick={() => void act("build", () => start(`docker build --progress plain -t ${q(tag)} -f ${q(from)} ${q(from.includes("/") ? from.slice(0, from.lastIndexOf("/")) : ".")}`, "Build " + tag))}><Box size={13} /> Build image</Button>
        <Button size="sm" variant="secondary" onClick={() => { const n = prompt("Image to download", "nginx:alpine")?.trim(); if (n) void act("pull", () => start("docker pull -- " + q(n), "Pull " + n)); }}>Pull image</Button>
      </div>
      <Grid head={["Repository", "Tag", "Size", "Created", ""]} empty="No images yet." rows={data.map((i, n) => ({ key: i.ID + i.Tag + n, cells: [i.Repository, i.Tag, i.Size, i.CreatedSince, <Tool key="d" className="text-danger" title={"Remove " + i.Repository} onClick={() => confirm("Remove this image?") && void act("rmi", async () => { await bridge.run("docker rmi " + q(i.Tag === "<none>" ? i.ID : i.Repository + ":" + i.Tag)); refresh(); })}><Trash2 size={13} /></Tool>] }))} />
      <JobView job={jobs[0]} />
    </>
  );
}

function Kubernetes({ go }: { go: Go }) {
  const { bridge } = useLab();
  const { busy, act } = useAction();
  const { state, up, items, error, refresh } = usePods();
  const { data: manifests = [] } = useLoad(async () => (await bridge.run("grep -rlE '^kind: *[A-Z]' --include='*.y*ml' --exclude-dir=.git . | xargs -r -d '\\n' grep -lE '^apiVersion: *[a-z]' || true")).split("\n").filter(Boolean), "manifests", 8000);
  const run = (label: string, cmd: string) => act(label, async () => { await bridge.run(cmd, 90); refresh(); });
  const of = (kind: string) => items.filter((i) => i.kind === kind && i.metadata.namespace !== "kube-system");
  return (
    <>
      <Head title="Kubernetes" note="A real single-node k3s cluster in your machine.">
        <Badge tone={up ? "success" : "neutral"}>{state ?? "Checking"}</Badge>
        {up ? <Button size="sm" variant="secondary" disabled={!!busy} onClick={() => void run("stop", "sudo systemctl stop k3s && sudo k3s-killall.sh 2>/dev/null; true")}>Stop cluster</Button>
          : <Button size="sm" disabled={!!busy || state === "activating"} onClick={() => void run("start", "sudo systemctl start --no-block k3s")}>{state === "activating" ? "Starting…" : "Start cluster"}</Button>}
      </Head>
      <Wrong>{error}</Wrong>
      {up && <>
        <div className="mb-4 flex flex-wrap gap-2">{manifests.map((m) => <span key={m} className="inline-flex items-center gap-1 rounded-tile border border-line bg-surface px-2 text-label">{m.replace("./", "")}<Tool disabled={!!busy} onClick={() => void run("apply", "kubectl apply -f " + q(m))}>Apply</Tool><Tool disabled={!!busy} className="text-danger" onClick={() => confirm("Delete the objects in " + m + "?") && void run("delete", "kubectl delete --ignore-not-found --timeout=60s -f " + q(m))}>Delete</Tool></span>)}</div>
        <div className="space-y-4">
          <Grid head={["Node", "State"]} empty="No node yet." rows={items.filter((i) => i.kind === "Node").map((n) => ({ key: n.metadata.name, cells: [n.metadata.name, n.status.conditions?.find((c) => c.type === "Ready")?.status === "True" ? "Ready" : "Not ready"] }))} />
          <Grid head={["Deployment", "Ready", "Scale", ""]} empty="No deployments. Apply a manifest above." rows={of("Deployment").map((d) => { const n = d.metadata.name, ns = "-n " + q(d.metadata.namespace), size = d.spec.replicas ?? 1; return { key: n, cells: [n, `${d.status.readyReplicas ?? 0} of ${size}`,
            <span key="s" className="flex items-center"><Tool aria-label={"Fewer " + n} disabled={!!busy || !size} onClick={() => void run("scale", `kubectl scale ${ns} deployment/${q(n)} --replicas=${size - 1}`)}>−</Tool>{size}<Tool aria-label={"More " + n} disabled={!!busy || size > 9} onClick={() => void run("scale", `kubectl scale ${ns} deployment/${q(n)} --replicas=${size + 1}`)}>+</Tool></span>,
            <Tool key="r" disabled={!!busy} onClick={() => void run("restart", `kubectl rollout restart ${ns} deployment/${q(n)}`)}>Restart</Tool>] }; })} />
          <Grid head={["Pod", "State", "Restarts", ""]} empty="No pods." rows={of("Pod").map((p) => { const c = p.status.containerStatuses ?? []; const wait = c.map((x) => x.state.waiting?.reason).find(Boolean); return { key: p.metadata.name, cells: [p.metadata.name, <Badge key="s" tone={c.length && c.every((x) => x.ready) ? "success" : wait ? "warning" : "neutral"}>{wait ?? p.status.phase}</Badge>, c.reduce((n, x) => n + x.restartCount, 0),
            <span key="a" className="flex"><Tool onClick={() => go("terminal", { shell: { title: p.metadata.name + " logs", argv: ["kubectl", "logs", "-f", "--tail=200", "-n", p.metadata.namespace, p.metadata.name] } })}>Logs</Tool><Tool className="text-danger" disabled={!!busy} onClick={() => void run("pod", `kubectl delete pod --wait=false -n ${q(p.metadata.namespace)} ${q(p.metadata.name)}`)}>Delete</Tool></span>] }; })} />
          <Grid head={["Service", "Type", "Ports"]} empty="No services." rows={of("Service").map((s) => ({ key: s.metadata.name, cells: [s.metadata.name, s.spec.type, s.spec.ports?.map((p) => p.port + (p.nodePort ? ":" + p.nodePort : "")).join(", ")] }))} />
        </div></>}
    </>
  );
}

function Deployments() {
  const { bridge } = useLab();
  const { busy, act } = useAction();
  const { jobs, start } = useJobs("deploy");
  const [picked, setPicked] = useState("");
  const live = useLoad(async () => JSON.parse((await bridge.run("docker compose ls -a --format json")) || "[]") as { Name: string; Status: string; ConfigFiles: string }[], "compose-ls", 6000);
  const { data: files = [] } = useLoad(async () => (await bridge.ask<Item[]>("fs.find", {})).map((f) => f.rel!), "plans", 8000);
  const [tool, setTool] = useState("tofu");
  const folder = (f: string) => (f.includes("/") ? f.slice(0, f.lastIndexOf("/")) : ".");
  const compose = files.filter((f) => /(^|\/)(docker-)?compose\.ya?ml$/.test(f));
  const plans = [...new Set(files.filter((f) => f.endsWith(".tf")).map(folder))];
  const books = files.filter((f) => /(site|playbook)[^/]*\.ya?ml$/.test(f));
  const Go = ({ label, cmd, name, danger }: { label: string; cmd: string; name: string; danger?: boolean }) => <Button size="sm" variant="secondary" disabled={!!busy || jobs[0]?.state === "Running"} onClick={() => (!danger || confirm(label + " " + name + "?")) && void act("deploy", async () => { setPicked((await start(cmd, label + " " + name)).id); })}>{label}</Button>;
  const row = "flex flex-wrap items-center gap-2 rounded-card border border-line bg-surface p-2 text-label";
  return (
    <>
      <Head title="Deployments" note="Compose, Terraform or OpenTofu, and Ansible. Every run keeps its real output and exit code." />
      <div className="space-y-2">
        {compose.map((f) => <div key={f} className={row}><Badge tone="brand">Compose</Badge><span className="mr-auto font-mono">{f}</span><Go label="Deploy" name={f} cmd={`docker compose --progress plain -f ${q(f)} up -d --build`} /><Go label="Remove" danger name={f} cmd={`docker compose --progress plain -f ${q(f)} down`} /></div>)}
        {plans.map((f) => <div key={f} className={row}><Badge tone="violet">Infrastructure</Badge><span className="mr-auto font-mono">{f}</span><select aria-label="Tool" className="h-8 rounded-tile border border-line" value={tool} onChange={(e) => setTool(e.target.value)}><option value="tofu">OpenTofu</option><option value="terraform">Terraform</option></select>
          {([["Plan", "plan -input=false -no-color"], ["Apply", "apply -input=false -auto-approve -no-color"], ["Destroy", "destroy -input=false -auto-approve -no-color"]] as const).map(([label, cmd]) => <Go key={label} label={label} danger={label === "Destroy"} name={f} cmd={`cd ${q(f)} && ${tool} init -input=false -no-color && ${tool} ${cmd}`} />)}</div>)}
        {books.map((f) => <div key={f} className={row}><Badge tone="info">Ansible</Badge><span className="mr-auto font-mono">{f}</span><Go label="Run playbook" name={f} cmd={"ansible-playbook " + q(f)} /></div>)}
        {!compose.length && !plans.length && !books.length && <p className="text-label text-muted">Add a compose.yaml, a .tf file or an Ansible playbook to the project.</p>}
      </div>
      <h3 className="mb-1 mt-4 font-semibold">Deployed now</h3>
      <Grid head={["Compose project", "Services", "File"]} empty="No Compose project is deployed." rows={(live.data ?? []).map((x) => ({ key: x.Name, cells: [x.Name, <Badge key="s" tone={/^running/.test(x.Status) && !x.Status.includes(",") ? "success" : "warning"}>{x.Status}</Badge>, x.ConfigFiles.replace("/workspace/", "")] }))} />
      <JobView job={jobs.find((j) => j.id === picked) ?? jobs[0]} />
      {jobs.length > 0 && <><h3 className="mb-1 mt-4 font-semibold">History</h3>
        <Grid head={["Deployment", "Started", "Result", "Exit code", ""]} empty="" rows={jobs.map((j) => ({ key: j.id, cells: [j.name, new Date(j.start * 1000).toLocaleString("en-GB"), <Badge key="s" tone={jobTone(j.state)}>{j.state}</Badge>, j.code ?? "—", <Tool key="o" onClick={() => setPicked(j.id)}>Open</Tool>] }))} /></>}
    </>
  );
}

function Monitoring() {
  const { bridge, stats, cpu, past } = useLab();
  const { data = [], error } = useLoad(async () => lines<Usage>(await bridge.run("docker stats --no-stream --format json")), "usage", 3000);
  const line = (key: "cpu" | "memory") => past.map((p, i) => `${(i / 59) * 300},${60 - p[key] * 0.6}`).join(" ");
  return (
    <>
      <Head title="Monitoring" note="Read from the machine and from Docker every 3 seconds." />
      <Wrong>{error}</Wrong>
      <div className="mb-4 grid gap-3 md:grid-cols-2">{([["Processor", "cpu", cpu.toFixed(0) + "%"], ["Memory", "memory", stats ? mib(stats.memory) + " of " + mib(stats.memory_limit ?? 0) : "—"]] as const).map(([name, key, text]) => <div key={key} className="rounded-card border border-line bg-surface p-3 text-label"><p className="flex"><span className="mr-auto text-muted">{name}</span>{text}</p><svg viewBox="0 0 300 60" className="h-20 w-full" role="img" aria-label={name + " over the last minutes"} preserveAspectRatio="none"><polyline points={line(key)} fill="none" stroke="var(--color-brand)" strokeWidth="1.5" vectorEffect="non-scaling-stroke" /></svg></div>)}</div>
      <Grid head={["Container", "CPU", "Memory", "Memory %", "Network in / out", "Disk in / out"]} empty="No running containers." rows={data.map((u) => ({ key: u.Name, cells: [u.Name, u.CPUPerc, u.MemUsage, u.MemPerc, u.NetIO, u.BlockIO] }))} />
    </>
  );
}

function Logs({ job: first, container: box }: { job?: string; container?: string }) {
  const { bridge } = useLab();
  const { jobs } = useJobs();
  const { data: boxes = [] } = useContainers();
  const [source, setSource] = useState(box ? "c:" + box : first ? "j:" + first : "s:");
  const kind = source[0], key = source.slice(2);
  const live = useJob(kind === "j" ? key : undefined);
  const { data, error } = useLoad(async () => {
    if (kind === "j") return "";
    const done = await bridge.ask<{ out: string; err: string }>("exec", { cmd: kind === "c" ? `docker logs --timestamps --tail 500 ${q(key)} 2>&1` : "journalctl -n 300 --no-pager -o short-iso" });
    return done.out + done.err;
  }, "log" + source, 3000);
  return (
    <div className="flex h-full flex-col">
      <Head title="Logs"><select aria-label="Log source" className="h-8 rounded-tile border border-line px-2 text-label" value={source} onChange={(e) => setSource(e.target.value)}><option value="s:">System journal</option><optgroup label="Containers">{boxes.map((b) => <option key={b.ID} value={"c:" + b.Names}>{b.Names}</option>)}</optgroup><optgroup label="Builds and deployments">{jobs.map((j) => <option key={j.id} value={"j:" + j.id}>{j.name} · {clock(j.start)}</option>)}</optgroup></select></Head>
      <Wrong>{error}</Wrong>
      <Log className="min-h-0 flex-1 rounded-card" text={kind === "j" ? plain(live.text) : plain(data ?? "")} />
    </div>
  );
}

export default function DevOpsLab() {
  const [section, setSection] = useState<Section>("overview");
  const [extra, setExtra] = useState<Parameters<Go>[1]>({});
  const go: Go = (to, more = {}) => { setSection(to); setExtra(more); };
  const View = { overview: Overview, containers: Containers, kubernetes: Kubernetes }[section as "overview"];
  return (
    <div className="flex min-h-0 flex-1 bg-surface-2 text-body text-ink" data-testid="devops-lab">
      <Nav items={sections} value={section} onChange={(s) => go(s)} />
      <main className="min-w-0 flex-1 overflow-auto p-4">
        {View && <View go={go} />}
        {section === "repositories" && <Repositories />}{section === "images" && <Images />}{section === "pipelines" && <Pipelines />}{section === "deployments" && <Deployments />}
        {section === "monitoring" && <Monitoring />}{section === "logs" && <Logs key={extra?.job ?? extra?.container} job={extra?.job} container={extra?.container} />}
        {section === "terminal" && <div className="h-full overflow-hidden rounded-card"><Terminals request={extra?.shell} /></div>}
      </main>
    </div>
  );
}
