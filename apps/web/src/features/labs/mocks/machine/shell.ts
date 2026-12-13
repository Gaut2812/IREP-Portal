/**
 * Bash-like command interpreter for the mock machine: quotes, $VAR/${VAR}/$?/$1.., ~, globs, pipes,
 * `;` `&&` `||`, redirects (`>` `>>` `<` `2>` `2>&1`), `VAR=value`, sudo (one command or `sudo -i`), and scripts
 * (`bash f`, `./f`) with arguments and `set -e`. No loops or functions: the real lab has full bash.
 */
import { sudoAllows, sudoList, sudoRules } from "./commands-extra";
import { type Actor, FsError, normalize } from "./fs";
import type { MockMachine } from "./machine";

export interface ShellState {
  user: string;               // effective user of this shell
  cwd: string;
  oldPwd?: string;
  env: Record<string, string>;
  history: string[];
  lastCode: number;
  userStack: string[];        // `sudo -i` pushes; `exit` pops
  positional: string[];       // $1.. inside scripts
  scriptDepth: number;        // > 0 while a script or `bash -c` runs: `exit` ends it instead of printing the lab hint
  exiting?: number;           // set by `exit N` inside a script; stops the rest of it
}

export interface Result { out: string; err: string; code: number }

export interface Ctx {
  m: MockMachine;
  sh: ShellState;
  args: string[];             // args[0] is the command name
  stdin: string;
  tty: boolean;               // stdout goes to the terminal (colour allowed)
  actor: Actor;
  abs: (p: string) => string; // resolve against cwd and ~
}

export type Command = (ctx: Ctx) => Result;

export const ok = (out = ""): Result => ({ out, err: "", code: 0 });
export const fail = (err: string, code = 1): Result => ({ out: "", err: err.endsWith("\n") ? err : `${err}\n`, code });

/** Turns an FsError into the message coreutils prints: `<cmd>: <what>: <reason>`. */
export function fsFail(cmd: string, what: string, e: unknown, code = 1): Result {
  if (e instanceof FsError) return fail(`${cmd}: ${what}: ${e.message}`, code);
  throw e;
}

export function newShell(m: MockMachine, user = m.user): ShellState {
  const home = m.homeOf(user);
  return {
    user, cwd: home, env: { HOME: home, USER: user, SHELL: "/bin/bash", PATH: "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin", TERM: "xterm-256color", LANG: "C.UTF-8" },
    history: [], lastCode: 0, userStack: [], positional: [], scriptDepth: 0,
  };
}

// ---------------------------------------------------------------- tokenizer

type Token = { t: "word"; v: string; glob: boolean } | { t: "op"; v: string };

class ParseError extends Error {}

/** Runs `$(...)`; the syntax pre-check passes a stub so nothing runs twice. */
type Subst = (command: string) => string;
const NO_SUBST: Subst = () => "";

/** Index of the `)` closing the `$(` whose `(` is at `open`, skipping quotes and nested parentheses; -1 if none. */
function closingParen(line: string, open: number): number {
  let depth = 0;
  let quote: string | null = null;
  for (let i = open; i < line.length; i++) {
    const c = line[i];
    if (quote) { if (c === "\\" && quote === '"') i += 1; else if (c === quote) quote = null; continue; }
    if (c === "\\") { i += 1; continue; }
    if (c === "'" || c === '"') quote = c;
    else if (c === "(") depth += 1;
    else if (c === ")" && --depth === 0) return i;
  }
  return -1;
}

function tokenize(line: string, sh: ShellState, home: string, subst: Subst = NO_SUBST): Token[] {
  const out: Token[] = [];
  let i = 0;
  const vars = (name: string): string => {
    if (name === "?") return String(sh.lastCode);
    if (name === "#") return String(sh.positional.length);
    if (name === "@" || name === "*") return sh.positional.join(" ");
    if (/^\d$/.test(name)) return name === "0" ? "bash" : sh.positional[Number(name) - 1] ?? "";
    return sh.env[name] ?? "";
  };
  const readVar = (quoted = false): string => {
    i += 1;                                   // skip $
    if (line[i] === "(") {
      const end = closingParen(line, i);
      if (end < 0) throw new ParseError("unexpected EOF while looking for matching `)'");
      const result = subst(line.slice(i + 1, end)).replace(/\n+$/, "");
      i = end + 1;
      return quoted ? result : result.replace(/\s*\n\s*/g, " ");
    }
    if (line[i] === "{") {
      const end = line.indexOf("}", i);
      if (end < 0) throw new ParseError("bad substitution");
      const name = line.slice(i + 1, end);
      i = end + 1;
      return vars(name);
    }
    const m = /^([A-Za-z_][A-Za-z0-9_]*|[?#@*0-9])/.exec(line.slice(i));
    if (!m) return "$";
    i += m[0].length;
    return vars(m[0]);
  };

  while (i < line.length) {
    const c = line[i];
    if (c === " " || c === "\t") { i += 1; continue; }
    if (c === "#") break;                     // comment
    const two = line.slice(i, i + 2);
    const four = line.slice(i, i + 4);
    if (four === "2>&1") { out.push({ t: "op", v: "2>&1" }); i += 4; continue; }
    if (two === "&&" || two === "||" || two === ">>" || two === "2>") { out.push({ t: "op", v: two }); i += 2; continue; }
    if (c === ";" || c === "|" || c === ">" || c === "<") { out.push({ t: "op", v: c }); i += 1; continue; }
    if (c === "&") throw new ParseError("background jobs (&) are not supported in the practice simulator");

    let word = "";
    let glob = false;
    let quotedAny = false;
    if (c === "~" && (line[i + 1] === undefined || line[i + 1] === "/" || line[i + 1] === " ")) { word = home; i += 1; }
    while (i < line.length && !" \t;|&<>".includes(line[i])) {
      const ch = line[i];
      if (ch === "'") {
        const end = line.indexOf("'", i + 1);
        if (end < 0) throw new ParseError("unexpected EOF while looking for matching `''");
        word += line.slice(i + 1, end);
        i = end + 1;
        quotedAny = true;
      } else if (ch === '"') {
        i += 1;
        quotedAny = true;
        while (i < line.length && line[i] !== '"') {
          if (line[i] === "\\" && '"\\$`'.includes(line[i + 1] ?? "")) { word += line[i + 1]; i += 2; }
          else if (line[i] === "$") word += readVar(true);
          else { word += line[i]; i += 1; }
        }
        if (line[i] !== '"') throw new ParseError("unexpected EOF while looking for matching `\"'");
        i += 1;
      } else if (ch === "\\") {
        word += line[i + 1] ?? "";
        i += 2;
      } else if (ch === "$") {
        word += readVar();
      } else {
        if (ch === "*" || ch === "?") glob = true;
        word += ch;
        i += 1;
      }
    }
    out.push({ t: "word", v: word, glob: glob && !quotedAny });
    if (!word && !quotedAny) out.pop();       // empty unquoted expansion disappears
  }
  return out;
}

// ---------------------------------------------------------------- parser

interface SimpleCmd { words: Array<{ v: string; glob: boolean }>; redirects: Array<{ op: string; target: string }> }
interface Pipeline { cmds: SimpleCmd[]; next?: ";" | "&&" | "||" }

function parse(tokens: Token[]): Pipeline[] {
  const list: Pipeline[] = [];
  let pipeline: Pipeline = { cmds: [] };
  let cmd: SimpleCmd = { words: [], redirects: [] };
  const endCmd = (op: string) => {
    if (!cmd.words.length && !cmd.redirects.length) throw new ParseError(`syntax error near unexpected token \`${op}'`);
    pipeline.cmds.push(cmd);
    cmd = { words: [], redirects: [] };
  };
  for (let k = 0; k < tokens.length; k++) {
    const tok = tokens[k];
    if (tok.t === "word") { cmd.words.push({ v: tok.v, glob: tok.glob }); continue; }
    if (tok.v === "2>&1") { cmd.redirects.push({ op: "2>&1", target: "" }); continue; }
    if (tok.v === ">" || tok.v === ">>" || tok.v === "<" || tok.v === "2>") {
      const target = tokens[k + 1];
      if (!target || target.t !== "word") throw new ParseError(`syntax error near unexpected token \`${target ? target.v : "newline"}'`);
      cmd.redirects.push({ op: tok.v, target: target.v });
      k += 1;
      continue;
    }
    if (tok.v === "|") { endCmd("|"); continue; }
    endCmd(tok.v);
    pipeline.next = tok.v as Pipeline["next"];
    list.push(pipeline);
    pipeline = { cmds: [] };
  }
  if (cmd.words.length || cmd.redirects.length) pipeline.cmds.push(cmd);
  else if (pipeline.cmds.length) throw new ParseError("syntax error near unexpected token `newline'");
  if (pipeline.cmds.length) list.push(pipeline);
  return list;
}

// ---------------------------------------------------------------- execution

function expandGlob(m: MockMachine, sh: ShellState, word: string, actor: Actor): string[] {
  const abs = normalize(sh.cwd, word, sh.env.HOME);
  const dir = abs.slice(0, abs.lastIndexOf("/")) || "/";
  const pattern = abs.slice(abs.lastIndexOf("/") + 1);
  const re = new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".")}$`);
  let names: string[];
  try { names = m.fs.list(dir, actor); } catch { return [word]; }
  const hits = names.filter((n) => re.test(n) && (pattern.startsWith(".") || !n.startsWith(".")));
  if (!hits.length) return [word];
  const prefix = word.includes("/") ? word.slice(0, word.lastIndexOf("/") + 1) : "";
  return hits.map((n) => prefix + n);
}

/**
 * Splits a line at top-level `;`, `&&` and `||` (outside quotes), so each part is expanded only when it runs:
 * `X=1; echo $X` prints 1, as in bash.
 */
function splitList(line: string): Array<{ text: string; next?: Pipeline["next"] }> {
  const parts: Array<{ text: string; next?: Pipeline["next"] }> = [];
  let start = 0;
  let end = line.length;
  let quote: string | null = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) { if (c === "\\" && quote === '"') i += 1; else if (c === quote) quote = null; continue; }
    if (c === "\\") { i += 1; continue; }
    if (c === "'" || c === '"') { quote = c; continue; }
    if (c === "$" && line[i + 1] === "(") { const end = closingParen(line, i + 1); if (end > 0) { i = end; continue; } }
    if (c === "#" && (i === 0 || " \t;|&".includes(line[i - 1]))) { end = i; break; }
    const two = line.slice(i, i + 2);
    const op = two === "&&" || two === "||" ? two : c === ";" ? ";" : null;
    if (!op) continue;
    parts.push({ text: line.slice(start, i), next: op as Pipeline["next"] });
    i += op.length - 1;
    start = i + 1;
  }
  parts.push({ text: line.slice(start, end) });
  return parts.filter((p) => p.text.trim() || p.next);
}

/** Runs one command line and returns what the terminal shows. */
export function execLine(m: MockMachine, sh: ShellState, line: string): Result {
  let segments: ReturnType<typeof splitList>;
  try {
    parse(tokenize(line, sh, sh.env.HOME));   // syntax errors stop the whole line before anything runs
    segments = splitList(line);
  } catch (e) {
    if (e instanceof ParseError) { sh.lastCode = 2; return fail(`bash: ${e.message}`, 2); }
    throw e;
  }
  let out = "";
  let err = "";
  let code = sh.lastCode;
  let skip = false;
  for (const seg of segments) {
    if (sh.exiting !== undefined) break;
    if (!skip) {
      let pipelines: Pipeline[];
      const subst: Subst = (command) => {
        const sub: ShellState = { ...sh, env: { ...sh.env }, history: [], userStack: [...sh.userStack], scriptDepth: sh.scriptDepth + 1 };
        const r = execLine(m, sub, command);
        if (r.err) err += r.err;
        return r.out;
      };
      try { pipelines = parse(tokenize(seg.text, sh, sh.env.HOME, subst)); }
      catch (e) {
        if (e instanceof ParseError) { sh.lastCode = 2; return { out, err: `${err}bash: ${e.message}\n`, code: 2 }; }
        throw e;
      }
      for (const p of pipelines) {
        const r = runPipeline(m, sh, p);
        out += r.out;
        err += r.err;
        code = r.code;
        sh.lastCode = code;
      }
    }
    skip = (seg.next === "&&" && code !== 0) || (seg.next === "||" && code === 0);
  }
  return { out, err, code };
}

function runPipeline(m: MockMachine, sh: ShellState, p: Pipeline): Result {
  let stdin = "";
  let err = "";
  let last: Result = ok();
  p.cmds.forEach((cmd, idx) => {
    const isLast = idx === p.cmds.length - 1;
    last = runSimple(m, sh, cmd, stdin, isLast);
    err += last.err;
    stdin = last.out;
  });
  return { out: last.out, err, code: last.code };
}

function runSimple(m: MockMachine, sh: ShellState, cmd: SimpleCmd, stdin: string, isLast: boolean): Result {
  const actor = m.system.actor(sh.user);
  let args = cmd.words.flatMap((w) => (w.glob ? expandGlob(m, sh, w.v, actor) : [w.v]));

  // VAR=value (alone) sets a shell variable; VAR=value cmd is accepted and the assignment ignored.
  while (args.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(args[0])) {
    if (args.length === 1) {
      const [k, ...v] = args[0].split("=");
      sh.env[k] = v.join("=");
    }
    args = args.slice(1);
  }

  let input = stdin;
  for (const r of cmd.redirects) {
    if (r.op !== "<") continue;
    const path = normalize(sh.cwd, r.target, sh.env.HOME);
    if (path === "/dev/null") { input = ""; continue; }
    try { input = m.fs.read(path, actor); } catch (e) { return fsFail("bash", r.target, e); }
  }

  const outRedirect = cmd.redirects.filter((r) => r.op === ">" || r.op === ">>").pop();
  const errToNull = cmd.redirects.some((r) => r.op === "2>" && r.target === "/dev/null");
  const errToOut = cmd.redirects.some((r) => r.op === "2>&1");

  // Bash opens `>` targets before running the command.
  if (outRedirect) {
    const path = normalize(sh.cwd, outRedirect.target, sh.env.HOME);
    if (path !== "/dev/null") {
      try {
        if (outRedirect.op === ">" || !m.fs.exists(path)) m.fs.write(path, "", actor, { append: outRedirect.op === ">>" });
      } catch (e) { return fsFail("bash", outRedirect.target, e); }
    }
  }

  let r: Result = args.length ? dispatch(m, sh, args, input, isLast && !outRedirect, actor) : ok();

  if (errToOut) r = { ...r, out: r.out + r.err, err: "" };
  if (errToNull) r = { ...r, err: "" };
  if (outRedirect) {
    const path = normalize(sh.cwd, outRedirect.target, sh.env.HOME);
    if (path !== "/dev/null") {
      try { m.fs.write(path, r.out, actor, { append: true }); } catch (e) { return fsFail("bash", outRedirect.target, e); }
    }
    r = { ...r, out: "" };
  }
  return r;
}

function dispatch(m: MockMachine, sh: ShellState, args: string[], stdin: string, tty: boolean, actor: Actor): Result {
  const name = args[0];

  if (name === "sudo") return sudo(m, sh, args, stdin, tty);
  if (name === "exit" || name === "logout") {
    const n = args[1] === undefined ? sh.lastCode : Number(args[1]) & 255;
    if (Number.isNaN(n)) return fail(`bash: exit: ${args[1]}: numeric argument required`, 2);
    if (sh.scriptDepth > 0) { sh.exiting = n; return { out: "", err: "", code: n }; }
    const prev = sh.userStack.pop();
    if (prev) {
      sh.user = prev;
      sh.env.USER = prev;
      sh.env.HOME = m.homeOf(prev);
      return ok("logout\n");
    }
    return ok("To end the lab, use Stop in the lab bar. Your home folder is saved.\n");
  }
  if (name === "bash" || name === "sh") {
    if (args.length < 2) return ok("This terminal already runs bash.\n");
    if (args[1] === "-c") return args[2] ? inScript(sh, () => execLine(m, sh, args[2])) : fail("bash: -c: option requires an argument", 2);
    return runScript(m, sh, args[1], args.slice(2), false);
  }
  if (name.includes("/")) return runScript(m, sh, name, args.slice(1), true);

  const command = m.commands[name];
  if (!command) return fail(`bash: ${name}: command not found`, 127);
  return command({ m, sh, args, stdin, tty, actor, abs: (p) => normalize(sh.cwd, p, sh.env.HOME) });
}

function sudo(m: MockMachine, sh: ShellState, args: string[], stdin: string, tty: boolean): Result {
  const rest = args.slice(1);
  if (rest[0] === "-l") {
    const u = rest.indexOf("-U");
    return sudoList(m, sh.user, u >= 0 ? rest[u + 1] : undefined);
  }
  const full = sh.user === "root" || m.system.inGroup(sh.user, "sudo");
  if (!full && !(rest.length && sudoAllows(m, sh.user, rest))) {
    if (!sudoRules(m, sh.user).length) return fail(`${sh.user} is not in the sudoers file.`);
    return fail(`Sorry, user ${sh.user} is not allowed to execute '${rest.join(" ")}' as root on ${m.hostname}.`);
  }
  if (!rest.length) return fail("usage: sudo -l [-U user] | sudo -i | sudo command", 1);
  if (rest[0] === "-i" || rest[0] === "-s" || (rest[0] === "su" && rest.length <= 2)) {
    sh.userStack.push(sh.user);
    sh.user = "root";
    sh.env.USER = "root";
    sh.env.HOME = "/root";
    if (rest[0] === "-i" || rest[1] === "-") { sh.oldPwd = sh.cwd; sh.cwd = "/root"; }
    return ok();
  }
  const prevUser = sh.user;
  sh.user = "root";
  try {
    return dispatch(m, sh, rest, stdin, tty, m.system.actor("root"));
  } finally {
    sh.user = prevUser;
  }
}

function runScript(m: MockMachine, sh: ShellState, path: string, params: string[], needsExec: boolean): Result {
  const abs = normalize(sh.cwd, path, sh.env.HOME);
  const actor = m.system.actor(sh.user);
  const node = m.fs.stat(abs);
  if (!node) return fail(`bash: ${path}: No such file or directory`, 127);
  if (node.type === "dir") return fail(`bash: ${path}: Is a directory`, 126);
  if (needsExec && !m.fs.allowed(node, actor, 1)) return fail(`bash: ${path}: Permission denied`, 126);
  let text: string;
  try { text = m.fs.read(abs, actor); } catch (e) { return fsFail("bash", path, e, 126); }
  return inScript(sh, () => runScriptText(m, sh, text, params));
}

/** Runs `fn` as a script: `exit N` inside ends it with N and does not end the caller. */
function inScript(sh: ShellState, fn: () => Result): Result {
  sh.scriptDepth += 1;
  try {
    const r = fn();
    if (sh.exiting !== undefined) return { ...r, code: sh.exiting };
    return r;
  } finally {
    sh.scriptDepth -= 1;
    sh.exiting = undefined;
  }
}

function runScriptText(m: MockMachine, sh: ShellState, text: string, params: string[]): Result {
  const saved = sh.positional;
  sh.positional = params;
  let out = "";
  let err = "";
  let code = 0;
  let errexit = false;
  try {
    for (const raw of text.split("\n")) {
      const line = raw.trim();
      if (!line || line.startsWith("#")) continue;
      if (/^set\s+-e\b/.test(line)) { errexit = true; continue; }
      if (/^(for|while|if|until|case|function)\b|\(\)\s*\{/.test(line)) {
        err += `bash: line: ${line.split(/\s/)[0]}: loops, conditions and functions run only in the real lab\n`;
        code = 2;
        break;
      }
      const r = execLine(m, sh, line);
      out += r.out;
      err += r.err;
      code = r.code;
      if (sh.exiting !== undefined || (errexit && code !== 0)) break;
    }
  } finally {
    sh.positional = saved;
  }
  return { out, err, code };
}
