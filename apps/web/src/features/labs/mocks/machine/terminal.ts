/**
 * Line discipline for a mock terminal: turns keystrokes from xterm into output bytes. Prompt, echo, cursor
 * left/right, backspace, history (up/down), Tab completion, Ctrl+C, Ctrl+L, Ctrl+U, Ctrl+A/E, paste of
 * several lines. MockTransport (step 3) feeds it the bytes a real terminal socket would carry.
 *
 * Never log what passes through here (plan v1.5 §7: no terminal data in logs or analytics).
 */
import { basename, dirname, normalize } from "./fs";
import type { MockMachine } from "./machine";
import { execLine, newShell, type ShellState } from "./shell";

const PROMPT_USER = "\x1b[01;32m";
const PROMPT_PATH = "\x1b[01;34m";
const RESET = "\x1b[0m";

export class TerminalSession {
  readonly sh: ShellState;
  private line = "";
  private cursor = 0;
  private historyIndex: number | null = null;
  private draft = "";
  private escape = "";

  constructor(readonly m: MockMachine, user = m.user) {
    this.sh = newShell(m, user);
  }

  /** What the terminal shows when it opens. */
  banner(): string {
    const os = this.m.kind === "linux" ? "Ubuntu 24.04.1 LTS" : "Ubuntu 24.04.1 LTS with Docker and k3s";
    return crlf(`Welcome to ${os} (IREP practice lab)\n\nType help to see the commands this simulator understands.\n\n`) + this.prompt();
  }

  prompt(): string {
    const home = this.sh.env.HOME;
    const shown = this.sh.cwd === home ? "~" : this.sh.cwd.startsWith(`${home}/`) ? `~${this.sh.cwd.slice(home.length)}` : this.sh.cwd;
    const mark = this.sh.user === "root" ? "#" : "$";
    return `${PROMPT_USER}${this.sh.user}@${this.m.hostname}${RESET}:${PROMPT_PATH}${shown}${RESET}${mark} `;
  }

  /** Feed bytes typed or pasted into the terminal; returns the bytes to write back. */
  input(data: string): string {
    let out = "";
    for (const ch of data) {
      if (this.escape) {
        this.escape += ch;
        if (/^\x1b\[[0-9;]*[A-Za-z~]$/.test(this.escape) || this.escape.length > 8) { out += this.handleEscape(this.escape); this.escape = ""; }
        continue;
      }
      switch (ch) {
        case "\x1b": this.escape = ch; break;
        case "\r": case "\n": out += this.enter(); break;
        case "\x7f": case "\b": out += this.backspace(); break;
        case "\x03": out += `^C\r\n${this.reset()}${this.prompt()}`; break;                   // Ctrl+C
        case "\x0c": out += `\x1b[2J\x1b[3J\x1b[H${this.prompt()}${this.line}${this.moveBack(this.line.length - this.cursor)}`; break; // Ctrl+L
        case "\x15": out += this.replaceLine(""); break;                                       // Ctrl+U
        case "\x01": out += this.moveBack(this.cursor); this.cursor = 0; break;                // Ctrl+A
        case "\x05": out += this.line.slice(this.cursor); this.cursor = this.line.length; break; // Ctrl+E
        case "\x04": if (!this.line) out += "\r\nTo end the lab, use Stop in the lab bar.\r\n" + this.prompt(); break; // Ctrl+D
        case "\t": out += this.complete(); break;
        default:
          if (ch >= " ") out += this.insert(ch);
      }
    }
    return out;
  }

  private reset(): string {
    this.line = "";
    this.cursor = 0;
    this.historyIndex = null;
    return "";
  }

  private insert(ch: string): string {
    const tail = this.line.slice(this.cursor);
    this.line = this.line.slice(0, this.cursor) + ch + tail;
    this.cursor += ch.length;
    return ch + tail + this.moveBack(tail.length);
  }

  private backspace(): string {
    if (!this.cursor) return "";
    const tail = this.line.slice(this.cursor);
    this.line = this.line.slice(0, this.cursor - 1) + tail;
    this.cursor -= 1;
    return `\b${tail} ${this.moveBack(tail.length + 1)}`;
  }

  private moveBack(n: number): string {
    return n > 0 ? `\x1b[${n}D` : "";
  }

  private replaceLine(text: string): string {
    const erase = this.moveBack(this.cursor) + "\x1b[K";
    this.line = text;
    this.cursor = text.length;
    return erase + text;
  }

  private handleEscape(seq: string): string {
    switch (seq) {
      case "\x1b[A": {                                         // up
        if (!this.sh.history.length) return "";
        if (this.historyIndex === null) { this.draft = this.line; this.historyIndex = this.sh.history.length; }
        if (this.historyIndex === 0) return "";
        this.historyIndex -= 1;
        return this.replaceLine(this.sh.history[this.historyIndex]);
      }
      case "\x1b[B": {                                         // down
        if (this.historyIndex === null) return "";
        this.historyIndex += 1;
        if (this.historyIndex >= this.sh.history.length) { this.historyIndex = null; return this.replaceLine(this.draft); }
        return this.replaceLine(this.sh.history[this.historyIndex]);
      }
      case "\x1b[C": if (this.cursor < this.line.length) { this.cursor += 1; return "\x1b[C"; } return "";
      case "\x1b[D": if (this.cursor > 0) { this.cursor -= 1; return "\x1b[D"; } return "";
      case "\x1b[H": case "\x1b[1~": { const b = this.moveBack(this.cursor); this.cursor = 0; return b; }
      case "\x1b[F": case "\x1b[4~": { const rest = this.line.slice(this.cursor); this.cursor = this.line.length; return rest; }
      default: return "";                                       // bracketed paste markers and others are ignored
    }
  }

  private enter(): string {
    const cmd = this.line;
    this.reset();
    let out = "\r\n";
    if (cmd.trim()) {
      this.sh.history.push(cmd);
      if (this.sh.history.length > 500) this.sh.history.shift();
      const r = execLine(this.m, this.sh, cmd);
      out += crlf(r.out + r.err);
    }
    return out + this.prompt();
  }

  /** Tab: commands for the first word, paths after it. One match completes; several are listed. */
  private complete(): string {
    if (this.cursor !== this.line.length) return "";
    const words = this.line.split(/\s+/);
    const word = words[words.length - 1] ?? "";
    const first = words.length === 1;
    let candidates: string[];
    let shownPrefix = word;
    if (first && !word.includes("/")) {
      candidates = Object.keys(this.m.commands).filter((c) => c.startsWith(word)).sort();
    } else {
      const abs = normalize(this.sh.cwd, word.endsWith("/") ? `${word}x` : word || "x", this.sh.env.HOME);
      const dir = word.endsWith("/") || !word ? (word ? dirname(abs) : this.sh.cwd) : dirname(abs);
      const partial = word.endsWith("/") || !word ? "" : basename(abs);
      shownPrefix = partial;
      let names: string[] = [];
      try { names = this.m.fs.list(dir, this.m.system.actor(this.sh.user)); } catch { names = []; }
      candidates = names.filter((n) => n.startsWith(partial) && (partial.startsWith(".") || !n.startsWith(".")))
        .map((n) => (this.m.fs.isDir(`${dir === "/" ? "" : dir}/${n}`) ? `${n}/` : n));
    }
    if (!candidates.length) return "\x07";
    if (candidates.length === 1) {
      const c = candidates[0];
      const add = c.slice(shownPrefix.length) + (c.endsWith("/") ? "" : " ");
      return this.insert(add);
    }
    const common = candidates.reduce((a, b) => { let i = 0; while (i < a.length && a[i] === b[i]) i++; return a.slice(0, i); });
    if (common.length > shownPrefix.length) return this.insert(common.slice(shownPrefix.length));
    return `\r\n${candidates.join("  ")}\r\n${this.prompt()}${this.line}`;
  }
}

export const crlf = (s: string) => s.replace(/\r?\n/g, "\r\n");
