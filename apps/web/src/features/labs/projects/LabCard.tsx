import { Badge, Button } from "@/components/ui";
import { BrainCircuit, ChartColumn, Cloud, CodeXml, Container, Database, FileCode2, Globe, Network, SquareTerminal, type LucideIcon } from "lucide-react";
import { machineImages, type Lab, type ProjectInfo } from "./model";
import { suggest, type Context } from "./services";
import { profile, queueReason } from "./workspaces";
import { mib } from "./domain/kit";

const icons: Record<string, LucideIcon> = {
  sql: Database, linux: SquareTerminal, net: Network, ops: Container, cloud: Cloud, web: Globe, full: CodeXml, data: ChartColumn, analytics: ChartColumn,
  ai: BrainCircuit, ml: BrainCircuit, deep: BrainCircuit, gen: BrainCircuit,
};
export function Mark({ lab }: { lab: Lab }) {
  const Icon = icons[lab.id] ?? FileCode2;
  const tone = lab.gpu ? "bg-violet-soft text-violet" : lab.id === "sql" ? "bg-success-soft text-action" : "bg-brand-soft text-brand";
  return <span className={"inline-flex size-10 shrink-0 items-center justify-center rounded-tile " + tone}><Icon size={22} /></span>;
}
/** What is really installed in the environment of each lab. */
const tools: Record<string, string> = {
  linux: "Bash, systemd, apt, SSH, nano, vim", net: "Topology canvas, ip, ping, traceroute, tcpdump, nftables", ops: "Docker, Kubernetes, Terraform, Ansible, act, Trivy",
  cloud: "AWS CLI, Terraform, OpenTofu, S3, Azure and Google storage emulators", sql: "SQL editor, PostgreSQL, MariaDB (MySQL-compatible), SQLite", web: "Editor, live preview, console, Node.js, Vite", full: "Editor, live preview, Node.js, Python APIs",
  data: "JupyterLab, pandas, Matplotlib, scikit-learn", analytics: "JupyterLab, pandas, charts", ai: "Notebooks, training runs, PyTorch", ml: "Notebooks, training runs, scikit-learn, PyTorch", deep: "Notebooks, training runs, PyTorch", gen: "Notebooks, Transformers, local models, embeddings, RAG",
  py: "VS Code, Python, debugger, terminal", java: "VS Code, JDK, terminal", cpp: "VS Code, GCC, GDB, terminal", dsa: "Code editor with test cases",
};
type Props = { lab: Lab; ctx: Context; list: ProjectInfo[]; busy: string; launch: (l: Lab) => void; resume: (p: ProjectInfo) => void; create: () => void };

export default function LabCard({ lab, ctx, list, busy, launch, resume, create }: Props) {
  const host = ctx.host;
  const own = list.filter((p) => p.lab.id === lab.id && !p.archived && !p.sample && p.opened).sort((a, b) => b.opened - a.opened);
  const active = host?.active && own.find((p) => p.id === host.active!.project) ? host.active : null;
  const last = active ? own.find((p) => p.id === active.project)! : own[0];
  const usual = suggest(ctx, lab);
  const image = profile(usual.tech, lab.id, usual.mode);
  const waits = !active && host ? queueReason(host, image, usual.runtime) : "";
  const size = host?.sizes?.[image];
  const [cpu, ram] = size ? [size.cpu, size.ram] : (host?.machines["CPU Standard"] ?? []);
  const missing = !ctx.demo && !!host && (!host.profiles.includes(image) || (!!machineImages[lab.id] && !host.vm));
  const other = !ctx.demo && !!host?.active && !active;
  const live = active && host?.sessions?.find((s) => s.session === active.session);
  const used = live || active;
  return (
    <article data-testid={"lab-" + lab.id} className="flex min-w-0 flex-col gap-2 rounded-card border border-line bg-surface p-4 shadow-card">
      <div className="flex items-start gap-3"><Mark lab={lab} /><h3 className="mr-auto font-semibold">{lab.name}</h3>
        <Badge tone={active ? "success" : missing ? "warning" : "neutral"}>{active ? "Running" : missing ? "Not installed" : last ? "Stopped" : "Not started"}</Badge></div>
      <p className="text-ink-soft">{lab.detail}</p>
      <dl className="grid flex-1 grid-cols-[auto_1fr] content-start gap-x-3 gap-y-1 text-label">
        <dt className="text-muted">Tools</dt><dd>{tools[lab.id] ?? lab.tech.join(", ")}</dd>
        <dt className="text-muted">Needs</dt><dd>{ctx.demo ? "Browser only" : cpu ? `${cpu} vCPU, ${ram} GB memory` : "Unknown while the lab server is offline"}{lab.gpu && !ctx.demo && (host?.gpu ? ", GPU optional" : ". No GPU on this server")}{machineImages[lab.id] && !ctx.demo ? ", own Ubuntu machine" : ""}</dd>
        {last && <><dt className="text-muted">Workspace</dt><dd className="truncate" title={last.name}>{last.name}</dd></>}
        {used && <><dt className="text-muted">Using now</dt><dd>{used.memory ? mib(used.memory) + " of " + used.ram + " GB" : `up to ${used.cpu} vCPU, ${used.ram} GB`}{used.disk !== undefined && ", " + used.disk + " MB stored"}</dd></>}
      </dl>
      {other && <p className="text-caption text-muted">Another workspace is running. Stop it to open this lab.</p>}
      {waits && !other && !missing && <p className="text-caption text-muted">{waits} You can open the lab. It waits in a queue and starts by itself.</p>}
      <div className="flex flex-wrap gap-2">
        {last
          ? <Button size="sm" disabled={missing || other} onClick={() => resume(last)}>Resume Workspace</Button>
          : <Button size="sm" disabled={missing || other || !!busy || (!ctx.demo && !host)} onClick={() => (ctx.demo ? create() : launch(lab))}>{busy === lab.id ? "Opening…" : "Launch Lab"}</Button>}
        <Button size="sm" variant="secondary" onClick={create}>New project</Button>
      </div>
    </article>
  );
}
