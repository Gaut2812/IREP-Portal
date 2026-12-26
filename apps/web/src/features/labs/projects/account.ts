import { ApiError, fetchApi } from "@/lib/api";
import { id, type Lab, type Project, type ProjectInfo } from "./model";
import { decodeFiles, encodeFiles, projects, type Packed } from "./storage";
import { demoMode, lightweight } from "./workspaces";

/**
 * Coding and SQL practice projects belong to the student's account. The browser keeps a copy, so that work goes on
 * without a connection: `version` is the last version both sides agreed on, `unsent` marks changes the server has not.
 */
export type Outcome = "account" | "browser" | "changed";
const base = "/virtual-labs/code";
const statusOf = (e: unknown) => (e instanceof ApiError ? e.status : 0);
export const synced = (p: Pick<ProjectInfo, "mode" | "sample">) => lightweight(p.mode) && !p.sample && !demoMode();

type Row = Pick<ProjectInfo, "id" | "name" | "description" | "mode" | "tech" | "category" | "status" | "archived" | "updated" | "bytes"> & {
  lab: string; assignment: string | null; version: number; files?: Packed;
};
const running = new Map<string, Promise<unknown>>();
/** Saves of one project one after the other. Each starts from the version the last one produced. */
function queue<T>(key: string, work: () => Promise<T>) {
  const next = (running.get(key) ?? Promise.resolve()).then(work, work);
  running.set(key, next.catch(() => {}));
  return next;
}

export function saveProject(owner: string, p: Project, options: { replace?: number; leaving?: boolean } = {}): Promise<Outcome> {
  const store = projects(owner);
  if (!synced(p)) return store.save(p).then(() => "browser");
  return queue(p.id, async () => {
    const before = await store.open(p.id);
    const version = options.replace ?? before?.version ?? 0;
    const row = { ...p, version, unsent: true };
    await store.save(row);
    const { name, description, mode, tech, category, assignment = null, status, archived = false } = p;
    const body = JSON.stringify({ base: version, meta: { name, description: description.slice(0, 4000), lab: p.lab.id, mode, tech, category, assignment, status, archived }, files: await encodeFiles(p.files) });
    try {
      const reply = await fetchApi<{ version: number }>(base + "/" + encodeURIComponent(p.id), { method: "PUT", body, keepalive: options.leaving && body.length < 60000 });
      await store.save({ ...p, version: reply.version, unsent: false });
      return "account";
    } catch (e) {
      if (statusOf(e) === 409 && e instanceof ApiError && e.code === "changed") return "changed";
      if (statusOf(e) === 404 && version) return saveNew(store, p);  // Deleted in another browser while open here.
      if (statusOf(e) >= 400 && statusOf(e) < 500) throw e;
      return "browser";
    }
  });
}
/** The other side deleted the project, but this side still has work in it: it stays in this browser until saved again. */
async function saveNew(store: ReturnType<typeof projects>, p: Project): Promise<Outcome> {
  await store.save({ ...p, version: 0, unsent: true });
  return "browser";
}
const remote = (key: string) => fetchApi<Row & { files: Packed }>(base + "/" + encodeURIComponent(key));
const merge = (p: Project, row: Row & { files: Packed }): Project => ({
  ...p, name: row.name, description: row.description, tech: row.tech, category: row.category, status: row.status, archived: row.archived,
  assignment: row.assignment ?? undefined, updated: row.updated, version: row.version, unsent: false, files: decodeFiles(row.files),
});
/** Keep this browser's text under a new name, next to the version of the account. */
export async function keepCopy(owner: string, p: Project) {
  const copy: Project = { ...p, id: id(), name: p.name.slice(0, 80) + " (this browser)", assignment: undefined, version: 0, updated: Date.now() };
  await saveProject(owner, copy);
  return copy;
}
/** The account's version, whatever this browser has. */
export async function takeNewest(owner: string, p: Project) {
  const next = merge(p, await remote(p.id));
  await projects(owner).save(next);
  return next;
}
/** Open a project with the newest text. Unsent work is sent first. Two different versions are both kept. */
export async function openProject(owner: string, key: string): Promise<{ p?: Project; note?: string }> {
  const store = projects(owner);
  const p = await store.open(key);
  if (!p || !synced(p)) return { p };
  try {
    if (p.unsent && (await saveProject(owner, p)) === "account") return { p: await store.open(key) };
    const row = await remote(key);
    if (!p.unsent && row.version === p.version) return { p };
    let note = "";
    if (p.unsent) note = "This project was changed in another browser. Your text from this browser is in the project “" + (await keepCopy(owner, p)).name + "”.";
    const next = merge(p, row);
    await store.save(next);
    return { p: next, note };
  } catch (e) {
    if (statusOf(e) === 404 && !p.unsent && p.version) {
      await store.remove(key);
      return {};
    }
    return { p, note: p.files.length ? "" : "This project could not be loaded from your account. Check your connection, then open it again." };
  }
}
/** Bring the list in line with the account: import projects that exist only in this browser, add those from other browsers. */
export async function syncProjects(owner: string, ctx: { labs: Lab[]; program: string; batch: string }) {
  const store = projects(owner);
  const { projects: rows } = await fetchApi<{ projects: Row[] }>(base);
  const local = new Map((await store.list()).map((p) => [p.id, p]));
  const there = new Set(rows.map((r) => r.id));
  for (const { lab: key, ...row } of rows) {
    const known = local.get(row.id);
    if (known?.unsent || known?.version === row.version) continue;
    const lab = ctx.labs.find((l) => l.id === key);
    if (!lab) continue;
    // Only the list entry changes. The files come when the project is opened.
    const files = known ? ((await store.open(row.id))?.files ?? []) : [];
    await store.save({ ...known, ...row, assignment: row.assignment ?? undefined, lab, program: ctx.program, batch: ctx.batch, runtime: "CPU Standard",
      opened: known?.opened ?? row.updated, version: known?.version ?? 0, files }, undefined, row.bytes);
  }
  for (const info of local.values()) {
    if (!synced(info) || there.has(info.id)) continue;
    if (info.version && !info.unsent) {
      await store.remove(info.id); // Deleted in another browser.
      continue;
    }
    const p = await store.open(info.id);
    if (p) await saveProject(owner, { ...p }, { replace: 0 }).catch(() => {}); // Too large for the account: it stays here.
  }
}
export async function deleteProject(owner: string, p: Pick<ProjectInfo, "id" | "mode" | "sample">) {
  if (synced(p)) await fetchApi(base + "/" + encodeURIComponent(p.id), { method: "DELETE" });
}
