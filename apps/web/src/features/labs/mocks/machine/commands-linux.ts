/**
 * Linux commands of the mock machine (plan v1.5 §5.3 plus what the trainer's Linux tasks need:
 * cp, mv, grep, wc, head, tail, crontab, apt, curl, test). Output follows GNU coreutils and Ubuntu 24.04.
 */
import { MIN, mockNow } from "../clock";
import { basename, dirname, FsError, type FsNode, modeString } from "./fs";
import { type Command, type Ctx, fail, fsFail, ok } from "./shell";

// ---------------------------------------------------------------- helpers

/** Split `-la` style flags from operands. `--` ends options. Long options are kept as given. */
export function opts(args: string[], withValue: string[] = []): { flags: Set<string>; values: Record<string, string>; rest: string[] } {
  const flags = new Set<string>();
  const values: Record<string, string> = {};
  const rest: string[] = [];
  for (let i = 1; i < args.length; i++) {
    const a = args[i];
    if (a === "--") { rest.push(...args.slice(i + 1)); break; }
    if (a.startsWith("--")) {
      const [k, v] = a.slice(2).split("=", 2);
      if (v !== undefined) values[k] = v;
      else if (withValue.includes(k)) values[k] = args[++i] ?? "";
      else flags.add(k);
    } else if (a.startsWith("-") && a.length > 1 && !/^-\d+$/.test(a)) {
      for (let j = 1; j < a.length; j++) {
        const f = a[j];
        if (withValue.includes(f)) {
          values[f] = a.slice(j + 1) || args[++i] || "";
          break;
        }
        flags.add(f);
      }
    } else rest.push(a);
  }
  return { flags, values, rest };
}

const BLUE = (s: string) => `\x1b[01;34m${s}\x1b[0m`;
const GREEN = (s: string) => `\x1b[01;32m${s}\x1b[0m`;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const lsDate = (t: number) => {
  const d = new Date(t);
  return `${MONTHS[d.getMonth()]} ${String(d.getDate()).padStart(2, " ")} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};
const lines = (s: string) => (s === "" ? [] : s.replace(/\n$/, "").split("\n"));
const joinLines = (ls: string[]) => (ls.length ? `${ls.join("\n")}\n` : "");

function readInputs(ctx: Ctx, files: string[], cmd: string): { text: string; err: string; code: number } {
  if (!files.length || (files.length === 1 && files[0] === "-")) return { text: ctx.stdin, err: "", code: 0 };
  let text = "";
  let err = "";
  let code = 0;
  for (const f of files) {
    try { text += ctx.m.fs.read(ctx.abs(f), ctx.actor); } catch (e) {
      if (!(e instanceof FsError)) throw e;
      err += `${cmd}: ${f}: ${e.message}\n`;
      code = 1;
    }
  }
  return { text, err, code };
}

const needsRoot = (ctx: Ctx) => ctx.sh.user !== "root";

// ---------------------------------------------------------------- files

const ls: Command = (ctx) => {
  const { flags, rest } = opts(ctx.args);
  const long = flags.has("l");
  const all = flags.has("a");
  const human = flags.has("h");
  const targets = rest.length ? rest : ["."];
  const out: string[] = [];
  let err = "";
  let code = 0;
  const fmtName = (name: string, n: FsNode) => (!ctx.tty ? name : n.type === "dir" ? BLUE(name) : n.mode & 0o111 ? GREEN(name) : name);
  const size = (n: FsNode) => {
    const b = n.type === "dir" ? 4096 : new TextEncoder().encode(n.content).length;
    return human && b >= 1024 ? `${(b / 1024).toFixed(1)}K` : String(b);
  };
  const longLine = (name: string, n: FsNode) => `${modeString(n)} ${n.type === "dir" ? 2 : 1} ${n.owner} ${n.group} ${size(n).padStart(5)} ${lsDate(n.mtime)} ${fmtName(name, n)}`;

  targets.forEach((t, idx) => {
    const p = ctx.abs(t);
    const node = ctx.m.fs.stat(p);
    if (!node) { err += `ls: cannot access '${t}': No such file or directory\n`; code = 2; return; }
    if (node.type === "file" || flags.has("d")) { out.push(long ? longLine(t, node) : fmtName(t, node)); return; }   // -d: the folder itself
    let names: string[];
    try { names = ctx.m.fs.list(p, ctx.actor); } catch (e) {
      err += `ls: cannot open directory '${t}': ${(e as FsError).message}\n`;
      code = 2;
      return;
    }
    if (!all) names = names.filter((n) => !n.startsWith("."));
    const entries: Array<[string, FsNode]> = names.map((n) => [n, ctx.m.fs.stat(`${p === "/" ? "" : p}/${n}`)!]);
    if (all) entries.unshift([".", node], ["..", ctx.m.fs.stat(dirname(p)) ?? node]);
    if (targets.length > 1) out.push(`${idx ? "\n" : ""}${t}:`);
    if (long) {
      out.push(`total ${entries.length * 4}`);
      for (const [n, nd] of entries) out.push(longLine(n, nd));
    } else if (entries.length) {
      out.push(ctx.tty ? entries.map(([n, nd]) => fmtName(n, nd)).join("  ") : entries.map(([n]) => n).join("\n"));
    }
  });
  return { out: joinLines(out), err, code };
};

const cd: Command = (ctx) => {
  const target = ctx.args[1] === "-" ? ctx.sh.oldPwd ?? ctx.sh.cwd : ctx.args[1] ?? ctx.sh.env.HOME;
  const p = ctx.abs(target);
  const n = ctx.m.fs.stat(p);
  if (!n) return fail(`bash: cd: ${target}: No such file or directory`);
  if (n.type !== "dir") return fail(`bash: cd: ${target}: Not a directory`);
  if (!ctx.m.fs.allowed(n, ctx.actor, 1)) return fail(`bash: cd: ${target}: Permission denied`);
  ctx.sh.oldPwd = ctx.sh.cwd;
  ctx.sh.cwd = p;
  ctx.sh.env.PWD = p;
  return ok(ctx.args[1] === "-" ? `${p}\n` : "");
};

const cat: Command = (ctx) => {
  const { rest, flags } = opts(ctx.args);
  const r = readInputs(ctx, rest, "cat");
  const text = flags.has("n") ? joinLines(lines(r.text).map((l, i) => `${String(i + 1).padStart(6)}\t${l}`)) : r.text;
  return { out: text, err: r.err, code: r.code };
};

const echo: Command = (ctx) => {
  let args = ctx.args.slice(1);
  let newline = true;
  let escapes = false;
  while (args[0] === "-n" || args[0] === "-e" || args[0] === "-ne" || args[0] === "-en") {
    if (args[0].includes("n")) newline = false;
    if (args[0].includes("e")) escapes = true;
    args = args.slice(1);
  }
  let text = args.join(" ");
  if (escapes) text = text.replace(/\\n/g, "\n").replace(/\\t/g, "\t");
  return ok(text + (newline ? "\n" : ""));
};

const mkdir: Command = (ctx) => {
  const { flags, rest } = opts(ctx.args, ["m"]);
  if (!rest.length) return fail("mkdir: missing operand");
  for (const d of rest) {
    try { ctx.m.fs.mkdir(ctx.abs(d), ctx.actor, { parents: flags.has("p") }); } catch (e) {
      return fsFail("mkdir", `cannot create directory '${d}'`, e);
    }
  }
  return ok();
};

const touch: Command = (ctx) => {
  const { rest } = opts(ctx.args);
  if (!rest.length) return fail("touch: missing file operand");
  for (const f of rest) {
    try { ctx.m.fs.touch(ctx.abs(f), ctx.actor); } catch (e) { return fsFail("touch", `cannot touch '${f}'`, e); }
  }
  return ok();
};

const rm: Command = (ctx) => {
  const { flags, rest } = opts(ctx.args);
  const recursive = flags.has("r") || flags.has("R") || flags.has("recursive");
  const force = flags.has("f") || flags.has("force");
  if (!rest.length) return force ? ok() : fail("rm: missing operand");
  let err = "";
  for (const f of rest) {
    const p = ctx.abs(f);
    const n = ctx.m.fs.stat(p);
    if (!n) { if (!force) err += `rm: cannot remove '${f}': No such file or directory\n`; continue; }
    if (n.type === "dir" && !recursive) { err += `rm: cannot remove '${f}': Is a directory\n`; continue; }
    try { ctx.m.fs.remove(p, ctx.actor, { recursive }); } catch (e) { err += `rm: cannot remove '${f}': ${(e as FsError).message}\n`; }
  }
  return { out: "", err, code: err ? 1 : 0 };
};

const rmdir: Command = (ctx) => {
  for (const d of opts(ctx.args).rest) {
    const p = ctx.abs(d);
    if (!ctx.m.fs.isDir(p)) return fail(`rmdir: failed to remove '${d}': Not a directory`);
    try { ctx.m.fs.remove(p, ctx.actor); } catch (e) { return fsFail("rmdir", `failed to remove '${d}'`, e); }
  }
  return ok();
};

const cp: Command = (ctx) => {
  const { flags, rest } = opts(ctx.args);
  if (rest.length < 2) return fail("cp: missing destination file operand");
  const dest = ctx.abs(rest[rest.length - 1]);
  for (const src of rest.slice(0, -1)) {
    const n = ctx.m.fs.stat(ctx.abs(src));
    if (n?.type === "dir" && !(flags.has("r") || flags.has("R"))) return fail(`cp: -r not specified; omitting directory '${src}'`);
    try { ctx.m.fs.copy(ctx.abs(src), dest, ctx.actor, { recursive: true }); } catch (e) { return fsFail("cp", `cannot copy '${src}'`, e); }
  }
  return ok();
};

const mv: Command = (ctx) => {
  const { rest } = opts(ctx.args);
  if (rest.length < 2) return fail("mv: missing destination file operand");
  const dest = ctx.abs(rest[rest.length - 1]);
  for (const src of rest.slice(0, -1)) {
    try { ctx.m.fs.move(ctx.abs(src), dest, ctx.actor); } catch (e) { return fsFail("mv", `cannot move '${src}'`, e); }
  }
  return ok();
};

/** Octal (750, 0644) or symbolic (u+x, go-w, a=r, +x) modes. */
export function applyMode(current: number, spec: string): number | null {
  if (/^[0-7]{3,4}$/.test(spec)) return parseInt(spec, 8);
  let mode = current;
  for (const part of spec.split(",")) {
    const m = /^([ugoa]*)([+\-=])([rwxX]*)$/.exec(part);
    if (!m) return null;
    const who = m[1] || "a";
    const bits = (m[3].includes("r") ? 4 : 0) | (m[3].includes("w") ? 2 : 0) | (m[3].includes("x") || m[3].includes("X") ? 1 : 0);
    const shifts = [...new Set(who.replace("a", "ugo").split(""))].map((c) => ({ u: 6, g: 3, o: 0 }[c as "u" | "g" | "o"]));
    for (const s of shifts) {
      const mask = 7 << s;
      if (m[2] === "+") mode |= bits << s;
      else if (m[2] === "-") mode &= ~(bits << s);
      else mode = (mode & ~mask) | (bits << s);
    }
  }
  return mode;
}

const chmod: Command = (ctx) => {
  const { flags, rest } = opts(ctx.args.map((a, i) => (i > 0 && /^[-+][rwxX]+$/.test(a) ? `@${a}` : a)));
  const [rawSpec, ...files] = rest.map((a) => a.replace(/^@/, ""));
  if (!rawSpec || !files.length) return fail("chmod: missing operand");
  for (const f of files) {
    const p = ctx.abs(f);
    const targets = flags.has("R") ? [p, ...ctx.m.fs.descendants(p)] : [p];
    for (const t of targets) {
      const n = ctx.m.fs.stat(t);
      if (!n) return fail(`chmod: cannot access '${f}': No such file or directory`);
      const mode = applyMode(n.mode, rawSpec);
      if (mode === null) return fail(`chmod: invalid mode: '${rawSpec}'`);
      try { ctx.m.fs.chmod(t, mode, ctx.actor); } catch { return fail(`chmod: changing permissions of '${f}': Operation not permitted`); }
    }
  }
  return ok();
};

const chown: Command = (ctx) => {
  const { flags, rest } = opts(ctx.args);
  const [spec, ...files] = rest;
  if (!spec || !files.length) return fail("chown: missing operand");
  const [owner, group] = spec.split(":");
  if (owner && !ctx.m.system.users.has(owner)) return fail(`chown: invalid user: '${spec}'`);
  if (group && !ctx.m.system.groups.has(group)) return fail(`chown: invalid group: '${spec}'`);
  for (const f of files) {
    const p = ctx.abs(f);
    if (!ctx.m.fs.exists(p)) return fail(`chown: cannot access '${f}': No such file or directory`);
    for (const t of flags.has("R") ? [p, ...ctx.m.fs.descendants(p)] : [p]) {
      try { ctx.m.fs.chown(t, owner || undefined, group || undefined, ctx.actor); } catch { return fail(`chown: changing ownership of '${f}': Operation not permitted`); }
    }
  }
  return ok();
};

const chgrp: Command = (ctx) => {
  const { flags, rest } = opts(ctx.args);
  return chown({ ...ctx, args: ["chown", ...(flags.has("R") ? ["-R"] : []), `:${rest[0] ?? ""}`, ...rest.slice(1)] });
};

// ---------------------------------------------------------------- text tools

const grep: Command = (ctx) => {
  const { flags, rest } = opts(ctx.args, ["e"]);
  const [pattern, ...files] = rest;
  if (pattern === undefined) return fail("Usage: grep [OPTION]... PATTERNS [FILE]...", 2);
  let re: RegExp;
  try { re = new RegExp(pattern, flags.has("i") ? "i" : ""); } catch { re = new RegExp(pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), flags.has("i") ? "i" : ""); }
  const r = readInputs(ctx, files, "grep");
  const matched = lines(r.text).map((l, i) => ({ l, i })).filter(({ l }) => re.test(l) !== flags.has("v"));
  const code = r.code ? 2 : matched.length ? 0 : 1;
  if (flags.has("q")) return { out: "", err: r.err, code };
  if (flags.has("c")) return { out: `${matched.length}\n`, err: r.err, code };
  return { out: joinLines(matched.map(({ l, i }) => (flags.has("n") ? `${i + 1}:${l}` : l))), err: r.err, code };
};

const wc: Command = (ctx) => {
  const { flags, rest } = opts(ctx.args);
  const r = readInputs(ctx, rest, "wc");
  const l = (r.text.match(/\n/g) ?? []).length;
  const w = r.text.split(/\s+/).filter(Boolean).length;
  const c = new TextEncoder().encode(r.text).length;
  const name = rest.length === 1 ? ` ${rest[0]}` : "";
  const parts = flags.size ? [flags.has("l") && l, flags.has("w") && w, flags.has("c") && c].filter((x) => x !== false) : [l, w, c];
  return { out: `${parts.join(" ")}${name}\n`, err: r.err, code: r.code };
};

const headTail = (which: "head" | "tail"): Command => (ctx) => {
  const numArg = ctx.args.find((a) => /^-\d+$/.test(a));
  const { values, rest } = opts(ctx.args.filter((a) => a !== numArg), ["n"]);
  const n = Number(numArg?.slice(1) ?? values.n ?? 10);
  const r = readInputs(ctx, rest, which);
  const ls = lines(r.text);
  return { out: joinLines(which === "head" ? ls.slice(0, n) : ls.slice(Math.max(0, ls.length - n))), err: r.err, code: r.code };
};

const sort: Command = (ctx) => {
  const { flags, rest } = opts(ctx.args);
  const r = readInputs(ctx, rest, "sort");
  let ls = lines(r.text);
  ls = flags.has("n") ? ls.sort((a, b) => parseFloat(a) - parseFloat(b)) : ls.sort((a, b) => a.localeCompare(b));
  if (flags.has("r")) ls.reverse();
  if (flags.has("u")) ls = [...new Set(ls)];
  return { out: joinLines(ls), err: r.err, code: r.code };
};

const uniq: Command = (ctx) => {
  const r = readInputs(ctx, opts(ctx.args).rest, "uniq");
  return { out: joinLines(lines(r.text).filter((l, i, a) => i === 0 || a[i - 1] !== l)), err: r.err, code: r.code };
};

// ---------------------------------------------------------------- users and groups

const whoami: Command = (ctx) => ok(`${ctx.sh.user}\n`);

const id: Command = (ctx) => {
  const user = opts(ctx.args).rest[0] ?? ctx.sh.user;
  const u = ctx.m.system.users.get(user);
  if (!u) return fail(`id: '${user}': no such user`);
  const gid = (g: string) => ctx.m.system.groups.get(g)?.gid ?? 0;
  const groups = ctx.m.system.actor(user).groups;
  return ok(`uid=${u.uid}(${user}) gid=${gid(u.group)}(${u.group}) groups=${groups.map((g) => `${gid(g)}(${g})`).join(",")}\n`);
};

const groupsCmd: Command = (ctx) => {
  const user = opts(ctx.args).rest[0] ?? ctx.sh.user;
  if (!ctx.m.system.users.has(user)) return fail(`groups: '${user}': no such user`);
  const gs = ctx.m.system.actor(user).groups.join(" ");
  return ok(ctx.args[1] ? `${user} : ${gs}\n` : `${gs}\n`);
};

const useradd: Command = (ctx) => {
  const { flags, values, rest } = opts(ctx.args, ["s", "G", "g", "d", "c", "u"]);
  const name = rest[0];
  if (!name) return fail("Usage: useradd [options] LOGIN", 2);
  if (needsRoot(ctx)) return fail("useradd: Permission denied.\nuseradd: cannot lock /etc/passwd; try again later.");
  if (ctx.m.system.users.has(name)) return fail(`useradd: user '${name}' already exists`, 9);
  for (const g of (values.G ?? "").split(",").filter(Boolean)) if (!ctx.m.system.groups.has(g)) return fail(`useradd: group '${g}' does not exist`, 6);
  ctx.m.system.addUser(name, { createHome: flags.has("m"), shell: values.s, uid: values.u ? Number(values.u) : undefined });
  for (const g of (values.G ?? "").split(",").filter(Boolean)) ctx.m.system.addToGroup(name, g);
  return ok();
};

const adduser: Command = (ctx) => {
  const name = opts(ctx.args).rest[0];
  if (!name) return fail("adduser: Only one or two names allowed.");
  const r = useradd({ ...ctx, args: ["useradd", "-m", name] });
  return r.code ? r : ok(`info: Adding user \`${name}' ...\ninfo: Creating home directory \`/home/${name}' ...\n`);
};

const usermod: Command = (ctx) => {
  const { flags, values, rest } = opts(ctx.args, ["G", "g", "s"]);
  const user = rest[0];
  if (!user) return fail("Usage: usermod [options] LOGIN", 2);
  if (needsRoot(ctx)) return fail("usermod: Permission denied.\nusermod: cannot lock /etc/passwd; try again later.");
  if (!ctx.m.system.users.has(user)) return fail(`usermod: user '${user}' does not exist`, 6);
  if (values.G !== undefined) {
    const groups = values.G.split(",").filter(Boolean);
    for (const g of groups) if (!ctx.m.system.groups.has(g)) return fail(`usermod: group '${g}' does not exist`, 6);
    if (!flags.has("a")) for (const g of ctx.m.system.groups.values()) g.members.delete(user);
    for (const g of groups) ctx.m.system.addToGroup(user, g);
  }
  if (values.s) ctx.m.system.users.get(user)!.shell = values.s;
  return ok();
};

const groupadd: Command = (ctx) => {
  const name = opts(ctx.args, ["g"]).rest[0];
  if (!name) return fail("Usage: groupadd [options] GROUP", 2);
  if (needsRoot(ctx)) return fail("groupadd: Permission denied.\ngroupadd: cannot lock /etc/group; try again later.", 10);
  if (!ctx.m.system.addGroup(name)) return fail(`groupadd: group '${name}' already exists`, 9);
  return ok();
};

const userdel: Command = (ctx) => {
  const { flags, rest } = opts(ctx.args);
  const user = rest[0];
  if (needsRoot(ctx)) return fail("userdel: Permission denied.");
  if (!user || !ctx.m.system.users.has(user)) return fail(`userdel: user '${user ?? ""}' does not exist`, 6);
  const home = ctx.m.system.users.get(user)!.home;
  ctx.m.system.users.delete(user);
  for (const g of ctx.m.system.groups.values()) g.members.delete(user);
  if (flags.has("r") && ctx.m.fs.exists(home)) ctx.m.fs.remove(home, undefined, { recursive: true });
  ctx.m.system.sync();
  return ok();
};

const passwd: Command = (ctx) => {
  const user = opts(ctx.args).rest[0] ?? ctx.sh.user;
  if (user !== ctx.sh.user && needsRoot(ctx)) return fail(`passwd: You may not view or modify password information for ${user}.`);
  if (!ctx.m.system.users.has(user)) return fail(`passwd: user '${user}' does not exist`);
  return ok("New password: \nRetype new password: \npasswd: password updated successfully\n");
};

// ---------------------------------------------------------------- system

const systemctl: Command = (ctx) => {
  const { rest } = opts(ctx.args);
  const [verb, unit] = rest;
  if (!verb) return ok(`${[...ctx.m.system.services].map(([n, s]) => `${`${n}.service`.padEnd(28)} loaded ${s.active ? "active   running" : "inactive dead   "} ${s.description}`).join("\n")}\n`);
  const name = (unit ?? "").replace(/\.service$/, "");
  const svc = ctx.m.system.services.get(name);
  if (!unit && verb !== "list-units") return fail(`Too few arguments.`);
  const notFound = () => fail(`Failed to ${verb} ${name}.service: Unit ${name}.service not found.`, verb === "status" ? 4 : 5);
  switch (verb) {
    case "status": {
      if (!svc) return fail(`Unit ${name}.service could not be found.`, 4);
      const since = new Date(mockNow() - 42 * MIN).toUTCString();
      return {
        out: `${svc.active ? "\x1b[0;1;32m●\x1b[0m" : "○"} ${name}.service - ${svc.description}\n     Loaded: loaded (/usr/lib/systemd/system/${name}.service; ${svc.enabled ? "enabled" : "disabled"}; preset: enabled)\n     Active: ${svc.active ? `active (running) since ${since}` : "inactive (dead)"}\n`,
        err: "", code: svc.active ? 0 : 3,
      };
    }
    case "is-active": return svc?.active ? ok("active\n") : { out: "inactive\n", err: "", code: 3 };
    case "is-enabled": return svc?.enabled ? ok("enabled\n") : { out: svc ? "disabled\n" : "", err: svc ? "" : `Failed to get unit file state for ${name}.service: No such file or directory\n`, code: 1 };
    case "start": case "stop": case "restart": case "reload": case "enable": case "disable": {
      if (!svc) return notFound();
      if (needsRoot(ctx)) return fail(`Failed to ${verb} ${name}.service: Access denied\nSee system logs and 'systemctl status ${name}.service' for details.`);
      if (verb === "start" || verb === "restart" || verb === "reload") svc.active = true;
      if (verb === "stop") svc.active = false;
      if (verb === "enable") { svc.enabled = true; return ok(`Created symlink /etc/systemd/system/multi-user.target.wants/${name}.service → /usr/lib/systemd/system/${name}.service.\n`); }
      if (verb === "disable") { svc.enabled = false; return ok(`Removed "/etc/systemd/system/multi-user.target.wants/${name}.service".\n`); }
      return ok();
    }
    default: return fail(`Unknown command verb '${verb}'.`);
  }
};

const service: Command = (ctx) => systemctl({ ...ctx, args: ["systemctl", ctx.args[2] ?? "status", ctx.args[1] ?? ""] });

const apt: Command = (ctx) => {
  const { rest } = opts(ctx.args);
  const [verb, ...pkgs] = rest;
  if (verb === "list") return ok(`Listing... Done\n${[...ctx.m.system.packages].sort().map((p) => `${p}/noble,now amd64 [installed]`).join("\n")}\n`);
  if (verb === "search") return ok("Sorting... Done\nFull Text Search... Done\n");
  if (needsRoot(ctx)) return fail("E: Could not open lock file /var/lib/dpkg/lock-frontend - open (13: Permission denied)\nE: Unable to acquire the dpkg frontend lock (/var/lib/dpkg/lock-frontend), are you root?", 100);
  if (verb === "update") return ok("Hit:1 http://archive.ubuntu.com/ubuntu noble InRelease\nReading package lists... Done\n");
  if (verb === "upgrade") return ok("Reading package lists... Done\n0 upgraded, 0 newly installed, 0 to remove and 0 not upgraded.\n");
  if (verb === "install") {
    let out = "Reading package lists... Done\nBuilding dependency tree... Done\n";
    for (const p of pkgs) {
      if (ctx.m.system.packages.has(p)) { out += `${p} is already the newest version.\n`; continue; }
      if (!ctx.m.system.install(p)) return { out, err: `E: Unable to locate package ${p}\n`, code: 100 };
      out += `Setting up ${p} ...\n`;
    }
    return ok(out);
  }
  if (verb === "remove" || verb === "purge") {
    for (const p of pkgs) { ctx.m.system.packages.delete(p); ctx.m.system.services.delete(p); }
    return ok("Reading package lists... Done\n");
  }
  return fail(`E: Invalid operation ${verb ?? ""}`, 100);
};

const curl: Command = (ctx) => {
  const { flags, values, rest } = opts(ctx.args, ["o", "X", "H", "d"]);
  const url = rest[0];
  if (!url) return fail("curl: try 'curl --help' for more information", 2);
  const res = ctx.m.httpGet(url);
  if (!res) {
    const port = /:(\d+)/.exec(url.replace(/^https?:\/\//, ""))?.[1] ?? "80";
    return fail(`curl: (7) Failed to connect to ${url.replace(/^https?:\/\//, "").split(/[:/]/)[0]} port ${port} after 0 ms: Couldn't connect to server`, 7);
  }
  if (flags.has("I")) return ok(`HTTP/1.1 ${res.status} ${res.status === 200 ? "OK" : "Not Found"}\nServer: ${res.server}\nContent-Type: text/html\n\n`);
  if (values.o) {
    try { ctx.m.fs.write(ctx.abs(values.o), res.body, ctx.actor); } catch (e) { return fsFail("curl", values.o, e, 23); }
    return ok();
  }
  return ok(res.body);
};

const uname: Command = (ctx) => {
  const f = opts(ctx.args).flags;
  if (f.has("a")) return ok(`Linux ${ctx.m.hostname} 6.8.0-49-generic #49-Ubuntu SMP PREEMPT_DYNAMIC x86_64 x86_64 x86_64 GNU/Linux\n`);
  if (f.has("r")) return ok("6.8.0-49-generic\n");
  if (f.has("n")) return ok(`${ctx.m.hostname}\n`);
  if (f.has("m")) return ok("x86_64\n");
  return ok("Linux\n");
};

const df: Command = (ctx) => {
  const used = Math.max(1, Math.round(ctx.m.fs.usage("/home") / 1024 / 1024)) + 2100;
  const total = ctx.m.kind === "linux" ? 10240 : 20480;
  const h = opts(ctx.args).flags.has("h");
  const fmt = (mb: number) => (h ? `${(mb / 1024).toFixed(1)}G` : String(mb * 1024));
  return ok(`Filesystem      ${h ? "Size  Used Avail" : "1K-blocks    Used Available"} Use% Mounted on\noverlay         ${fmt(total)}  ${fmt(used)}  ${fmt(total - used)}  ${Math.round((used / total) * 100)}% /\ntmpfs           ${fmt(64)}     0  ${fmt(64)}   0% /dev\n`);
};

const free: Command = (ctx) => {
  const total = ctx.m.kind === "linux" ? 2048 : 4096;
  const used = ctx.m.memoryMb();
  const h = opts(ctx.args).flags.has("h");
  const fmt = (mb: number) => (h ? `${(mb / 1024).toFixed(1)}Gi` : String(mb));
  return ok(`               total        used        free      shared  buff/cache   available\nMem:     ${fmt(total).padStart(11)} ${fmt(used).padStart(11)} ${fmt(total - used - 200).padStart(11)}          12         200 ${fmt(total - used).padStart(11)}\nSwap:              0           0           0\n`);
};

const ps: Command = (ctx) => {
  const procs: Array<[string, number, string]> = [["root", 1, "/sbin/init"], ["root", 87, "/usr/lib/systemd/systemd-journald"]];
  let pid = 400;
  for (const [n, s] of ctx.m.system.services) if (s.active) procs.push(["root", pid += 13, n === "ssh" ? "sshd: /usr/sbin/sshd -D" : `/usr/sbin/${n}`]);
  if (ctx.m.docker) for (const c of ctx.m.docker.containers.values()) if (c.status === "running") procs.push(["root", pid += 7, c.command]);
  procs.push([ctx.m.user, pid += 50, "tmux new -A -s main"], [ctx.sh.user, pid += 1, "-bash"], [ctx.sh.user, pid + 40, "ps aux"]);
  return ok(`USER         PID %CPU %MEM    VSZ   RSS TTY      STAT START   TIME COMMAND\n${procs.map(([u, p, c]) => `${u.padEnd(10)} ${String(p).padStart(5)}  0.0  0.3  10236  6120 ?        Ss   10:00   0:00 ${c}`).join("\n")}\n`);
};

const crontab: Command = (ctx) => {
  const { flags, values, rest } = opts(ctx.args, ["u"]);
  const user = values.u ?? ctx.sh.user;
  if (values.u && needsRoot(ctx)) return fail("must be privileged to use -u");
  const file = `/var/spool/cron/crontabs/${user}`;
  if (flags.has("l")) return ctx.m.fs.exists(file) ? ok(ctx.m.fs.read(file)) : fail(`no crontab for ${user}`);
  if (flags.has("r")) { if (ctx.m.fs.exists(file)) ctx.m.fs.remove(file); return ok(); }
  if (flags.has("e")) return ok("crontab -e opens an editor. Here, write the line to a file and run: crontab <file>\n");
  const src = rest[0];
  if (!src) return fail("usage: crontab [-u user] { -l | -r | file }");
  let text: string;
  if (src === "-") text = ctx.stdin;
  else { try { text = ctx.m.fs.read(ctx.abs(src), ctx.actor); } catch (e) { return fsFail("crontab", src, e); } }
  for (const l of lines(text)) {
    if (!l.trim() || l.trim().startsWith("#")) continue;
    if (l.trim().split(/\s+/).length < 6) return fail(`"-":${lines(text).indexOf(l) + 1}: bad minute\nerrors in crontab file, can't install.`);
  }
  ctx.m.fs.write(file, text.endsWith("\n") ? text : `${text}\n`, undefined, { mode: 0o600 });
  ctx.m.fs.chown(file, user, "crontab");
  return ok();
};

/** test / [ : file tests, string and integer comparisons, `!`. */
const test: Command = (ctx) => {
  let a = ctx.args.slice(1);
  if (ctx.args[0] === "[") {
    if (a[a.length - 1] !== "]") return fail("bash: [: missing `]'", 2);
    a = a.slice(0, -1);
  }
  let negate = false;
  if (a[0] === "!") { negate = true; a = a.slice(1); }
  const fileTest = (op: string, f: string) => {
    const n = ctx.m.fs.stat(ctx.abs(f));
    switch (op) {
      case "-e": return !!n;
      case "-f": return n?.type === "file";
      case "-d": return n?.type === "dir";
      case "-s": return !!n && n.content.length > 0;
      case "-r": return !!n && ctx.m.fs.allowed(n, ctx.actor, 4);
      case "-w": return !!n && ctx.m.fs.allowed(n, ctx.actor, 2);
      case "-x": return !!n && ctx.m.fs.allowed(n, ctx.actor, 1);
      default: return null;
    }
  };
  let result: boolean | null;
  if (a.length === 0) result = false;
  else if (a.length === 1) result = a[0] !== "";
  else if (a.length === 2) result = a[0] === "-z" ? a[1] === "" : a[0] === "-n" ? a[1] !== "" : fileTest(a[0], a[1]);
  else {
    const [x, op, y] = a;
    const nx = Number(x);
    const ny = Number(y);
    result = ({ "=": x === y, "==": x === y, "!=": x !== y, "-eq": nx === ny, "-ne": nx !== ny, "-lt": nx < ny, "-le": nx <= ny, "-gt": nx > ny, "-ge": nx >= ny } as Record<string, boolean>)[op] ?? null;
  }
  if (result === null) return fail(`bash: ${ctx.args[0]}: unknown operator`, 2);
  return { out: "", err: "", code: (result !== negate) ? 0 : 1 };
};

const history: Command = (ctx) => ok(joinLines(ctx.sh.history.map((h, i) => `${String(i + 1).padStart(5)}  ${h}`)));

const envCmd: Command = (ctx) => ok(joinLines(Object.entries(ctx.sh.env).map(([k, v]) => `${k}=${v}`)));
const exportCmd: Command = (ctx) => {
  for (const a of ctx.args.slice(1)) {
    const [k, ...v] = a.split("=");
    if (v.length) ctx.sh.env[k] = v.join("=");
  }
  return ok();
};
const unset: Command = (ctx) => { for (const k of ctx.args.slice(1)) delete ctx.sh.env[k]; return ok(); };

const which: Command = (ctx) => {
  const names = opts(ctx.args).rest;
  const found = names.filter((n) => ctx.m.commands[n]);
  return { out: joinLines(found.map((n) => `/usr/bin/${n}`)), err: "", code: found.length === names.length ? 0 : 1 };
};

const help: Command = (ctx) => ok(`This is the practice simulator. It understands common commands:\n${Object.keys(ctx.m.commands).sort().join(" ")}\nThe real lab is a full Ubuntu machine.\n`);

/** Full-screen and interactive programs: point to the Files panel and editor instead. */
const fullScreen = (name: string): Command => (ctx) => {
  if (name === "git" && (ctx.args[1] === "--version" || ctx.args[1] === "version")) return ok("git version 2.43.0\n");
  if ((name === "python3" || name === "python") && ctx.args[1] === "--version") return ok("Python 3.12.3\n");
  const target = ctx.args[1] ? ` ${ctx.args[1]}` : "";
  if (["nano", "vi", "vim", "less", "more"].includes(name)) return ok(`${name} needs a full-screen terminal, which the practice simulator does not have. Open${target || " the file"} from the Files panel to edit it.\n`);
  return ok(`${name} is available in the real lab. The practice simulator runs common shell commands only (type help).\n`);
};

export const LINUX_COMMANDS: Record<string, Command> = {
  ls, cd, pwd: (ctx) => ok(`${ctx.sh.cwd}\n`), cat, echo, mkdir, touch, rm, rmdir, cp, mv, chmod, chown, chgrp,
  grep, wc, head: headTail("head"), tail: headTail("tail"), sort, uniq,
  whoami, id, groups: groupsCmd, useradd, adduser, usermod, groupadd, userdel, passwd,
  systemctl, service, apt, "apt-get": apt, curl, uname, df, free, ps, crontab, test, "[": test,
  hostname: (ctx) => ok(`${ctx.m.hostname}\n`),
  date: () => ok(`${new Date(mockNow()).toUTCString()}\n`),
  uptime: () => ok(" 10:42:07 up 42 min,  1 user,  load average: 0.08, 0.05, 0.01\n"),
  clear: () => ok("\x1b[2J\x1b[3J\x1b[H"),
  history, env: envCmd, printenv: envCmd, export: exportCmd, unset, which, help,
  true: () => ok(), false: () => ({ out: "", err: "", code: 1 }), sleep: () => ok(),
  basename: (ctx) => ok(`${basename(ctx.args[1] ?? "")}\n`), dirname: (ctx) => ok(`${dirname(ctx.args[1] ?? "")}\n`),
  nano: fullScreen("nano"), vi: fullScreen("vi"), vim: fullScreen("vim"), less: fullScreen("less"), more: fullScreen("more"),
  top: fullScreen("top"), htop: fullScreen("htop"), man: fullScreen("man"), git: fullScreen("git"), python3: fullScreen("python3"),
  python: fullScreen("python"), ssh: fullScreen("ssh"), tmux: fullScreen("tmux"),
};
