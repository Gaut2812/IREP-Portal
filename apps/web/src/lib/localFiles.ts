// Save and open coding-lab files on the student's own PC, like a desktop editor.
// Chrome and Edge: the File System Access API (real Save as / Open dialogs; later saves write the same file).
// Other browsers: Save downloads the file and Open uses a file input.
// Nothing is uploaded: the text goes only between this page and the disk.
// English only (client decision, like the labs screens): these strings are not in locales/.

export const FILE_TEXT = {
  save: "Save to my PC (Ctrl+S)",
  saveAs: "Save as… (Ctrl+Shift+S)",
  open: "Open file from my PC (Ctrl+O)",
  savedTo: "Saved to {name}",
  downloaded: "Downloaded {name}",
  opened: "Opened {name}",
  saveFailed: "Could not save the file: {error}",
  openFailed: "Could not open the file: {error}",
  tooBig: "That file is too big (over 200 KB).",
  notText: "That file is not a text file.",
  badType: "Open a .py, .java, .cpp or .js file.",
  replace: "Replace the code in the editor with {name}?",
  unsaved: "Unsaved changes: press Ctrl+S to save to {name}",
} as const;

export const fillText = (s: string, v: Record<string, string>) =>
  Object.entries(v).reduce((acc, [k, val]) => acc.replace(`{${k}}`, val), s);

const EXT: Record<string, string> = { python: ".py", java: ".java", cpp: ".cpp", javascript: ".js" };
const LANG_BY_EXT: Record<string, string> = {
  ".py": "python", ".java": "java", ".cpp": "cpp", ".cc": "cpp", ".cxx": "cpp", ".js": "javascript", ".mjs": "javascript",
};
export const MAX_FILE_BYTES = 200 * 1024;

/** Default file name: Java must be Main.java (class Main); others use the problem's short name. */
export function defaultFileName(problemId: string, language: string): string {
  if (language === "java") return "Main.java";
  const base = problemId.replace(/^prob_/, "").replace(/[^a-zA-Z0-9_-]/g, "_") || "solution";
  return base + (EXT[language] || ".txt");
}

export function languageForFile(name: string): string | null {
  const m = /\.[^.]+$/.exec(name.toLowerCase());
  return m ? LANG_BY_EXT[m[0]] ?? null : null;
}

// The File System Access API is not in TypeScript's DOM types yet
type Writable = { write(data: string): Promise<void>; close(): Promise<void> };
type PermissionMode = { mode: "readwrite" };
export type FileHandle = {
  name: string;
  getFile(): Promise<File>;
  createWritable(): Promise<Writable>;
  queryPermission?: (o: PermissionMode) => Promise<PermissionState>;
  requestPermission?: (o: PermissionMode) => Promise<PermissionState>;
};
type PickerType = { description: string; accept: Record<string, string[]> };
type FsWindow = Window & {
  showSaveFilePicker?: (o: { suggestedName?: string; types?: PickerType[] }) => Promise<FileHandle>;
  showOpenFilePicker?: (o: { types?: PickerType[]; multiple?: boolean }) => Promise<FileHandle[]>;
};
const fsWin = () => (typeof window === "undefined" ? null : (window as FsWindow));
export const hasFilePickers = () => !!fsWin()?.showSaveFilePicker && !!fsWin()?.showOpenFilePicker;

const isAbort = (e: unknown) => (e as { name?: string })?.name === "AbortError";

async function canWrite(handle: FileHandle): Promise<boolean> {
  if (!handle.queryPermission) return true;
  try {
    if (await handle.queryPermission({ mode: "readwrite" }) === "granted") return true;
    return (await handle.requestPermission?.({ mode: "readwrite" })) === "granted";
  } catch { return false; }
}

// ---- the linked file per problem and language, remembered in IndexedDB (file handles cannot go in localStorage) ----
const DB = "irep_coding_files";
const STORE = "handles";

function withStore<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
  return new Promise((resolve) => {
    if (typeof indexedDB === "undefined") return resolve(undefined);
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onerror = () => resolve(undefined);
    req.onsuccess = () => {
      const db = req.result;
      try {
        const r = fn(db.transaction(STORE, mode).objectStore(STORE));
        r.onsuccess = () => { resolve(r.result); db.close(); };
        r.onerror = () => { resolve(undefined); db.close(); };
      } catch { resolve(undefined); db.close(); }   // e.g. a handle that cannot be stored
    };
  });
}

export const rememberHandle = (key: string, handle: FileHandle | null) =>
  withStore<unknown>("readwrite", (s) => (handle ? s.put(handle, key) : s.delete(key)) as IDBRequest<unknown>);
export const recallHandle = (key: string) =>
  withStore<FileHandle>("readonly", (s) => s.get(key) as IDBRequest<FileHandle>);

// the text last saved to (or opened from) the linked file: what "unsaved changes" compares with
const savedKey = (key: string) => `irep_file_saved:${key}`;
export function rememberSavedText(key: string, text: string | null) {
  try { if (text === null) localStorage.removeItem(savedKey(key)); else localStorage.setItem(savedKey(key), text); } catch { /* ignore */ }
}
export function recallSavedText(key: string): string | null {
  try { return localStorage.getItem(savedKey(key)); } catch { return null; }
}

export type SaveOutcome = { name: string; handle: FileHandle | null; downloaded: boolean } | null;   // null: cancelled

/** Save `text`. With a handle (and not "save as") the same file is overwritten without a dialog. */
export async function saveText(text: string, suggestedName: string, language: string,
                               handle: FileHandle | null, saveAs: boolean): Promise<SaveOutcome> {
  const w = fsWin();
  if (w?.showSaveFilePicker) {
    const pick = () => w.showSaveFilePicker!({
      suggestedName, types: [{ description: "Source code", accept: { "text/plain": [EXT[language] || ".txt"] } }],
    });
    const write = async (target: FileHandle) => {
      const out = await target.createWritable();
      await out.write(text);
      await out.close();
      return { name: target.name, handle: target, downloaded: false };
    };
    try {
      // a remembered file (from an earlier visit) asks once for permission again; refused or gone: Save as instead
      if (handle && !saveAs && await canWrite(handle)) {
        try { return await write(handle); }
        catch (e) { if ((e as { name?: string })?.name !== "NotFoundError") throw e; }   // moved or deleted
      }
      return await write(await pick());
    } catch (e) {
      if (isAbort(e)) return null;
      if ((e as { name?: string })?.name !== "SecurityError") throw e;   // blocked (e.g. in a frame): download instead
    }
  }
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = suggestedName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return { name: suggestedName, handle: null, downloaded: true };
}

export type OpenOutcome = { name: string; text: string; language: string; handle: FileHandle | null } | null;

/** Read a checked file. Throws an Error whose message is ready to show. */
async function readChecked(file: File): Promise<{ text: string; language: string }> {
  const language = languageForFile(file.name);
  if (!language) throw new Error(FILE_TEXT.badType);
  if (file.size > MAX_FILE_BYTES) throw new Error(FILE_TEXT.tooBig);
  const text = await file.text();
  if (text.includes("\u0000")) throw new Error(FILE_TEXT.notText);
  return { text, language };
}

function pickWithInput(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = Object.keys(LANG_BY_EXT).join(",");
    input.style.display = "none";
    input.onchange = () => { resolve(input.files?.[0] ?? null); input.remove(); };
    input.addEventListener("cancel", () => { resolve(null); input.remove(); });
    document.body.appendChild(input);
    input.click();
  });
}

export async function openText(): Promise<OpenOutcome> {
  const w = fsWin();
  if (w?.showOpenFilePicker) {
    try {
      const [handle] = await w.showOpenFilePicker({
        multiple: false,
        types: [{ description: "Source code", accept: { "text/plain": Object.keys(LANG_BY_EXT) } }],
      });
      const file = await handle.getFile();
      return { name: file.name, handle, ...(await readChecked(file)) };
    } catch (e) {
      if (isAbort(e)) return null;
      if ((e as { name?: string })?.name !== "SecurityError") throw e;
    }
  }
  const file = await pickWithInput();
  if (!file) return null;
  return { name: file.name, handle: null, ...(await readChecked(file)) };
}
