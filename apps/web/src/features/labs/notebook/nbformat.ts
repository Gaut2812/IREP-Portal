/**
 * Jupyter notebooks (nbformat 4) for the AI Notebook lab (docs/labs/AI_NOTEBOOK_AND_CLOUD_LABS_PLAN.md, step N2).
 *
 * `parseNotebook` turns an .ipynb file into a `Nb` the editor works on: multi-line fields joined into one string,
 * every cell with an id. `serializeNotebook` writes it back the way Jupyter does (nbformat's writer: keys sorted,
 * one-space indent, multi-line text as a list of lines, a final newline), so a notebook saved here and opened in
 * JupyterLab, Colab or Kaggle is unchanged except for what the student edited:
 *
 * - every key the editor does not know (notebook, cell and output metadata, Colab's and Kaggle's own fields,
 *   attachments, unknown output types) is kept as it was;
 * - a cell id that was not in the file is used only inside the editor and is not written for notebooks older than
 *   4.5, where ids do not exist.
 */

export type MimeBundle = Record<string, unknown>;
type Extra = Record<string, unknown>;

export type NbOutput =
  | { output_type: "stream"; name: "stdout" | "stderr"; text: string; extra?: Extra }
  | { output_type: "display_data"; data: MimeBundle; metadata: Record<string, unknown>; extra?: Extra }
  | { output_type: "execute_result"; data: MimeBundle; metadata: Record<string, unknown>; execution_count: number | null; extra?: Extra }
  | { output_type: "error"; ename: string; evalue: string; traceback: string[]; extra?: Extra }
  /** An output type this editor does not know: written back exactly as read. */
  | { output_type: "unknown"; raw: Record<string, unknown> };

export interface NbCell {
  id: string;
  /**
   * True when the file had this id. Ids are written for nbformat 4.5 and later, and kept when a file had them;
   * a 4.4 notebook's schema has no `id`, so cells added to one do not get it written.
   */
  idInFile: boolean;
  cell_type: "code" | "markdown" | "raw";
  source: string;
  metadata: Record<string, unknown>;
  /** Code cells only. */
  execution_count?: number | null;
  outputs?: NbOutput[];
  /** Keys this editor does not use (attachments, tool-specific fields). */
  extra: Extra;
}

export interface Nb {
  nbformat: number;
  nbformat_minor: number;
  metadata: Record<string, unknown>;
  cells: NbCell[];
  extra: Extra;
}

export class NotebookFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NotebookFormatError";
  }
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const multiline = (v: unknown): string => (Array.isArray(v) ? v.join("") : typeof v === "string" ? v : "");

/** Mime types nbformat stores as a list of lines (everything textual; images stay one base64 string). */
export function isMultilineMime(mime: string): boolean {
  return mime.startsWith("text/") || mime === "application/javascript" || mime === "image/svg+xml";
}

function without(o: Record<string, unknown>, keys: string[]): Extra {
  const out: Extra = {};
  for (const [k, v] of Object.entries(o)) if (!keys.includes(k)) out[k] = v;
  return out;
}

function readBundle(data: unknown): MimeBundle {
  if (!isObj(data)) return {};
  const out: MimeBundle = {};
  for (const [mime, v] of Object.entries(data)) out[mime] = isMultilineMime(mime) || (Array.isArray(v) && mime.startsWith("image/")) ? multiline(v) : v;
  return out;
}

function readOutput(o: unknown): NbOutput {
  if (!isObj(o)) return { output_type: "unknown", raw: { value: o } };
  switch (o.output_type) {
    case "stream":
      return { output_type: "stream", name: o.name === "stderr" ? "stderr" : "stdout", text: multiline(o.text), extra: without(o, ["output_type", "name", "text"]) };
    case "display_data":
      return { output_type: "display_data", data: readBundle(o.data), metadata: isObj(o.metadata) ? o.metadata : {}, extra: without(o, ["output_type", "data", "metadata"]) };
    case "execute_result":
      return {
        output_type: "execute_result", data: readBundle(o.data), metadata: isObj(o.metadata) ? o.metadata : {},
        execution_count: typeof o.execution_count === "number" ? o.execution_count : null,
        extra: without(o, ["output_type", "data", "metadata", "execution_count"]),
      };
    case "error":
      return {
        output_type: "error", ename: String(o.ename ?? ""), evalue: String(o.evalue ?? ""),
        traceback: Array.isArray(o.traceback) ? o.traceback.map(String) : [], extra: without(o, ["output_type", "ename", "evalue", "traceback"]),
      };
    default:
      return { output_type: "unknown", raw: o };
  }
}

let idSeq = 0;
/** A cell id as nbformat 4.5 allows (1–64 of a-z A-Z 0-9 - _). Random, so ids from two editors do not clash. */
export function newCellId(): string {
  const rnd = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID().replace(/-/g, "").slice(0, 8) : "";
  idSeq += 1;
  return rnd || `cell${idSeq.toString(36)}${Date.now().toString(36)}`;
}

/** Reads an .ipynb file. Throws NotebookFormatError for anything that is not an nbformat 4 notebook. */
export function parseNotebook(text: string): Nb {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { throw new NotebookFormatError("This file is not valid JSON, so it is not a notebook."); }
  if (!isObj(raw) || !Array.isArray(raw.cells)) throw new NotebookFormatError("This file has no cells, so it is not a notebook.");
  if (raw.nbformat !== 4) throw new NotebookFormatError(`Only nbformat 4 notebooks open here (this one is ${String(raw.nbformat)}).`);
  const seen = new Set<string>();
  const cells = raw.cells.map((c): NbCell => {
    if (!isObj(c)) throw new NotebookFormatError("A cell in this notebook is not an object.");
    const type = c.cell_type === "markdown" || c.cell_type === "raw" ? c.cell_type : c.cell_type === "code" ? "code" : null;
    if (!type) throw new NotebookFormatError(`Unknown cell type "${String(c.cell_type)}".`);
    const fileId = typeof c.id === "string" && c.id && !seen.has(c.id) ? c.id : null;
    const id = fileId ?? newCellId();
    seen.add(id);
    const cell: NbCell = {
      id, idInFile: fileId !== null, cell_type: type, source: multiline(c.source), metadata: isObj(c.metadata) ? c.metadata : {},
      extra: without(c, ["id", "cell_type", "source", "metadata", "execution_count", "outputs"]),
    };
    if (type === "code") {
      cell.execution_count = typeof c.execution_count === "number" ? c.execution_count : null;
      cell.outputs = Array.isArray(c.outputs) ? c.outputs.map(readOutput) : [];
    }
    return cell;
  });
  return {
    nbformat: 4,
    nbformat_minor: typeof raw.nbformat_minor === "number" ? raw.nbformat_minor : 0,
    metadata: isObj(raw.metadata) ? raw.metadata : {},
    cells,
    extra: without(raw, ["nbformat", "nbformat_minor", "metadata", "cells"]),
  };
}

/** Python's `str.splitlines(keepends=True)` for the line endings notebooks contain, as nbformat's writer uses. */
export function splitLines(text: string): string[] {
  if (!text) return [];
  return text.match(/[^\n\r]*(?:\r\n|\r|\n)|[^\n\r]+$/g) ?? [];
}

function writeBundle(data: MimeBundle): MimeBundle {
  const out: MimeBundle = {};
  for (const [mime, v] of Object.entries(data)) out[mime] = isMultilineMime(mime) && typeof v === "string" ? splitLines(v) : v;
  return out;
}

function writeOutput(o: NbOutput): Record<string, unknown> {
  switch (o.output_type) {
    case "stream": return { ...o.extra, output_type: "stream", name: o.name, text: splitLines(o.text) };
    case "display_data": return { ...o.extra, output_type: "display_data", data: writeBundle(o.data), metadata: o.metadata };
    case "execute_result": return { ...o.extra, output_type: "execute_result", data: writeBundle(o.data), metadata: o.metadata, execution_count: o.execution_count };
    case "error": return { ...o.extra, output_type: "error", ename: o.ename, evalue: o.evalue, traceback: o.traceback };
    case "unknown": return o.raw;
  }
}

/** The notebook as plain JSON (what Jupyter would write), for the files API and the trainer's view. */
export function notebookToJson(nb: Nb): Record<string, unknown> {
  const writeIds = nb.nbformat_minor >= 5;
  return {
    ...nb.extra,
    nbformat: nb.nbformat,
    nbformat_minor: nb.nbformat_minor,
    metadata: nb.metadata,
    cells: nb.cells.map((c) => {
      const out: Record<string, unknown> = { ...c.extra, cell_type: c.cell_type, metadata: c.metadata, source: splitLines(c.source) };
      if (writeIds || c.idInFile) out.id = c.id;
      if (c.cell_type === "code") {
        out.execution_count = c.execution_count ?? null;
        out.outputs = (c.outputs ?? []).map(writeOutput);
      }
      return out;
    }),
  };
}

function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (!isObj(v)) return v;
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(v).sort()) out[k] = sortKeys(v[k]);
  return out;
}

/** Writes the notebook as nbformat does: `json.dumps(nb, sort_keys=True, indent=1, ensure_ascii=False) + "\n"`. */
export function serializeNotebook(nb: Nb): string {
  return `${JSON.stringify(sortKeys(notebookToJson(nb)), null, 1)}\n`;
}

/** A new, empty notebook (nbformat 4.5, Python 3 kernel), with one code cell. */
export function emptyNotebook(): Nb {
  return {
    nbformat: 4,
    nbformat_minor: 5,
    metadata: {
      kernelspec: { display_name: "Python 3", language: "python", name: "python3" },
      language_info: { name: "python" },
    },
    cells: [newCell("code")],
    extra: {},
  };
}

export function newCell(type: NbCell["cell_type"], source = ""): NbCell {
  const cell: NbCell = { id: newCellId(), idInFile: false, cell_type: type, source, metadata: {}, extra: {} };
  if (type === "code") { cell.execution_count = null; cell.outputs = []; }
  return cell;
}

/** Text of a stream, or of a bundle's text/plain: what a plain viewer shows. */
export function outputText(o: NbOutput): string {
  switch (o.output_type) {
    case "stream": return o.text;
    case "display_data": case "execute_result": return typeof o.data["text/plain"] === "string" ? o.data["text/plain"] : "";
    case "error": return `${o.ename}: ${o.evalue}`;
    default: return "";
  }
}

/**
 * Adds a kernel output to a cell's outputs the way Jupyter shows them: consecutive stream text of the same
 * name is joined into one output, and `\r` (progress bars) and backspace overwrite what they should.
 */
export function appendOutput(outputs: NbOutput[], next: NbOutput): NbOutput[] {
  const last = outputs[outputs.length - 1];
  if (next.output_type === "stream" && last?.output_type === "stream" && last.name === next.name) {
    return [...outputs.slice(0, -1), { ...last, text: fixCarriageReturns(last.text + next.text) }];
  }
  if (next.output_type === "stream") return [...outputs, { ...next, text: fixCarriageReturns(next.text) }];
  return [...outputs, next];
}

/** `abc\rxy` -> `xyc`, `ab\bc` -> `ac`, per line, as a terminal (and Jupyter) shows them. */
export function fixCarriageReturns(text: string): string {
  if (!text.includes("\r") && !text.includes("\x08")) return text;
  return text.split("\n").map((line) => {
    let out = "";
    for (const part of line.replace(/\r$/, "").split("\r")) out = part + out.slice(part.length);
    while (out.includes("\x08")) out = out.replace(/[^\x08]?\x08/, "");   // backspace erases the character before it
    return out;
  }).join("\n");
}
