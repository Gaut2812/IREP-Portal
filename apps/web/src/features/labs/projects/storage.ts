import { emptyNotebook, parseNotebook, serializeNotebook } from "../notebook/nbformat";
import { bytes, ext, file, size, type Project, type ProjectInfo, type Entry, type Snapshot } from "./model";

let connection: Promise<IDBDatabase> | undefined;
function database() {
  return (connection ??= new Promise<IDBDatabase>((resolve, reject) => {
    const r = indexedDB.open("irep-lab-projects", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("records");
    r.onerror = () => reject(r.error);
    r.onsuccess = () => resolve(r.result);
  }));
}
type Key = string[];
export async function saveRecords(rows: [Key, unknown][]) {
  const db = await database();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction("records", "readwrite");
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error("Browser storage is full or unavailable."));
    const store = tx.objectStore("records");
    for (const [key, value] of rows) {
      if (value === undefined) store.delete(key);
      else store.put(value, key);
    }
  });
}
async function read<T>(key: Key, many = false) {
  const db = await database();
  return new Promise<T>((resolve, reject) => {
    const store = db.transaction("records").objectStore("records");
    const request = many ? store.getAll(IDBKeyRange.bound(key, [...key, []])) : store.get(key);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
export const setting = <T>(owner: string, key: string) => read<T | undefined>([owner, "settings", key]);
export const configure = (owner: string, key: string, value: unknown) =>
  saveRecords([[[owner, "settings", key], value]]);
export function projects(owner: string) {
  return {
    list: () => read<ProjectInfo[]>([owner, "index"], true),
    open: (id: string) => read<Project | undefined>([owner, "project", id]),
    history: (id: string) => read<Snapshot[]>([owner, "snapshot", id], true),
    save(p: Project, snapshot?: Snapshot, known?: number) {
      const { files, ...info } = p;
      const row = { ...info, bytes: known ?? bytes(files) };
      const writes: [Key, unknown][] = [
        [[owner, "index", p.id], row],
        [[owner, "project", p.id], { ...row, files }],
      ];
      if (snapshot) writes.push([[owner, "snapshot", p.id, snapshot.id], snapshot]);
      return saveRecords(writes);
    },
    async remove(id: string) {
      const db = await database();
      return new Promise<void>((resolve, reject) => {
        const tx = db.transaction("records", "readwrite");
        const s = tx.objectStore("records");
        s.delete([owner, "index", id]);
        s.delete([owner, "project", id]);
        s.delete(IDBKeyRange.bound([owner, "snapshot", id], [owner, "snapshot", id, []]));
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error);
      });
    },
  };
}
export type ProjectService = ReturnType<typeof projects>;
export const MB = 1024 * 1024;
export const limits =
  "Up to 20 MB per file, 2 MB per editable file and 250 entries per project.";
export function validPath(path: string) {
  return (
    path.length <= 240 &&
    path.split("/").every((p) => p.trim() === p && p && p !== "." && p !== ".." && !/[\\:*?"<>|\p{Cc}]/u.test(p))
  );
}
export function validate(files: Entry[], budget = 100 * MB) {
  if (files.length > 250 || bytes(files) > budget)
    throw new Error("Project exceeds the file count or storage limit.");
  const names = new Map<string, boolean>();
  for (const f of files) {
    if (!validPath(f.path) || names.has(f.path)) throw new Error("Invalid or duplicate path: " + f.path);
    if (size(f) > (f.data ? 20 : 2) * MB) throw new Error(f.path + " is too large. " + limits);
    names.set(f.path, !!f.folder);
  }
  for (const f of files) {
    const path = f.path.split("/");
    while (path.length > 1) {
      path.pop();
      if (names.get(path.join("/")) === false) throw new Error("A file blocks that folder.");
    }
  }
  return files;
}
export function createFile(path: string, folder = false): Entry {
  return folder
    ? { ...file(path), folder }
    : file(path, ext(path) === "ipynb" ? serializeNotebook(emptyNotebook()) : "");
}
const programs = /\.(exe|dll|msi|scr|com|sys|cab|appx|dmg|pkg|apk|ipa|iso)$/i;
const editable =
  /\.(py|ipynb|csv|json|sql|txt|tsv|md|html|css|jsx?|tsx?|c|cpp|h|hpp|java|sh|ya?ml|xml|log|toml|go|rs|r)$/i;
export async function upload(input: FileList | File[], progress: (n: number) => void = () => {}, prefix = "") {
  const files = Array.from(input);
  if (files.length > 250 || files.reduce((a, f) => a + f.size, 0) > 100 * MB) throw new Error(limits);
  const entries: Entry[] = [];
  for (const f of files) {
    const path = prefix + (f.webkitRelativePath || f.name);
    if (!validPath(path)) throw new Error(path + " has a name that the labs cannot use. Rename it without special characters.");
    if (f.size > 20 * MB) throw new Error(path + " is too large. " + limits);
    if (programs.test(path)) throw new Error(path + " is a program for Windows, macOS or Android. The labs run Linux and cannot open it.");
    if (editable.test(path) && f.size <= 2 * MB) {
      let text: string;
      try {
        text = new TextDecoder("utf-8", { fatal: true }).decode(await f.arrayBuffer());
      } catch {
        throw new Error(path + " is not UTF-8 text. Save it again as UTF-8.");
      }
      if (text.includes("\0")) throw new Error(path + " is not a text file, although its name says so.");
      if (ext(path) === "ipynb") checkBook(text);
      entries.push(file(path, text));
    } else {
      if (ext(path) === "ipynb") throw new Error("Notebook exceeds 2 MB.");
      entries.push({ ...file(path), data: f.slice() });
    }
    progress(Math.round((100 * entries.length) / files.length));
  }
  return validate(entries);
}
export function checkBook(text: string) {
  const book = parseNotebook(text);
  if (book.cells.length > 500) throw new Error("Limit notebooks to 500 cells.");
  return book;
}
export function download(name: string, data: string | Blob) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([data], { type: "application/octet-stream" }));
  a.download = name.split("/").at(-1) || "download";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
export function csv(rows: (string | number)[][]) {
  return rows
    .map((row) =>
      row
        .map(
          (v) =>
            '"' +
            String(v)
              .replace(/^[\s]*[=+@-]/, "'$&")
              .replaceAll('"', '""') +
            '"',
        )
        .join(","),
    )
    .join("\r\n");
}
export async function encodeFiles(files: Entry[]): Promise<Packed> {
  return Promise.all(
    files.map(async (f) => {
      if (!f.data) return { path: f.path, text: f.text, folder: f.folder };
      const value = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(",")[1]);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(f.data!);
      });
      return { path: f.path, text: "", binary: value };
    }),
  );
}
export type Packed = { path: string; text: string; folder?: boolean; binary?: string }[];
export function decodeFiles(rows: Packed) {
  if (!Array.isArray(rows) || rows.length > 250) throw new Error("This archive is damaged, or it does not come from the Virtual Labs.");
  return validate(
    rows.map((r) => {
      if (typeof r.path !== "string" || typeof r.text !== "string" || !validPath(r.path))
        throw new Error("The archive has a file with a path or name that is not allowed. Nothing was imported.");
      if (r.folder) return createFile(r.path, true);
      if (ext(r.path) === "ipynb") checkBook(r.text);
      if (r.binary !== undefined && (typeof r.binary !== "string" || r.text || r.binary.length > 28 * MB))
        throw new Error("A file in this archive is damaged or too large. Nothing was imported.");
      return {
        ...file(r.path, r.text),
        data:
          r.binary !== undefined ? new Blob([Uint8Array.from(atob(r.binary), (c) => c.charCodeAt(0))]) : undefined,
      };
    }),
  );
}
export async function backup(p: Project) {
  download(
    p.name + ".irep",
    JSON.stringify({
      version: 1,
      name: p.name,
      lab: p.lab.id,
      tech: p.tech,
      mode: p.mode,
      description: p.description,
      files: await encodeFiles(p.files),
    }),
  );
}
