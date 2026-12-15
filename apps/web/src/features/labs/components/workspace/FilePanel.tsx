"use client";

/**
 * The workspace's file panel (UI reference p4): "HOME · ~/" with New file and Upload, the home folder as a tree
 * (folders first, dotfiles dimmed, the open file highlighted), a foot note and "Download all (.zip)".
 * Files dropped on the panel are uploaded to the home folder.
 */
import { type DragEvent, type FormEvent, type ReactNode, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, Download, File, FilePlus, Folder, Upload } from "lucide-react";
import { fill, labError, labsCopy } from "@/components/labs/copy";
import { cn } from "@/lib/cn";
import { LabsApiError } from "../../api/client";
import { labsApi } from "../../api/endpoints";
import { labsKeys, useTree } from "../../api/queries";
import type { LabKind } from "../../api/schemas";
import FolderLink from "./FolderLink";

const c = labsCopy.workspace;
const join = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);

export function saveBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * `readOnly` (assessments, where transfer is off): no new file, upload, download, drop or folder link.
 * `extra`: sections shown under the tree (AI Notebook: Datasets and Variables).
 */
export default function FilePanel({ sessionId, kind, openPath, onOpen, onMessage, readOnly = false, extra }: {
  sessionId: string; kind: LabKind; openPath?: string; onOpen: (path: string) => void;
  onMessage: (text: string, tone?: "info" | "error") => void; readOnly?: boolean; extra?: ReactNode;
}) {
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [dragging, setDragging] = useState(false);
  const refresh = () => qc.invalidateQueries({ queryKey: [...labsKeys.session(sessionId), "tree"] });
  const errorText = (e: unknown) => (e instanceof LabsApiError ? e.code ? labError(e.code) : e.message : labsCopy.common.something_wrong);

  const upload = async (files: FileList | File[]) => {
    let n = 0;
    for (const f of [...files]) {
      const form = new FormData();
      form.append("file", f);
      try { await labsApi.upload(sessionId, "", form); n += 1; } catch (e) { onMessage(`${f.name}: ${errorText(e)}`, "error"); }
    }
    if (n) onMessage(fill(c.uploaded, { n }));
    refresh();
  };

  const create = async (e: FormEvent) => {
    e.preventDefault();
    const path = name.trim().replace(/^~?\/+/, "");
    if (!path) return;
    try {
      await labsApi.writeFile(sessionId, path, "");
      setCreating(false);
      setName("");
      refresh();
      onOpen(path);
    } catch (err) { onMessage(errorText(err), "error"); }
  };

  const downloadAll = async () => {
    try { saveBlob(await labsApi.downloadHome(sessionId), "home.zip"); } catch (e) { onMessage(errorText(e), "error"); }
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    if (e.dataTransfer.files.length) upload(e.dataTransfer.files);
  };

  return (
    <aside className={cn("flex h-full min-h-0 flex-col bg-term-chrome text-term-text", dragging && "ring-2 ring-inset ring-brand")} data-testid="file-panel"
      onDragOver={readOnly ? undefined : (e) => { e.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={readOnly ? undefined : onDrop}>
      <div className="flex items-center justify-between border-b border-term-line px-3 py-2">
        <span className="text-caption font-medium text-term-path">{c.home_header}</span>
        {!readOnly && <div className="flex gap-1">
          <button type="button" className="rounded-tile p-1.5 hover:bg-term-line" title={c.new_file} aria-label={c.new_file} onClick={() => setCreating((v) => !v)} data-testid="new-file">
            <FilePlus className="h-4 w-4" aria-hidden />
          </button>
          <button type="button" className="rounded-tile p-1.5 hover:bg-term-line" title={c.upload} aria-label={c.upload} onClick={() => input.current?.click()} data-testid="upload">
            <Upload className="h-4 w-4" aria-hidden />
          </button>
          <input ref={input} type="file" multiple hidden onChange={(e) => { if (e.target.files) upload(e.target.files); e.target.value = ""; }} />
        </div>}
      </div>
      {creating && (
        <form onSubmit={create} className="border-b border-term-line px-3 py-2">
          <label className="sr-only" htmlFor="new-file-name">{c.new_file_name}</label>
          <input id="new-file-name" autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="notes/todo.md"
            onKeyDown={(e) => { if (e.key === "Escape") setCreating(false); }}
            className="w-full rounded-tile border border-term-line bg-term-bg px-2 py-1 font-mono text-label text-term-text outline-none focus:border-term-path" />
        </form>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto py-1 font-mono text-label" role="tree" aria-label={c.home_header}>
        {dragging ? <p className="px-3 py-6 text-center text-term-path">{fill(c.drop_here, { path: "~/" })}</p>
          : <TreeLevel sessionId={sessionId} dir="" depth={0} openPath={openPath} onOpen={onOpen} />}
      </div>
      {extra}
      {!readOnly && <div className="space-y-2 border-t border-term-line px-3 py-3">
        <p className="text-caption text-term-text opacity-70">{kind === "linux" ? c.linux_foot : kind === "ai_notebook" ? c.notebook_foot : kind === "cloud" ? c.cloud_foot : c.docker_foot}</p>
        <FolderLink sessionId={sessionId} onMessage={onMessage} />
        <button type="button" onClick={downloadAll} className="flex w-full items-center justify-center gap-1.5 rounded-tile border border-term-line py-1.5 text-label hover:bg-term-line" data-testid="download-all">
          <Download className="h-3.5 w-3.5" aria-hidden />{c.download_all}
        </button>
      </div>}
    </aside>
  );
}

function TreeLevel({ sessionId, dir, depth, openPath, onOpen }: { sessionId: string; dir: string; depth: number; openPath?: string; onOpen: (p: string) => void }) {
  const { data } = useTree(sessionId, dir);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  if (!data) return null;
  return (
    <ul role="group">
      {[...data.entries].sort((x, y) => Number(x.name.startsWith(".")) - Number(y.name.startsWith("."))).map((e) => {
        const path = join(dir, e.name);
        const dim = e.name.startsWith(".");
        const pad = { paddingLeft: `${12 + depth * 14}px` };
        if (e.type === "dir") {
          const isOpen = open[path] ?? (depth === 0 && !dim);   // top-level folders start open, as in p4 and p5
          return (
            <li key={path} role="treeitem" aria-expanded={isOpen} aria-selected={false}>
              <button type="button" style={pad} onClick={() => setOpen((o) => ({ ...o, [path]: !isOpen }))}
                className={cn("flex w-full items-center gap-1 py-1 pr-2 text-left hover:bg-term-line", dim && "opacity-60")}>
                {isOpen ? <ChevronDown className="h-3.5 w-3.5 flex-shrink-0" aria-hidden /> : <ChevronRight className="h-3.5 w-3.5 flex-shrink-0" aria-hidden />}
                <Folder className="h-3.5 w-3.5 flex-shrink-0 text-term-path" aria-hidden />
                <span className="truncate">{e.name}/</span>
              </button>
              {isOpen && <TreeLevel sessionId={sessionId} dir={path} depth={depth + 1} openPath={openPath} onOpen={onOpen} />}
            </li>
          );
        }
        const active = openPath === path;
        return (
          <li key={path} role="treeitem" aria-selected={active}>
            <button type="button" style={{ paddingLeft: `${30 + depth * 14}px` }} onClick={() => onOpen(path)} data-testid={`file-${path}`}
              className={cn("flex w-full items-center gap-1 py-1 pr-2 text-left hover:bg-term-line", active && "bg-term-line text-term-prompt", dim && !active && "opacity-60")}>
              <File className="h-3.5 w-3.5 flex-shrink-0" aria-hidden />
              <span className="truncate">{e.name}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
