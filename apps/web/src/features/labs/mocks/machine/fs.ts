/**
 * In-memory filesystem for the mock lab machine. Absolute, normalised paths; Unix-style owner, group and mode,
 * checked the way Linux does (owner, then group, then other; root passes everything).
 */
import { mockNow } from "../clock";

export interface FsNode {
  type: "file" | "dir";
  content: string;
  mode: number;          // permission bits only, e.g. 0o644
  owner: string;
  group: string;
  mtime: number;
}

export type FsErrorCode = "ENOENT" | "EEXIST" | "ENOTDIR" | "EISDIR" | "ENOTEMPTY" | "EACCES" | "EINVAL";

export class FsError extends Error {
  constructor(readonly code: FsErrorCode, readonly path: string) {
    super(FS_MESSAGES[code]);
    this.name = "FsError";
  }
}

const FS_MESSAGES: Record<FsErrorCode, string> = {
  ENOENT: "No such file or directory",
  EEXIST: "File exists",
  ENOTDIR: "Not a directory",
  EISDIR: "Is a directory",
  ENOTEMPTY: "Directory not empty",
  EACCES: "Permission denied",
  EINVAL: "Invalid argument",
};

/** Who is asking: user name and the groups they belong to. */
export interface Actor { user: string; groups: string[] }

export const ROOT: Actor = { user: "root", groups: ["root"] };

export function normalize(cwd: string, p: string, home: string): string {
  let path = p;
  if (path === "~" || path.startsWith("~/")) path = home + path.slice(1);
  if (!path.startsWith("/")) path = `${cwd}/${path}`;
  const out: string[] = [];
  for (const part of path.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") out.pop();
    else out.push(part);
  }
  return `/${out.join("/")}`;
}

export const dirname = (p: string) => (p === "/" ? "/" : p.slice(0, p.lastIndexOf("/")) || "/");
export const basename = (p: string) => (p === "/" ? "/" : p.slice(p.lastIndexOf("/") + 1));

export class MockFs {
  readonly nodes = new Map<string, FsNode>();

  constructor() {
    this.nodes.set("/", { type: "dir", content: "", mode: 0o755, owner: "root", group: "root", mtime: mockNow() });
  }

  stat(p: string): FsNode | undefined {
    return this.nodes.get(p);
  }

  exists(p: string): boolean {
    return this.nodes.has(p);
  }

  isDir(p: string): boolean {
    return this.nodes.get(p)?.type === "dir";
  }

  /** May `actor` do `want` (4 read, 2 write, 1 execute) on this node? */
  allowed(node: FsNode, actor: Actor, want: 4 | 2 | 1): boolean {
    if (actor.user === "root") return want !== 1 || node.type === "dir" || (node.mode & 0o111) !== 0;
    const bits = node.owner === actor.user ? (node.mode >> 6) & 7 : actor.groups.includes(node.group) ? (node.mode >> 3) & 7 : node.mode & 7;
    return (bits & want) !== 0;
  }

  private parentFor(p: string, actor: Actor): FsNode {
    const parent = this.nodes.get(dirname(p));
    if (!parent) throw new FsError("ENOENT", p);
    if (parent.type !== "dir") throw new FsError("ENOTDIR", p);
    if (!this.allowed(parent, actor, 2)) throw new FsError("EACCES", p);
    return parent;
  }

  read(p: string, actor: Actor = ROOT): string {
    const n = this.nodes.get(p);
    if (!n) throw new FsError("ENOENT", p);
    if (n.type === "dir") throw new FsError("EISDIR", p);
    if (!this.allowed(n, actor, 4)) throw new FsError("EACCES", p);
    return n.content;
  }

  write(p: string, content: string, actor: Actor = ROOT, o: { append?: boolean; mode?: number; group?: string } = {}): void {
    const existing = this.nodes.get(p);
    if (existing) {
      if (existing.type === "dir") throw new FsError("EISDIR", p);
      if (!this.allowed(existing, actor, 2)) throw new FsError("EACCES", p);
      existing.content = o.append ? existing.content + content : content;
      existing.mtime = mockNow();
      return;
    }
    this.parentFor(p, actor);
    this.nodes.set(p, { type: "file", content, mode: o.mode ?? 0o644, owner: actor.user, group: o.group ?? actor.groups[0] ?? actor.user, mtime: mockNow() });
  }

  touch(p: string, actor: Actor = ROOT): void {
    const n = this.nodes.get(p);
    if (n) {
      if (!this.allowed(n, actor, 2) && actor.user !== n.owner) throw new FsError("EACCES", p);
      n.mtime = mockNow();
    } else this.write(p, "", actor);
  }

  mkdir(p: string, actor: Actor = ROOT, o: { parents?: boolean; mode?: number } = {}): void {
    if (this.nodes.has(p)) {
      if (o.parents && this.isDir(p)) return;
      throw new FsError("EEXIST", p);
    }
    if (o.parents && !this.nodes.has(dirname(p))) this.mkdir(dirname(p), actor, o);
    this.parentFor(p, actor);
    this.nodes.set(p, { type: "dir", content: "", mode: o.mode ?? 0o755, owner: actor.user, group: actor.groups[0] ?? actor.user, mtime: mockNow() });
  }

  /** Direct children names, sorted. */
  list(dir: string, actor: Actor = ROOT): string[] {
    const n = this.nodes.get(dir);
    if (!n) throw new FsError("ENOENT", dir);
    if (n.type !== "dir") throw new FsError("ENOTDIR", dir);
    if (!this.allowed(n, actor, 4)) throw new FsError("EACCES", dir);
    const prefix = dir === "/" ? "/" : `${dir}/`;
    const names: string[] = [];
    for (const key of this.nodes.keys()) {
      if (key !== dir && key.startsWith(prefix) && !key.slice(prefix.length).includes("/")) names.push(key.slice(prefix.length));
    }
    return names.sort((a, b) => a.localeCompare(b));
  }

  /** Every path under `dir` (not `dir` itself), depth first order not guaranteed. */
  descendants(dir: string): string[] {
    const prefix = dir === "/" ? "/" : `${dir}/`;
    return [...this.nodes.keys()].filter((k) => k !== dir && k.startsWith(prefix));
  }

  remove(p: string, actor: Actor = ROOT, o: { recursive?: boolean } = {}): void {
    const n = this.nodes.get(p);
    if (!n) throw new FsError("ENOENT", p);
    if (p === "/") throw new FsError("EACCES", p);
    this.parentFor(p, actor);
    if (n.type === "dir") {
      const kids = this.descendants(p);
      if (kids.length && !o.recursive) throw new FsError("ENOTEMPTY", p);
      for (const k of kids) this.nodes.delete(k);
    }
    this.nodes.delete(p);
  }

  move(from: string, to: string, actor: Actor = ROOT): void {
    const n = this.nodes.get(from);
    if (!n) throw new FsError("ENOENT", from);
    this.parentFor(from, actor);
    const target = this.isDir(to) ? `${to === "/" ? "" : to}/${basename(from)}` : to;
    this.parentFor(target, actor);
    const kids = n.type === "dir" ? this.descendants(from) : [];
    this.nodes.delete(from);
    this.nodes.set(target, n);
    for (const k of kids) {
      const child = this.nodes.get(k)!;
      this.nodes.delete(k);
      this.nodes.set(target + k.slice(from.length), child);
    }
    n.mtime = mockNow();
  }

  copy(from: string, to: string, actor: Actor = ROOT, o: { recursive?: boolean } = {}): void {
    const n = this.nodes.get(from);
    if (!n) throw new FsError("ENOENT", from);
    if (n.type === "dir" && !o.recursive) throw new FsError("EISDIR", from);
    const target = this.isDir(to) ? `${to === "/" ? "" : to}/${basename(from)}` : to;
    if (n.type === "file") {
      this.write(target, this.read(from, actor), actor, { mode: n.mode });
      return;
    }
    this.mkdir(target, actor, { parents: false, mode: n.mode });
    for (const name of this.list(from, actor)) this.copy(`${from}/${name}`, `${target}/${name}`, actor, o);
  }

  chmod(p: string, mode: number, actor: Actor = ROOT): void {
    const n = this.nodes.get(p);
    if (!n) throw new FsError("ENOENT", p);
    if (actor.user !== "root" && actor.user !== n.owner) throw new FsError("EACCES", p);
    n.mode = mode & 0o7777;
  }

  chown(p: string, owner: string | undefined, group: string | undefined, actor: Actor = ROOT): void {
    const n = this.nodes.get(p);
    if (!n) throw new FsError("ENOENT", p);
    if (actor.user !== "root") throw new FsError("EACCES", p);   // as on Linux: only root changes owners
    if (owner) n.owner = owner;
    if (group) n.group = group;
  }

  /** Bytes used under a directory (UTF-8 length of file contents). */
  usage(dir: string): number {
    let total = 0;
    for (const k of this.descendants(dir)) {
      const n = this.nodes.get(k)!;
      if (n.type === "file") total += new TextEncoder().encode(n.content).length;
    }
    return total;
  }

  /** Deep copy of a subtree, re-rooted at `to` in another filesystem. */
  copyTreeTo(other: MockFs, from: string, to: string): void {
    for (const k of [from, ...this.descendants(from)]) {
      const n = this.nodes.get(k);
      if (n) other.nodes.set(to + k.slice(from.length), { ...n });
    }
  }
}

/** `ls -l` mode, with setuid/setgid (s/S) and sticky (t/T) bits. */
export const modeString = (n: FsNode): string => {
  const rwx = (b: number, special: boolean, mark: string) => {
    const x = b & 1 ? (special ? mark : "x") : special ? mark.toUpperCase() : "-";
    return `${b & 4 ? "r" : "-"}${b & 2 ? "w" : "-"}${x}`;
  };
  return `${n.type === "dir" ? "d" : "-"}${rwx(n.mode >> 6, !!(n.mode & 0o4000), "s")}${rwx(n.mode >> 3, !!(n.mode & 0o2000), "s")}${rwx(n.mode, !!(n.mode & 0o1000), "t")}`;
};
