"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { download, MB } from "../storage";
import { ext, message } from "../model";
import { codeOf, useLab, type Bridge, type Item } from "./bridge";
import { choose } from "./Choice";

const part = 4 * MB;
export type Content = { text?: string; binary?: string; size: number | null; version?: string | null };
export const EXISTS = "A file with this name already exists";
const folderOf = (path: string) => path.slice(0, path.lastIndexOf("/") + 1);
const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
/** "report (2).csv" for "report.csv". */
export function another(name: string) {
  const dot = name.lastIndexOf(".");
  const [base, end] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
  const n = base.match(/^(.*) \((\d+)\)$/);
  return (n ? `${n[1]} (${Number(n[2]) + 1})` : base + " (2)") + end;
}
export const bytesOf = (binary: string) => Uint8Array.from(atob(binary), (c) => c.charCodeAt(0));
async function base64(blob: Blob) {
  const url = await new Promise<string>((done, fail) => {
    const reader = new FileReader();
    reader.onload = () => done(reader.result as string);
    reader.onerror = () => fail(reader.error);
    reader.readAsDataURL(blob);
  });
  return url.slice(url.indexOf(",") + 1);
}
/** The name of an upload is in use: keep both, replace on request, or leave this file out. */
async function settle(path: string) {
  const name = nameOf(path);
  const answer = await choose({ title: EXISTS, text: `“${name}” is already in this folder. It stays as it is unless you replace it.`, name,
    answers: [{ key: "replace", label: "Replace existing file", danger: true }, { key: "rename", label: "Upload with this name", named: true }] });
  if (!answer) return null;
  return answer.key === "replace" ? { path, overwrite: true } : { path: folderOf(path) + nameOf(answer.name), overwrite: false };
}
/** Into the workspace, in parts, so that datasets of several hundred MB work. The file appears when it is complete.
 *  Returns the paths that were stored. */
export async function uploadFiles(bridge: Bridge, list: FileList | File[], folder = "", progress?: (text: string) => void) {
  const stored: string[] = [];
  for (const f of list) {
    let to: { path: string; overwrite: boolean } | null = { path: (folder ? folder + "/" : "") + f.name, overwrite: false };
    while (to && !to.overwrite && (await bridge.ask<string[]>("fs.exists", { paths: [to.path] })).length) to = await settle(to.path);
    if (!to) continue;
    const key = [...crypto.getRandomValues(new Uint8Array(8))].map((n) => n.toString(16).padStart(2, "0")).join("");
    try {
      for (let at = 0; at === 0 || at < f.size; at += part) {
        progress?.(f.name + " " + Math.round((at / Math.max(1, f.size)) * 100) + "%");
        await bridge.ask("fs.part", { path: to.path, key, at, binary: await base64(f.slice(at, at + part)) });
      }
      while (to) {
        try {
          await bridge.ask("fs.publish", { path: to.path, key, overwrite: to.overwrite });
          stored.push(to.path);
          break;
        } catch (e) { // The name was taken during the upload.
          if (codeOf(e) !== "exists") throw e;
          to = await settle(to.path);
        }
      }
      if (!to) await bridge.ask("fs.discard", { path: (folder ? folder + "/" : "") + f.name, key });
    } catch (e) {
      await bridge.ask("fs.discard", { path: (folder ? folder + "/" : "") + f.name, key }).catch(() => {});
      throw e;
    }
  }
  return stored;
}
/** Make, rename or copy something without ever replacing a file. Returns the path in use, or null when cancelled. */
export async function claim(path: string, work: (path: string) => Promise<unknown>, more: { openExisting?: boolean } = {}): Promise<{ path: string; existing?: boolean } | null> {
  for (;;) {
    try {
      await work(path);
      return { path };
    } catch (e) {
      if (codeOf(e) !== "exists") throw e;
      const name = nameOf(path);
      const answer = await choose({ title: message(e), text: `“${name}” was not changed. Choose a different name${more.openExisting ? " or open the existing file" : ""}.`, name,
        answers: [...(more.openExisting ? [{ key: "open", label: "Open existing file" }] : []), { key: "rename", label: "Use this name", named: true }] });
      if (!answer) return null;
      if (answer.key === "open") return { path, existing: true };
      path = folderOf(path) + answer.name;
    }
  }
}
export async function downloadFile(bridge: Bridge, path: string) {
  const parts: BlobPart[] = [];
  let total = Infinity;
  for (let at = 0; at < total; at += part) {
    const chunk = await bridge.ask<Content>("fs.read", { path, offset: at, length: part, binary: true });
    total = chunk.size!;
    parts.push(bytesOf(chunk.binary!));
  }
  download(path.split("/").at(-1)!, new Blob(parts));
}
export const languageOf = (path: string) =>
  ({ py: "python", js: "javascript", jsx: "javascript", mjs: "javascript", ts: "typescript", tsx: "typescript", html: "html", css: "css", json: "json", md: "markdown",
    sql: "sql", yaml: "yaml", yml: "yaml", sh: "shell", java: "java", c: "c", cpp: "cpp", tf: "hcl", xml: "xml", ini: "ini", conf: "ini", cfg: "ini", service: "ini" })[ext(path)] ??
  (/dockerfile$/i.test(path) ? "dockerfile" : "plaintext");

export type Doc = { path: string; text: string; saved: string; root?: boolean; error?: string; binary?: string; version?: string };
/** Files open in an editor. Saving writes to the student's own disk at once. */
export function useDocs(name: string) {
  const { bridge, notify, setDirty } = useLab();
  const [docs, show] = useState<Doc[]>([]);
  // The newest text, also between a key press and the next render. Saving right after typing must not store older text.
  const live = useRef<Doc[]>([]);
  const setDocs = useCallback((change: (all: Doc[]) => Doc[]) => {
    live.current = change(live.current);
    show(live.current);
  }, []);
  const [active, setActive] = useState("");
  const dirty = docs.some((d) => d.text !== d.saved);
  useEffect(() => {
    setDirty(name, dirty);
    return () => setDirty(name, false);
  }, [name, dirty, setDirty]);
  const open = useCallback(
    async (path: string, root = false) => {
      setActive(path);
      try {
        const file = await bridge.ask<Content>("fs.read", { path, root });
        const text = file.text ?? "";
        setDocs((all) => (all.some((d) => d.path === path) ? all.map((d) => (d.path === path && d.text === d.saved ? { ...d, text, saved: text, version: file.version ?? undefined } : d))
          : [...all, { path, text, saved: text, root, binary: file.binary, version: file.version ?? undefined }]));
      } catch (e) {
        setActive((a) => (a === path ? "" : a));
        notify(message(e));
      }
    },
    [bridge, notify, setDocs],
  );
  const edit = (path: string, text: string) => setDocs((all) => all.map((d) => (d.path === path ? { ...d, text } : d)));
  async function save(path = active) {
    const doc = live.current.find((d) => d.path === path);
    if (!doc || doc.binary !== undefined) return;
    const saved = (change: Partial<Doc>) => setDocs((all) => all.map((d) => (d.path === path ? { ...d, saved: doc.text, ...change } : d)));
    let root = doc.root;
    // The environment refuses when the file is no longer the one that was opened, so that no other work is lost.
    let more: object = doc.version ? { expected: doc.version } : { overwrite: true };
    for (;;) {
      try {
        const { version } = await bridge.ask<{ version: string }>("fs.write", { path, text: doc.text, root, ...more });
        return saved({ root, version });
      } catch (e) {
        const code = codeOf(e);
        if (code === "denied" && !root && confirm("This file belongs to the system. Save it as administrator (sudo)?")) {
          root = true;
          continue;
        }
        if (code !== "changed" && code !== "gone") throw e;
        const answer = await choose({ title: message(e), name: another(nameOf(path)), text: code === "gone"
          ? `“${path}” is no longer there. Your text is still in the editor.`
          : `“${path}” was changed in another window or by a program. Your text is still in the editor.`,
        answers: [
          ...(code === "changed" ? [{ key: "load", label: "Load the newer version" }] : []),
          { key: "replace", label: code === "gone" ? "Save it again" : "Replace with my text", danger: code === "changed" },
          { key: "copy", label: "Save my text as a copy" }] });
        if (!answer) throw Error("Not saved. " + message(e) + ".");
        if (answer.key === "replace") {
          more = { overwrite: true };
          continue;
        }
        if (answer.key === "copy") {
          const made = await claim(folderOf(path) + another(nameOf(path)), (to) => bridge.ask("fs.create", { path: to, text: doc.text, root }));
          if (!made) throw Error("Not saved. " + message(e) + ".");
          notify("Your text was saved as " + made.path);
        }
        saved({}); // Not dirty any more, so that opening reads the newer version.
        if (code === "changed") await open(path, root);
        else close(path);
        return;
      }
    }
  }
  async function saveAll() {
    for (const d of live.current) if (d.text !== d.saved) await save(d.path);
  }
  function close(path: string) {
    const doc = live.current.find((d) => d.path === path);
    if (doc && doc.text !== doc.saved && !confirm("Close " + path + " without saving?")) return;
    const left = live.current.filter((d) => d.path !== path);
    setDocs(() => left);
    if (active === path) setActive(left.at(-1)?.path ?? "");
  }
  /** The active file as it is now, for actions that follow a key press. */
  const now = () => live.current.find((d) => d.path === active);
  return { docs, now, active, setActive, open, edit, save, saveAll, close, dirty, doc: docs.find((d) => d.path === active) };
}
export type Docs = ReturnType<typeof useDocs>;
export const relative = (item: Item) => item.path.replace(/^\/workspace\//, "");
