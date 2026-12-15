/**
 * ANSI colour codes in notebook text (tracebacks, coloured logs, tqdm), as Jupyter shows them: SGR colours, bold
 * and underline become styled spans; other escape sequences (cursor moves, erase) are dropped. Text is returned as
 * plain strings for React to render, never as HTML.
 */

export type AnsiColor = "black" | "red" | "green" | "yellow" | "blue" | "magenta" | "cyan" | "white";
export interface AnsiSpan {
  text: string;
  fg?: AnsiColor;
  bg?: AnsiColor;
  bold?: boolean;
  underline?: boolean;
}

const COLORS: AnsiColor[] = ["black", "red", "green", "yellow", "blue", "magenta", "cyan", "white"];
const ESCAPE = /\x1b\[([0-9;?]*)([A-Za-z])|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[()][A-Za-z0-9]|\x1b[=>]/g;

type Style = Omit<AnsiSpan, "text">;

function applySgr(style: Style, params: string): Style {
  const codes = params === "" ? [0] : params.split(";").map((p) => (p === "" ? 0 : Number(p)));
  let s = { ...style };
  for (let i = 0; i < codes.length; i++) {
    const n = codes[i];
    if (n === 0) s = {};
    else if (n === 1) s.bold = true;
    else if (n === 22) s.bold = false;
    else if (n === 4) s.underline = true;
    else if (n === 24) s.underline = false;
    else if (n >= 30 && n <= 37) s.fg = COLORS[n - 30];
    else if (n >= 90 && n <= 97) s.fg = COLORS[n - 90];
    else if (n === 39) s.fg = undefined;
    else if (n >= 40 && n <= 47) s.bg = COLORS[n - 40];
    else if (n >= 100 && n <= 107) s.bg = COLORS[n - 100];
    else if (n === 49) s.bg = undefined;
    else if (n === 38 || n === 48) {
      // 256-colour and true colour: the lab shows them in the nearest basic colour, or not at all
      const key = n === 38 ? "fg" : "bg";
      if (codes[i + 1] === 5) { const c = codes[i + 2]; s[key] = c !== undefined && c < 16 ? COLORS[c % 8] : undefined; i += 2; }
      else if (codes[i + 1] === 2) { s[key] = undefined; i += 4; }
    }
  }
  return s;
}

const clean = (s: Style): Style => Object.fromEntries(Object.entries(s).filter(([, v]) => v !== undefined && v !== false)) as Style;

export function parseAnsi(text: string): AnsiSpan[] {
  const out: AnsiSpan[] = [];
  let style: Style = {};
  let last = 0;
  const same = (a: Style, b: Style) => a.fg === b.fg && a.bg === b.bg && !!a.bold === !!b.bold && !!a.underline === !!b.underline;
  const push = (t: string) => {
    if (!t) return;
    const prev = out[out.length - 1];
    if (prev && same(prev, style)) prev.text += t;
    else out.push({ text: t, ...clean(style) });
  };
  for (const m of text.matchAll(ESCAPE)) {
    push(text.slice(last, m.index));
    if (m[2] === "m") style = applySgr(style, m[1]);
    last = m.index! + m[0].length;
  }
  push(text.slice(last));
  return out;
}

/** Text with every escape sequence removed (for copying and for length limits). */
export const stripAnsi = (text: string): string => text.replace(ESCAPE, "");
