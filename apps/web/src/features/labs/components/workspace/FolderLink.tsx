"use client";

/**
 * Link a local folder (plan S3, Chrome and Edge only: the File System Access API). On linking, files from the
 * folder that the lab does not have are sent (upload-batch, never overwriting), and lab files the folder lacks or
 * has older are saved into it. Then every 10 s: files changed on the computer go to the lab, and files changed in
 * the lab (`/changes`) come back. Nothing leaves the browser except to this lab. Not offered in assessments
 * (transfer is off there) or in browsers without the API.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { FolderSync, Link2Off } from "lucide-react";
import { fill, labsCopy } from "@/components/labs/copy";
import { labsApi } from "../../api/endpoints";
import { labsKeys } from "../../api/queries";
import { fmtTime } from "../../lib/format";

const c = labsCopy.folder;
const SKIP_DIRS = new Set([".git", "node_modules", "__pycache__", ".venv", "venv"]);
const MAX_FILE = 10 * 1024 * 1024;
const MAX_TEXT = 1024 * 1024;

/* Minimal File System Access typings (not in every TS DOM lib). */
interface FsFileHandle { kind: "file"; name: string; getFile(): Promise<File>; createWritable(): Promise<{ write(d: Blob | string): Promise<void>; close(): Promise<void> }> }
interface FsDirHandle {
  kind: "directory"; name: string;
  values(): AsyncIterable<FsFileHandle | FsDirHandle>;
  getDirectoryHandle(name: string, o?: { create?: boolean }): Promise<FsDirHandle>;
  getFileHandle(name: string, o?: { create?: boolean }): Promise<FsFileHandle>;
}
type Picker = (o?: { mode?: "read" | "readwrite"; id?: string }) => Promise<FsDirHandle>;

export function folderLinkSupported(): boolean {
  return typeof window !== "undefined" && typeof (window as unknown as { showDirectoryPicker?: Picker }).showDirectoryPicker === "function";
}

async function walkLocal(dir: FsDirHandle, prefix = "", out: Map<string, File> = new Map()): Promise<Map<string, File>> {
  for await (const h of dir.values()) {
    const path = prefix ? `${prefix}/${h.name}` : h.name;
    if (h.kind === "directory") { if (!SKIP_DIRS.has(h.name)) await walkLocal(h, path, out); }
    else { const f = await h.getFile(); if (f.size <= MAX_FILE) out.set(path, f); }
  }
  return out;
}

async function sha256(data: Blob | string): Promise<string> {
  const buf = typeof data === "string" ? new TextEncoder().encode(data) : new Uint8Array(await data.arrayBuffer());
  const d = await crypto.subtle.digest("SHA-256", buf);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function writeLocal(root: FsDirHandle, path: string, data: Blob): Promise<void> {
  const parts = path.split("/");
  let dir = root;
  for (const p of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(p, { create: true });
  const w = await (await dir.getFileHandle(parts[parts.length - 1], { create: true })).createWritable();
  await w.write(data);
  await w.close();
}

export default function FolderLink({ sessionId, onMessage }: { sessionId: string; onMessage: (text: string, tone?: "info" | "error") => void }) {
  const qc = useQueryClient();
  const [dir, setDir] = useState<FsDirHandle | null>(null);
  const [busy, setBusy] = useState(false);
  const [lastSync, setLastSync] = useState<number | null>(null);
  const seen = useRef(new Map<string, number>());      // path -> lastModified we already have in step
  const hashes = useRef(new Map<string, string>());     // path -> sha256 both sides agree on (stops echoes)
  const since = useRef<string | undefined>(undefined);  // lab time of the last pull
  const supported = folderLinkSupported();

  const pull = useCallback(async (root: FsDirHandle) => {
    const changes = await labsApi.changes(sessionId, since.current);
    let n = 0;
    for (const f of changes.files) {
      if (!since.current || f.mtime > since.current) since.current = f.mtime;
      if (hashes.current.get(f.path) === f.sha256) continue;              // already the same on both sides
      const local = seen.current.get(f.path);
      if (local !== undefined && local >= Date.parse(f.mtime)) continue;  // the computer's copy is newer
      const blob = await labsApi.downloadFile(sessionId, f.path);
      await writeLocal(root, f.path, blob);
      hashes.current.set(f.path, f.sha256);
      const written = await walkFile(root, f.path);
      if (written) seen.current.set(f.path, written.lastModified);
      n += 1;
    }
    return n;
  }, [sessionId]);

  const push = useCallback(async (root: FsDirHandle, first: boolean) => {
    const local = await walkLocal(root);
    let n = 0;
    if (first) {
      const form = new FormData();
      for (const [path, f] of local) form.append("files", f, path);
      form.append("onClash", "skip");
      const r = await labsApi.uploadBatch(sessionId, "", form);
      const skipped = new Set(r.skipped.map((x) => x.path));
      for (const [path, f] of local) {
        seen.current.set(path, f.lastModified);
        if (!skipped.has(path)) hashes.current.set(path, await sha256(f));
      }
      if (r.skipped.length) onMessage(fill(c.skipped, { n: r.skipped.filter((x) => x.reason !== "clash").length || r.skipped.length }));
      return r.saved;
    }
    for (const [path, f] of local) {
      if ((seen.current.get(path) ?? 0) >= f.lastModified) continue;
      if (f.size > MAX_TEXT) { seen.current.set(path, f.lastModified); continue; }
      const text = await f.text();
      await labsApi.writeFile(sessionId, path, text);
      seen.current.set(path, f.lastModified);
      hashes.current.set(path, await sha256(text));
      n += 1;
    }
    return n;
  }, [sessionId, onMessage]);

  const sync = useCallback(async (root: FsDirHandle, first = false) => {
    setBusy(true);
    try {
      const sent = await push(root, first);
      const got = await pull(root);
      if (sent) onMessage(fill(c.pushed, { n: sent }));
      if (got) onMessage(fill(c.pulled, { n: got }));
      if (sent) qc.invalidateQueries({ queryKey: [...labsKeys.session(sessionId), "tree"] });
      setLastSync(Date.now());
    } catch {
      onMessage(labsCopy.common.something_wrong, "error");
    } finally {
      setBusy(false);
    }
  }, [push, pull, onMessage, qc, sessionId]);

  useEffect(() => {
    if (!dir) return;
    const id = setInterval(() => { if (!document.hidden) sync(dir); }, 10_000);
    return () => clearInterval(id);
  }, [dir, sync]);

  const link = async () => {
    try {
      const root = await (window as unknown as { showDirectoryPicker: Picker }).showDirectoryPicker({ mode: "readwrite", id: "irep-lab" });
      seen.current.clear();
      hashes.current.clear();
      since.current = undefined;
      setDir(root);
      await sync(root, true);
    } catch (e) {
      if ((e as { name?: string })?.name !== "AbortError") onMessage(c.denied, "error");
    }
  };

  if (!supported) return <p className="text-caption text-term-text opacity-60" data-testid="folder-link-unsupported">{c.not_supported}</p>;
  if (!dir) {
    return (
      <button type="button" onClick={link} title={c.explain} data-testid="folder-link"
        className="flex w-full items-center justify-center gap-1.5 rounded-tile border border-term-line py-1.5 text-label hover:bg-term-line">
        <FolderSync className="h-3.5 w-3.5" aria-hidden />{c.link}
      </button>
    );
  }
  return (
    <div className="flex items-center gap-2 text-caption" data-testid="folder-linked">
      <FolderSync className="h-3.5 w-3.5 flex-shrink-0 text-term-prompt" aria-hidden />
      <span className="min-w-0 flex-1 truncate">
        {fill(c.linked, { name: dir.name })} · {busy ? c.syncing : lastSync ? fill(c.synced, { time: fmtTime(lastSync) }) : ""}
      </span>
      <button type="button" onClick={() => setDir(null)} aria-label={c.unlink} title={c.unlink} className="rounded-tile p-1 hover:bg-term-line">
        <Link2Off className="h-3.5 w-3.5" aria-hidden />
      </button>
    </div>
  );
}

async function walkFile(root: FsDirHandle, path: string): Promise<File | null> {
  try {
    const parts = path.split("/");
    let dir = root;
    for (const p of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(p);
    return await (await dir.getFileHandle(parts[parts.length - 1])).getFile();
  } catch { return null; }
}
