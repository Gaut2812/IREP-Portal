import { API_BASE, ApiError, authHeaders, fetchApi } from "@/lib/api";
import { decodeFiles, download, encodeFiles, projects, type Packed } from "./storage";
import { kindOf, toolOf } from "./domain/kind";
import { machineImages, VM, type Project, type ProjectInfo, type Environment, type Lab } from "./model";

export type Session = {
  session: string;
  student: string;
  batch: string | null;
  program: string;
  project: string;
  profile: string;
  tool: string;
  machine: string;
  cpu: number;
  ram: number;
  start: number;
  touch?: number;
  expires: number;
  end?: number;
  reason?: string;
  disk?: number;
  disk_limit?: number;
  state?: string;
  vm?: boolean;
  /** CPUs in use, and memory in bytes. */
  load?: number;
  memory?: number;
  gpu_load?: number;
  gpu_memory?: number;
};
export type Limits = Record<"seats" | "quota" | "gpu_quota" | "idle" | "lifetime" | "disk", number>;
export type Report = {
  vm?: boolean;
  sizes?: Record<string, { cpu: number; ram: number; disk: number }>;
  limits?: Limits;
  bounds?: Record<keyof Limits, [number, number]>;
  metrics?: { volumes?: number; volume_bytes?: number; image_bytes?: number; cleaned?: number; checked?: number };
  failures?: number;
  host?: { cpus: number; memory: number; disk?: number; cpu?: number };
  /** Per environment: empty when it would start now, else why it has to wait. */
  waits?: Record<string, string>;
  queued?: number;
  /** Seats that a new workspace could really use now, by memory, processors and disk. */
  free?: number;
  memory_free?: number;
  queue?: { student: string; gpu: boolean; profile: string; since: number }[];
  people?: Record<string, { name: string; register: string | null }>;
  starts?: [number, string][];
  gpu: boolean;
  /** GPU name as seen from inside a container. */
  gpuName?: string | null;
  gpuBusy?: boolean;
  gpuRemaining?: number;
  seats?: number;
  used?: number;
  sessions?: Session[];
  active: Session | null;
  profiles: string[];
  machines: Record<string, [number, number]>;
  quota: number;
  idle: number;
  lifetime: number;
  remaining: number;
  busy: boolean;
  history: Session[];
};
export type Grant = { origin: string; ticket: string };
export type Start = Grant & { session: Session; state?: "Running" };
/** No room yet. The place is kept while the page asks again. */
export type Queued = { state: "Queued"; position: number; reason: string };
export type Usage = {
  memory?: number;
  left: number;
  remaining: number;
  /** Project storage in MB. */
  disk?: number;
  diskLimit?: number;
  /** When memory and ports were measured, in seconds. */
  measured?: number;
  /** Preview ports with a running server behind them. */
  ports?: number[];
};
export const isGpu = (machine: string) => machine.startsWith("GPU");
const base = "/virtual-labs/workspaces";
/** Where the workspaces answer: every lab screen and preview has a host name of its own below this one, never the portal's. */
const labs = new URL(process.env.NEXT_PUBLIC_LAB_ORIGIN || "http://localhost:19842");
/** a: editor, p: preview, b: lab screens. Anything else is not from our lab server. */
export const isLabOrigin = (origin: string, kinds: string) =>
  origin.startsWith(labs.protocol + "//") && origin.endsWith("." + labs.host) &&
  new RegExp("^[" + kinds + "][a-f0-9]{32}$").test(origin.slice(labs.protocol.length + 2, -labs.host.length - 1));
/** The browser simulation exists only where the build says so, for example on a stand at a fair. Never for real students. */
export const demoAllowed = process.env.NEXT_PUBLIC_LAB_SIMULATION === "true";
export const demoMode = () => demoAllowed && typeof window !== "undefined" && sessionStorage.getItem("irep-lab-demo") === "yes";
export const report = (admin = false) =>
  fetchApi<Report>(base + (admin ? "/admin" : ""), { cache: "no-store", signal: AbortSignal.timeout(15000) });

export type Discovery = { host: Report | null; discoveryError: string };

export async function discover(): Promise<Discovery> {
  try {
    const host = await report();
    if (
      !Array.isArray(host?.profiles) || !host.profiles.every((p) => typeof p === "string") ||
      typeof host.machines !== "object" || !host.machines || Array.isArray(host.machines) ||
      !Object.values(host.machines).every((pair) =>
        Array.isArray(pair) && pair.length === 2 && pair.every((n) => Number.isFinite(n) && n > 0)) ||
      !Number.isFinite(host.remaining) || typeof host.busy !== "boolean" || typeof host.gpu !== "boolean"
    ) throw new Error("Invalid capabilities");
    return { host, discoveryError: "" };
  } catch (e) {
    let discoveryError = "Workspace API request failed. Check the portal connection.";
    if (e instanceof ApiError) {
      if (e.status === 401) discoveryError = "Student session expired. Sign in again.";
      else if (e.status === 403) discoveryError = "This account cannot access student workspaces.";
      else if (e.code) discoveryError = e.detail + " (" + e.code + ")";
      else discoveryError = "Workspace API request failed (HTTP " + e.status + ").";
    }
    return { host: null, discoveryError };
  }
}

export function runtimeBlock(host: Report, image: string, machine: string, practice = false) {
  const vm = Object.values(machineImages).includes(image);
  if (vm && !host.vm) return "This lab needs virtual machines, which are not available on the lab server.";
  if (!host.profiles.includes(image)) return "Missing " + image + " image. Choose another technology or build the profile.";
  const gpu = !practice && isGpu(machine);
  if (gpu && image !== "torch") return "The GPU runtime needs PyTorch. Choose PyTorch or a CPU runtime.";
  if ((gpu ? (host.gpuRemaining ?? 0) : host.remaining) < (practice ? 10 : 1))
    return "Daily " + (gpu ? "GPU" : "CPU") + " quota exhausted.";
  if (practice) return "";
  if (host.active) return "Your seat is occupied by a running workspace. Stop it first.";
  if (!Object.hasOwn(host.machines, machine)) return "Select an available CPU runtime.";
  return "";
}
/** Why a workspace would not start at once. It can still be opened: it waits in the queue. */
export function queueReason(host: Report, image: string, machine: string) {
  if (host.active) return "";
  if (isGpu(machine) && host.gpuBusy) return "The GPU is in use by another student.";
  return host.waits?.[image] ?? ((host.used ?? 0) >= (host.seats ?? Infinity) ? "All workspace seats are occupied." : "");
}
export const adminStop = (id: string) => fetchApi<Report>(base + "/admin/" + id + "/stop", { method: "POST" });
export const setLimits = (limits: Partial<Limits>) =>
  fetchApi<Report>(base + "/admin/limits", { method: "PUT", body: JSON.stringify(limits) });
export const operate = <T>(action: string, project: string, data: object = {}) =>
  fetchApi<T>(base + "/" + action, { method: "POST", body: JSON.stringify({ project, ...data }) });
/** The name is kept with the project on the server, so that every browser shows it. */
export const rename = (project: string, name: string) => operate<{ name: string }>("rename", project, { name });
export function profile(tech: string, lab: string, mode: Environment) {
  if (machineImages[lab]) return machineImages[lab];
  if (mode === "Database Workspace") return "database";
  if (mode === "SQL Workspace") return "python";
  if (tech === "TensorFlow") return "tensorflow";
  if (tech === "PyTorch") return "torch";
  if (mode === "Notebook") return "notebook";
  if (tech === "Java") return "java";
  if (["C", "C++"].includes(tech)) return "cpp";
  if (["web", "full"].includes(lab) || ["JavaScript", "TypeScript", "React", "Node.js"].includes(tech))
    return "web";
  if (["ai", "ml", "analytics", "data", "gen", "deep"].includes(lab)) return "notebook";
  return "python";
}
export const label = (mode: Environment) =>
  mode === "Notebook"
    ? "Notebook Workspace · JupyterLab"
    : mode === "SQL Workspace"
      ? "SQL practice · SQLite only"
      : mode === "Database Workspace"
        ? "Database Workspace · PostgreSQL, MariaDB, SQLite"
        : mode === "Full Stack IDE"
          ? "Web Workspace · editor with live preview"
          : mode === "Terminal Workspace"
            ? "Lab console"
      : mode === "Coding Workspace"
        ? "Coding Workspace · Monaco"
        : "Code Workspace · OpenVSCode";
export const lightweight = (mode: Environment) => mode === "SQL Workspace" || mode === "Coding Workspace";
export const machineOf = (p: Pick<Project, "lab" | "runtime">) =>
  machineImages[p.lab.id] ? VM : p.runtime && p.runtime !== VM ? p.runtime : "CPU Standard";
export async function launch(p: Project, restart = false, document = "") {
  return operate<Start | Queued>(restart ? "restart" : "start", p.id, {
    wait: true,
    profile: profile(p.tech, p.lab.id, p.mode),
    machine: machineOf(p),
    tool: toolOf(kindOf(p)),
    document,
    meta: {
      name: p.name,
      description: p.description,
      lab: p.lab.id,
      mode: p.mode,
      tech: p.tech,
      runtime: machineOf(p),
      category: p.category,
      assignment: p.assignment,
    },
    resume: !!p.volume,
    files: p.volume ? [] : await encodeFiles(p.files),
  });
}
export async function snapshot(p: Project) {
  const result = await operate<{ files: Packed | null }>("snapshot", p.id);
  if (!result.files) throw Error("Project volume missing. Restore a backup before continuing.");
  return { ...p, updated: Date.now(), files: decodeFiles(result.files) };
}

/** Save the real workspace files as a ZIP, without the snapshot size limit. */
export async function exportZip(p: Pick<Project, "id" | "name">) {
  const res = await fetch(API_BASE + base + "/export", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeaders() },
    body: JSON.stringify({ project: p.id }),
  });
  if (!res.ok) throw new Error((await res.json().catch(() => null))?.detail ?? "Project download failed.");
  download(p.name + ".zip", await res.blob());
}

type Remote = {
  id: string;
  name: string;
  description: string;
  lab: string;
  mode: Environment;
  tech: string;
  runtime: string;
  category: string;
  assignment?: string;
  opened: number;
};
/** Add projects that exist on the server but not in this browser, e.g. after signing in on another computer. */
export async function restore(owner: string, ctx: { labs: Lab[]; program: string; batch: string }) {
  const store = projects(owner);
  const [{ projects: rows }, local] = await Promise.all([
    fetchApi<{ projects: Remote[] }>(base + "/projects"),
    store.list(),
  ]);
  const known = new Map(local.map((p: ProjectInfo) => [p.id, p]));
  for (const { lab: key, ...row } of rows) {
    const lab = ctx.labs.find((l) => l.id === key);
    const mine = known.get(row.id);
    if (mine && mine.name !== row.name) {  // Renamed in another browser.
      const p = await store.open(row.id);
      if (p) await store.save({ ...p, name: row.name }, undefined, mine.bytes);
    }
    if (!lab || mine) continue;
    await store.save({
      ...row,
      lab,
      program: ctx.program,
      batch: ctx.batch,
      volume: true,
      updated: row.opened,
      bytes: 0,
      status: "In progress",
      files: [],
    });
  }
}
