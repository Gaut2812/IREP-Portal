import { access } from "./access";
import { kindOf } from "./domain/kind";
import { discover, demoMode, profile, type Discovery } from "./workspaces";
import { API_BASE, fetchApi } from "@/lib/api";
import {
  available,
  defaults,
  id,
  machineImages,
  pageHead,
  samples,
  starter,
  VM,
  type Allocation,
  type Assignment,
  type Check,
  type CheckResult,
  type Config,
  type Entry,
  type Lab,
  type Project,
  type Snapshot,
  type TaskLimits,
} from "./model";
import { configure, decodeFiles, encodeFiles, projects, setting, type Packed } from "./storage";
import { periodKey, type Usage } from "./runtime";

export type Member = { id: string; name: string; register: string | null };
export type Edit = Pick<Assignment, "title" | "due" | "difficulty" | "instructions" | "criteria"> & {
  checks: Check[]; students: string[] | null; limits: TaskLimits | null;
};
export type Revision = { revision: number; until: number; due: string; brief: Partial<Assignment>; checks: Check[]; students: string[] | null; limits: TaskLimits | null };
export type Batch = { id: string; name: string; program: string | null; track: string | null; students: number };
export type Progress = { assignment: string; student: string; name: string; versions: Omit<Snapshot, "files">[] };
export type Board = { batch: string | null; assignments: Assignment[]; progress: Progress[] };
const path = "/virtual-labs/projects";
const post = (body: unknown) => ({ method: "POST", body: JSON.stringify(body) });
export const exchangeEnabled =
  process.env.NEXT_PUBLIC_LAB_DEMO_EXCHANGE === "true" ||
  /^https?:\/\/(localhost|127\.0\.0\.1)(:|\/)/.test(API_BASE);
export const assignments = {
  board: () =>
    exchangeEnabled
      ? fetchApi<Board>(path)
      : Promise.resolve<Board>({ batch: null, assignments: [], progress: [] }),
  publish: async (brief: Omit<Assignment, "trainer" | "id">, files: Entry[]) =>
    fetchApi(path, post({ ...brief, files: await encodeFiles(files) })),
  /** Without new files the starter files stay as they are. */
  change: async (key: string, edit: Edit, files: Entry[]) =>
    fetchApi(path + "/" + key, { ...post({ ...edit, files: files.length ? await encodeFiles(files) : null }), method: "PUT" }),
  state: (key: string, status: "open" | "closed" | "archived", due?: string) => fetchApi(path + "/" + key + "/state", post({ status, due: due || null })),
  remove: (key: string) => fetchApi(path + "/" + key, { method: "DELETE" }),
  history: async (key: string) => (await fetchApi<{ revisions: Revision[] }>(path + "/" + key + "/history")).revisions,
  members: async (batch: string) => (await fetchApi<{ students: Member[] }>(path + "/students/" + encodeURIComponent(batch))).students,
  start: async (key: string) =>
    decodeFiles((await fetchApi<{ files: Packed }>(path + "/" + key + "/start", post({}))).files),
  check: (key: string, project: string, session: string) =>
    fetchApi<{ results: CheckResult[] }>(path + "/" + key + "/check", post({ project, session })),
  async submit(s: Snapshot, session?: string) {
    const { project, name, description, outcomes } = s;
    return fetchApi<{ id: string; results: CheckResult[] | null }>(
      path + "/" + s.assignment + "/submit",
      post({ project, name, description, outcomes, session, files: await encodeFiles(s.files) }),
    );
  },
  async snapshot(key: string) {
    const data = await fetchApi<Omit<Snapshot, "files"> & { files: Packed }>(path + "/" + key);
    return { ...data, files: decodeFiles(data.files) };
  },
  review: (key: string, status: string, feedback: string, marks: number | null) =>
    fetchApi(path + "/" + key + "/review", post({ status, feedback, marks })),
};
export const configuration = { get: async (): Promise<Config> => structuredClone(defaults) };
export const quota = async (owner: string, config: Config, program: string) => {
  const period = periodKey(config.policy.period, Date.now(), program);
  const saved = await setting<Usage>(owner, "usage:" + period);
  return saved ?? { period, gpu: 0, cpu: 0 };
};
export function ownerKey(user: { id: string; college_id: string }) {
  return JSON.stringify([user.college_id, user.id]);
}
export async function studentContext(owner: string) {
  const demo = demoMode();
  const [{ student }, config, team, board, discovery, environments] = await Promise.all([
    fetchApi<{ student: Allocation }>("/student/dashboard?lang=en"),
    configuration.get(),
    fetchApi<{ team_id: string | null }>("/student/projects/my-team").catch(() => ({ team_id: null })),
    assignments.board().catch(() => null),
    demo ? { host: null, discoveryError: "" } : discover(),
    demo ? null : access.environments().catch(() => null),
  ]);
  const program = student.program || student.track || "Independent practice";
  const batch = student.batch || "Independent";
  const allowed = environments && new Set(environments.environments.flatMap((e) => e.labs));
  const labs = available(config, program).filter((l) =>
    // The browser simulation has no real machine to offer.
    demo ? !["linux", "net", "cloud"].includes(l.id) : !allowed || allowed.has(l.id),
  );
  // Real database servers exist only in a workspace.
  if (demo) for (const l of labs) l.modes = l.modes.filter((m) => m !== "Database Workspace");
  const usage = await quota(owner, config, program);
  const tasks = (board?.assignments ?? []).filter((a) => config.labs.some((l) => l.id === a.lab));
  if (labs.length && demo)
    tasks.push({
      id: "sample-" + labs[0].id,
      title: "Explore a sample dataset",
      trainer: "Demo · Mira Sen",
      due: new Date(Date.now() + 604800000).toISOString().slice(0, 10),
      difficulty: "Beginner",
      instructions: "Explore the starter files and explain two observations.",
      criteria: "Correctness 60%, clarity 40%",
      lab: labs[0].id,
      tech: labs[0].tech[0],
      batch,
      program,
      runtime: "CPU Standard",
      sample: true,
    });
  return { owner, program, batch, labs, config, usage, demo, ...discovery, team: team.team_id, board, tasks, student };
}
export type Context = Awaited<ReturnType<typeof studentContext>>;
/** Sample projects from earlier versions. One that a student worked in becomes an ordinary project, the others are not listed. */
export async function retireSamples(owner: string) {
  const store = projects(owner);
  for (const info of (await store.list()).filter((p) => p.sample)) {
    const p = await store.open(info.id);
    if (!p) continue;
    // The page head was added later, so it does not tell whether a student changed the file.
    const old = (text: string) => text.replace(pageHead, "").replace(/^<title>.*<\/title>\n/, "");
    const text = (files: Entry[]) => JSON.stringify(files.filter((f) => !f.path.endsWith(".ipynb")).map((f) => [f.path, old(f.text), f.data?.size]));
    const cells = (files: Entry[]) => files.filter((f) => f.path.endsWith(".ipynb")).map((f) => JSON.stringify(JSON.parse(f.text || "{}").cells?.map((c: { source: unknown }) => [c.source].flat().join("")))).join();
    const first = starter(p, false, samples.find(([, key]) => "demo-" + key === p.id)?.[0]);
    if (p.volume || text(p.files) !== text(first) || cells(p.files) !== cells(first)) await store.save({ ...p, id: p.volume ? p.id : id(), sample: false, status: "In progress" }).then(() => (p.volume ? undefined : store.remove(p.id)));
  }
}
export async function examples(ctx: Context) {
  const store = projects(ctx.owner);
  if (await setting(ctx.owner, "examples")) return;
  for (const [i, [name, key]] of samples.slice(0, 10).entries()) {
    const lab = ctx.labs.find((l) => l.id === key);
    if (!lab || !lab.modes.length) continue;
    const when = Date.now() - i * 43200000;
    const p: Project = {
      id: "demo-" + key,
      name,
      description: lab.detail,
      program: ctx.program,
      batch: ctx.batch,
      lab,
      tech: lab.tech[0],
      category: "Practice",
      mode: lab.modes[0],
      runtime: lab.gpu ? "GPU Standard" : "CPU Standard",
      files: [],
      bytes: 0,
      opened: when,
      updated: when,
      status: i === 1 ? "Changes requested" : i === 2 ? "Approved" : i % 2 ? "Draft" : "In progress",
      sample: true,
    };
    p.files = starter(p);
    if (await store.open(p.id)) continue;
    await store.save(
      p,
      i === 1 || i === 2
        ? {
            id: id(),
            name,
            project: p.id,
            description: p.description,
            outcomes: "Compared sample metrics.",
            files: p.files,
            status: p.status,
            marks: i === 1 ? 74 : 92,
            feedback:
              i === 1
                ? "Demo feedback · Explain why you chose these features."
                : "Demo feedback · Clear analysis and strong interpretation.",
            when,
          }
        : undefined,
    );
  }
  await configure(ctx.owner, "examples", true);
}
/** The settings that the card of a lab promises. Launch Lab uses them, and the project dialog starts with them. */
export function suggest(ctx: Pick<Context, "demo"> & Partial<Discovery>, lab: Lab) {
  const torch = !ctx.demo && lab.gpu && lab.tech.includes("PyTorch") && !!ctx.host?.profiles.includes("torch");
  return { mode: lab.modes[0], tech: torch ? "PyTorch" : lab.tech[0], runtime: machineImages[lab.id] ? VM : "CPU Standard" };
}
/** The first files of a new project. Machine and database labs keep theirs on the server. */
export async function starterFiles(p: Project) {
  if (machineImages[p.lab.id] || p.mode === "Database Workspace") return access.starter(p.lab.id);
  const files = starter(p);
  // A training script next to the notebook, for the libraries that this environment really has.
  if (kindOf(p) === "ai") {
    const image = profile(p.tech, p.lab.id, p.mode);
    const kind = image === "torch" ? (p.lab.id === "gen" ? "gen" : "ai") : image === "tensorflow" ? "tf" : image === "notebook" ? "ml" : "";
    if (kind) files.push(...(await access.starter(kind)));
  }
  return files;
}
/** A new project with the usual settings of a lab, or with those of an assignment. It opens without questions. */
export async function quickProject(ctx: Context, lab: Lab, task?: Assignment): Promise<Project> {
  const usual = suggest(ctx, lab);
  const mode = task?.mode ?? usual.mode;
  const p: Project = {
    id: id(), name: task?.title ?? lab.name, description: task?.instructions ?? lab.detail, category: task ? "Assignment" : "Practice", assignment: task?.id, program: ctx.program, batch: ctx.batch, lab, mode,
    tech: task?.tech ?? usual.tech, runtime: machineImages[lab.id] ? VM : task?.runtime || usual.runtime,
    opened: Date.now(), updated: Date.now(), status: "Draft", bytes: 0, files: [],
  };
  const given = task && !task.sample ? await assignments.start(task.id) : [];
  return { ...p, files: given.length ? given : await starterFiles(p) };
}
export function mergeHistory(history: Snapshot[], ctx: Context) {
  const versions = ctx.board?.progress.flatMap((p) => p.versions) ?? [];
  return history.map((s) => ({ ...s, ...versions.find((v) => v.id === s.id) })).sort((a, b) => b.when - a.when);
}
export const usedBytes = (list: Pick<Project, "bytes">[]) => list.reduce((v, p) => v + p.bytes, 0);
