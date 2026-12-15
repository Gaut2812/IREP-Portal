/**
 * What a notebook output shows (plan §5.3, decision D6): which MIME type of a bundle, how a traceback folds, and
 * where long text is cut. Pure functions; the components in `components/notebook/` draw the result.
 */
import { stripAnsi } from "./ansi";
import type { MimeBundle } from "./nbformat";

/** Shown, best first. `text/plain` is the fallback every kernel sends. */
export const SHOWN_MIME = [
  "image/png", "image/jpeg", "image/gif", "image/svg+xml", "text/html", "text/markdown", "text/latex", "application/json", "text/plain",
] as const;
export type ShownMime = (typeof SHOWN_MIME)[number];

/**
 * Outputs that only work with their JavaScript (widgets, Plotly, Bokeh, Vega): never run (D6). Their `text/html`
 * is a script loader and their `text/plain` a placeholder, so the lab shows a note instead.
 */
const INTERACTIVE = /^(?:application\/(?:javascript|vnd\.jupyter\.widget-view\+json|vnd\.plotly\.v1\+json|vnd\.bokehjs_exec\.v0\+json|vnd\.bokehjs_load\.v0\+json|vnd\.vegalite\.v\d\+json|vnd\.vega\.v\d\+json|vnd\.holoviews_exec\.v0\+json))$/;

export type Choice = { mime: ShownMime; value: string } | { mime: "not-shown"; types: string[] };

/**
 * HTML that is only readable with its own stylesheet, which D6 drops: scikit-learn's estimator diagram hides a
 * "please trust the notebook" notice and a text copy behind CSS, so without it the cell shows both. Its `text/plain`
 * is the same pipeline, readable.
 */
const NEEDS_OWN_CSS = /class="sk-top-container"|class="sk-text-repr-fallback"/;

const asText = (v: unknown): string | undefined => (typeof v === "string" ? v : Array.isArray(v) && v.every((x) => typeof x === "string") ? v.join("") : undefined);

export function chooseMime(data: MimeBundle): Choice | null {
  const types = Object.keys(data);
  if (types.some((t) => INTERACTIVE.test(t))) return { mime: "not-shown", types: types.filter((t) => INTERACTIVE.test(t)) };
  for (const mime of SHOWN_MIME) {
    if (!(mime in data)) continue;
    if (mime === "application/json") return { mime, value: JSON.stringify(data[mime], null, 2) };
    const v = asText(data[mime]);
    if (v === undefined) continue;
    if (mime === "text/html" && NEEDS_OWN_CSS.test(v) && asText(data["text/plain"]) !== undefined) continue;
    return { mime, value: v };
  }
  return types.length ? { mime: "not-shown", types } : null;
}

/** Lines shown before "Show all" (plan §5.3). */
export const MAX_LINES = 2000;

export function cutLines(text: string, max = MAX_LINES): { text: string; hidden: number } {
  let i = -1;
  for (let n = 0; n < max; n++) {
    i = text.indexOf("\n", i + 1);
    if (i < 0) return { text, hidden: 0 };
  }
  const rest = text.slice(i + 1);
  if (!rest) return { text, hidden: 0 };
  return { text: text.slice(0, i + 1), hidden: rest.split("\n").length - (rest.endsWith("\n") ? 1 : 0) };
}

/**
 * A traceback folded to what a student needs: the last frame of their code and the error line. ipykernel sends one
 * entry per frame (several lines each); the last entry is "ErrorName: message".
 */
export function foldTraceback(traceback: string[]): { short: string[]; folded: boolean } {
  const entries = traceback.filter((t) => stripAnsi(t).trim() !== "" && !/^-+$/.test(stripAnsi(t).trim()));
  if (entries.length <= 3) return { short: traceback, folded: false };
  const frames = entries.slice(0, -1);
  const lastFrame = [...frames].reverse().find((t) => /File "|Cell In\[|line \d+/.test(stripAnsi(t))) ?? frames[frames.length - 1];
  return { short: [lastFrame, entries[entries.length - 1]], folded: true };
}

/** A notebook attachment (`![](attachment:plot.png)` in Markdown) as a data URL, if it is an image. */
export function attachmentUrl(attachments: unknown, name: string): string | undefined {
  if (!attachments || typeof attachments !== "object") return undefined;
  const bundle = (attachments as Record<string, MimeBundle>)[name];
  if (!bundle) return undefined;
  for (const mime of ["image/png", "image/jpeg", "image/gif"]) {
    const v = asText(bundle[mime]);
    if (v) return `data:${mime};base64,${v.replace(/\s/g, "")}`;
  }
  return undefined;
}
