/**
 * More coreutils for the mock machine, needed by the UI reference's transcripts and by trainer checks:
 * date +FORMAT, tar, du, cut, tee, find, and the sudoers rules behind `sudo -l -U <user>`.
 */
import { mockNow } from "../clock";
import { basename, FsError } from "./fs";
import type { MockMachine } from "./machine";
import { opts } from "./commands-linux";
import { type Command, type Ctx, fail, fsFail, ok } from "./shell";

// ---------------------------------------------------------------- date (the lab's clock is India time)

const IST_MS = 330 * 60_000;
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const p2 = (n: number) => String(n).padStart(2, "0");

export function strftime(format: string, ms = mockNow()): string {
  const d = new Date(ms + IST_MS);
  const map: Record<string, string> = {
    Y: String(d.getUTCFullYear()), m: p2(d.getUTCMonth() + 1), d: p2(d.getUTCDate()), H: p2(d.getUTCHours()),
    M: p2(d.getUTCMinutes()), S: p2(d.getUTCSeconds()), a: DAYS[d.getUTCDay()], b: MONTHS[d.getUTCMonth()],
    e: String(d.getUTCDate()).padStart(2, " "), s: String(Math.floor(ms / 1000)), Z: "IST", z: "+0530", "%": "%",
  };
  map.F = `${map.Y}-${map.m}-${map.d}`;
  map.T = `${map.H}:${map.M}:${map.S}`;
  map.D = `${map.m}/${map.d}/${map.Y.slice(2)}`;
  return format.replace(/%([A-Za-z%])/g, (all, k: string) => map[k] ?? all);
}

const date: Command = (ctx) => {
  const fmt = ctx.args.slice(1).find((a) => a.startsWith("+"));
  return ok(`${strftime(fmt ? fmt.slice(1) : "%a %b %e %T %Z %Y")}\n`);
};

// ---------------------------------------------------------------- tar (archives are mock files that list their entries)

const TAR_MAGIC = "IREP-MOCK-TAR 1\n";
interface TarEntry { path: string; type: "file" | "dir"; content: string; mode: number }

function readArchive(ctx: Ctx, file: string): TarEntry[] | string {
  let text: string;
  try { text = ctx.m.fs.read(ctx.abs(file), ctx.actor); } catch (e) {
    return e instanceof FsError ? `tar: ${file}: Cannot open: ${e.message}` : String(e);
  }
  if (!text.startsWith(TAR_MAGIC)) return "tar: This does not look like a tar archive";
  return JSON.parse(text.slice(TAR_MAGIC.length)) as TarEntry[];
}

const tar: Command = (ctx) => {
  // Accept "tar czf x", "tar -czf x" and "tar -c -z -f x".
  const args = ctx.args[1] && !ctx.args[1].startsWith("-") ? [ctx.args[0], `-${ctx.args[1]}`, ...ctx.args.slice(2)] : ctx.args;
  const { flags, values, rest } = opts(args, ["f", "C"]);
  const file = values.f;
  const verbose = flags.has("v");
  if (!file) return fail("tar: Refusing to read archive contents from terminal (missing -f option?)", 2);
  if (flags.has("c")) {
    if (!rest.length) return fail("tar: Cowardly refusing to create an empty archive", 2);
    const entries: TarEntry[] = [];
    for (const r of rest) {
      const abs = ctx.abs(r);
      const node = ctx.m.fs.stat(abs);
      if (!node) return fail(`tar: ${r}: Cannot stat: No such file or directory\ntar: Exiting with failure status due to previous errors`, 2);
      const base = r.replace(/\/+$/, "");
      const add = (path: string, rel: string) => {
        const n = ctx.m.fs.stat(path)!;
        entries.push({ path: n.type === "dir" ? `${rel}/` : rel, type: n.type, content: n.type === "file" ? n.content : "", mode: n.mode });
      };
      add(abs, base);
      if (node.type === "dir") for (const d of ctx.m.fs.descendants(abs).sort()) add(d, `${base}${d.slice(abs.length)}`);
    }
    // Padded to tar's 10 KB record, as GNU tar writes it, so `du` gives the reference's size (p4: "12 KB").
    const body = TAR_MAGIC + JSON.stringify(entries);
    try { ctx.m.fs.write(ctx.abs(file), body.padEnd(Math.ceil(body.length / 10_240) * 10_240, " "), ctx.actor); } catch (e) { return fsFail("tar", file, e, 2); }
    return ok(verbose ? `${entries.map((e) => e.path).join("\n")}\n` : "");
  }
  const entries = readArchive(ctx, file);
  if (typeof entries === "string") return fail(entries, 2);
  if (flags.has("t")) return ok(`${entries.map((e) => e.path).join("\n")}\n`);
  if (flags.has("x")) {
    const into = values.C ? ctx.abs(values.C) : ctx.sh.cwd;
    try {
      for (const e of entries) {
        const path = `${into}/${e.path.replace(/\/$/, "")}`;
        if (e.type === "dir") { if (!ctx.m.fs.exists(path)) ctx.m.fs.mkdir(path, ctx.actor, { parents: true }); }
        else ctx.m.fs.write(path, e.content, ctx.actor, { mode: e.mode });
      }
    } catch (e) { return fsFail("tar", file, e, 2); }
    return ok(verbose ? `${entries.map((e) => e.path).join("\n")}\n` : "");
  }
  return fail("tar: You must specify one of the '-Acdtrux', '--delete' or '--test-label' options", 2);
};

// ---------------------------------------------------------------- du, cut, tee, find

const du: Command = (ctx) => {
  const { flags, rest } = opts(ctx.args);
  const human = flags.has("h");
  const show = (bytes: number) => {
    const kb = Math.max(4, Math.ceil(bytes / 4096) * 4);     // 4 KB blocks, as on ext4
    if (!human) return String(kb);
    return kb >= 1024 ? `${(kb / 1024).toFixed(1)}M` : `${kb}K`;
  };
  let out = "";
  for (const r of rest.length ? rest : ["."]) {
    const abs = ctx.abs(r);
    const node = ctx.m.fs.stat(abs);
    if (!node) return { out, err: `du: cannot access '${r}': No such file or directory\n`, code: 1 };
    out += `${show(node.type === "dir" ? ctx.m.fs.usage(abs) : new TextEncoder().encode(node.content).length)}\t${r}\n`;
  }
  return ok(out);
};

function fieldList(spec: string): (n: number) => boolean {
  const parts = spec.split(",").map((p) => {
    const [a, b] = p.split("-");
    const lo = a ? Number(a) : 1;
    const hi = p.includes("-") ? (b ? Number(b) : Infinity) : lo;
    return [lo, hi] as const;
  });
  return (n) => parts.some(([lo, hi]) => n >= lo && n <= hi);
}

const cut: Command = (ctx) => {
  const { values, rest } = opts(ctx.args, ["d", "f", "c"]);
  if (!values.f && !values.c) return fail("cut: you must specify a list of bytes, characters, or fields", 1);
  let text = ctx.stdin;
  if (rest.length) {
    try { text = rest.map((f) => ctx.m.fs.read(ctx.abs(f), ctx.actor)).join(""); } catch (e) { return fsFail("cut", rest[0], e); }
  }
  const lines = text.replace(/\n$/, "").split("\n");
  if (values.c) {
    const keep = fieldList(values.c);
    return ok(`${lines.map((l) => [...l].filter((_, i) => keep(i + 1)).join("")).join("\n")}\n`);
  }
  const delim = values.d ?? "\t";
  const keep = fieldList(values.f);
  return ok(`${lines.map((l) => (l.includes(delim) ? l.split(delim).filter((_, i) => keep(i + 1)).join(delim) : l)).join("\n")}\n`);
};

const tee: Command = (ctx) => {
  const { flags, rest } = opts(ctx.args);
  for (const f of rest) {
    try { ctx.m.fs.write(ctx.abs(f), ctx.stdin, ctx.actor, { append: flags.has("a") }); } catch (e) { return { ...fsFail("tee", f, e), out: ctx.stdin }; }
  }
  return ok(ctx.stdin);
};

const find: Command = (ctx) => {
  const args = ctx.args.slice(1);
  const roots: string[] = [];
  while (args.length && !args[0].startsWith("-")) roots.push(args.shift()!);
  let name: RegExp | undefined;
  let type: "f" | "d" | undefined;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "-name") name = new RegExp(`^${(args[++i] ?? "").replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".")}$`);
    else if (args[i] === "-type") type = args[++i] === "d" ? "d" : "f";
    else return fail(`find: unknown predicate '${args[i]}'`);
  }
  let out = "";
  for (const root of roots.length ? roots : ["."]) {
    const abs = ctx.abs(root);
    if (!ctx.m.fs.exists(abs)) return { out, err: `find: '${root}': No such file or directory\n`, code: 1 };
    for (const p of [abs, ...ctx.m.fs.descendants(abs).sort()]) {
      const n = ctx.m.fs.stat(p)!;
      if (type && (type === "d") !== (n.type === "dir")) continue;
      if (name && !name.test(basename(p))) continue;
      out += `${root.replace(/\/$/, "")}${p.slice(abs.length)}\n`;
    }
  }
  return ok(out);
};

// ---------------------------------------------------------------- sudoers

export const SUDOERS = "# /etc/sudoers: edit with visudo, or add files to /etc/sudoers.d\nDefaults env_reset\nroot ALL=(ALL:ALL) ALL\n%sudo ALL=(ALL:ALL) ALL\n@includedir /etc/sudoers.d\n";

interface SudoRule { runAs: string; commands: string[] }

/** The rules from /etc/sudoers and /etc/sudoers.d/* that apply to `user`. */
export function sudoRules(m: MockMachine, user: string): SudoRule[] {
  const files = ["/etc/sudoers"];
  if (m.fs.isDir("/etc/sudoers.d")) files.push(...m.fs.list("/etc/sudoers.d").sort().map((f) => `/etc/sudoers.d/${f}`));
  const rules: SudoRule[] = [];
  for (const f of files) {
    for (const raw of (m.fs.stat(f)?.content ?? "").split("\n")) {
      const line = raw.trim();
      if (!line || line.startsWith("#") || line.startsWith("@") || line.startsWith("Defaults")) continue;
      const r = /^(%?[\w.-]+)\s+[\w.-]+\s*=\s*(?:\(([^)]*)\)\s*)?(?:NOPASSWD:\s*)?(.+)$/.exec(line);
      if (!r) continue;
      const who = r[1];
      const applies = who.startsWith("%") ? m.system.inGroup(user, who.slice(1)) : who === user;
      if (applies) rules.push({ runAs: r[2] ?? "root", commands: r[3].split(",").map((c) => c.trim()) });
    }
  }
  return rules;
}

/** Whether `user` may run `command` (an argv) with sudo. */
export function sudoAllows(m: MockMachine, user: string, command: string[]): boolean {
  if (user === "root") return true;
  const line = command.join(" ");
  return sudoRules(m, user).some((r) => r.commands.some((c) => {
    if (c === "ALL") return true;
    const [path, ...args] = c.split(/\s+/);
    const name = path.slice(path.lastIndexOf("/") + 1);
    const wanted = [name, ...args].join(" ");
    return args.length ? line === wanted : command[0] === name;
  }));
}

/** `sudo -l` and `sudo -l -U user`. */
export function sudoList(m: MockMachine, asUser: string, target?: string): { out: string; err: string; code: number } {
  const user = target ?? asUser;
  if (target && target !== asUser && asUser !== "root" && !m.system.inGroup(asUser, "sudo")) {
    return { out: "", err: `Sorry, user ${asUser} is not allowed to list another user's privileges.\n`, code: 1 };
  }
  if (!m.system.users.has(user)) return { out: "", err: `sudo: unknown user ${user}\n`, code: 1 };
  const rules = sudoRules(m, user);
  if (!rules.length) return { out: `User ${user} is not allowed to run sudo on ${m.hostname}.\n`, err: "", code: 0 };
  const lines = rules.flatMap((r) => r.commands.map((c) => `    (${r.runAs}) ${c}`));
  return {
    out: `Matching Defaults entries for ${user} on ${m.hostname}:\n    env_reset\n\nUser ${user} may run the following commands on ${m.hostname}:\n${lines.join("\n")}\n`,
    err: "", code: 0,
  };
}

export const EXTRA_COMMANDS: Record<string, Command> = { date, tar, du, cut, tee, find, visudo: () => ok("visudo opens an editor in the real lab. Here: echo '<rule>' | sudo tee /etc/sudoers.d/<name>\n") };

// ---------------------------------------------------------------- pip (AI Notebook: no internet, packages from the lab's mirror)

/** The lab image's Python packages (plan §2.1: "Python 3.12 · scikit-learn 1.6"), as `pip list` shows them. */
export const NOTEBOOK_PACKAGES: [string, string][] = [
  ["ipykernel", "6.29.5"], ["joblib", "1.4.2"], ["matplotlib", "3.9.2"], ["numpy", "2.1.3"], ["pandas", "2.2.3"],
  ["pip", "24.3.1"], ["scikit-learn", "1.6.0"], ["scipy", "1.14.1"], ["seaborn", "0.13.2"],
];
export const PIP_NOTE = "Packages come from the lab's mirror. Ask your trainer to add one.";

const pip: Command = (ctx) => {
  const sub = ctx.args[1];
  if (sub === "list" || sub === "freeze") {
    if (sub === "freeze") return ok(NOTEBOOK_PACKAGES.map(([n, v]) => `${n}==${v}\n`).join(""));
    const w = Math.max(7, ...NOTEBOOK_PACKAGES.map(([n]) => n.length));
    return ok([`${"Package".padEnd(w)} Version`, `${"-".repeat(w)} -------`, ...NOTEBOOK_PACKAGES.map(([n, v]) => `${n.padEnd(w)} ${v}`)].join("\n") + "\n");
  }
  if (sub === "--version" || sub === "-V") return ok("pip 24.3.1 from /usr/lib/python3/dist-packages/pip (python 3.12)\n");
  if (sub === "install") {
    const names = ctx.args.slice(2).filter((a) => !a.startsWith("-"));
    const have = names.filter((n) => NOTEBOOK_PACKAGES.some(([p]) => p === n.toLowerCase().split(/[=<>]/)[0]));
    if (names.length && have.length === names.length) return ok(have.map((n) => `Requirement already satisfied: ${n}`).join("\n") + "\n");
    return { out: "", err: `ERROR: No internet in the lab. ${PIP_NOTE}\n`, code: 1 };
  }
  return ok(`Usage: pip list | pip install <package>. ${PIP_NOTE}\n`);
};

export const NOTEBOOK_COMMANDS: Record<string, Command> = { pip, pip3: pip };
