"use client";
import { useRef, useState } from "react";
import { ChevronDown, ChevronRight, Download, File, FilePlus, Folder, FolderPlus, Copy, Pencil, RefreshCw, Save, Search, Trash2, Upload, X } from "lucide-react";
import type { editor as MonacoTypes } from "monaco-editor";
import { cn } from "@/lib/cn";
import { EDITOR_OPTIONS, MonacoEditor } from "../../components/workspace/monaco";
import { useAction, useLab, useLoad, type Item } from "./bridge";
import { another, claim, downloadFile, languageOf, uploadFiles, type Docs } from "./docs";
import { Bar, Tool } from "./kit";

function Level({ path, depth, dark, active, onOpen, turn, select, selected }: {
  path: string; depth: number; dark?: boolean; active?: string; onOpen: (path: string) => void; turn: number; select: (item: Item) => void; selected?: string;
}) {
  const { bridge } = useLab();
  const [open, setOpen] = useState<Set<string>>(new Set());
  const { data, error } = useLoad(() => bridge.ask<Item[]>("fs.list", { path }), path + ":" + turn, 5000);
  if (error) return <li className="px-2 text-caption text-danger">{error}</li>;
  return (data ?? []).filter((i) => ![".irep", ".gitlab-ci-local", ".venv", ".git", "node_modules", "__pycache__", ".ipynb_checkpoints"].includes(i.name)).map((item) => {
    const shown = open.has(item.path);
    const short = item.path.replace(/^\/workspace\//, "");
    return (
      <li key={item.path}>
        <button
          type="button"
          title={`${item.path}  ${item.mode}  ${item.owner}`}
          style={{ paddingLeft: 8 + depth * 14 }}
          className={cn("flex w-full items-center gap-1.5 py-1 pr-2 text-left text-label",
            dark ? "text-term-text hover:bg-term-line" : "text-ink-soft hover:bg-surface-2",
            (selected === item.path || active === short) && (dark ? "bg-term-line" : "bg-brand-soft text-brand"))}
          onClick={() => {
            select(item);
            if (!item.dir) return onOpen(short);
            const next = new Set(open);
            if (!next.delete(item.path)) next.add(item.path);
            setOpen(next);
          }}
        >
          {item.dir ? shown ? <ChevronDown size={13} /> : <ChevronRight size={13} /> : <span className="w-[13px]" />}
          {item.dir ? <Folder size={14} /> : <File size={14} />}
          <span className="truncate">{item.name}</span>
        </button>
        {item.dir && shown && (
          <ul><Level path={item.path} depth={depth + 1} dark={dark} active={active} onOpen={onOpen} turn={turn} select={select} selected={selected} /></ul>
        )}
      </li>
    );
  });
}

/** The real files of the workspace. */
export function Tree({ dark, active, onOpen, root = "", search }: { dark?: boolean; active?: string; onOpen: (path: string) => void; root?: string; search?: boolean }) {
  const { bridge, notify } = useLab();
  const { act } = useAction();
  const [turn, setTurn] = useState(0);
  const [selected, setSelected] = useState<Item>();
  const [find, setFind] = useState("");
  const [hits, setHits] = useState<{ file: string; line: string; text: string }[]>();
  const input = useRef<HTMLInputElement>(null);
  const folder = !selected ? root : selected.dir ? selected.path : selected.path.slice(0, selected.path.lastIndexOf("/"));
  const inside = (name: string) => (folder ? folder + "/" : "") + name;
  const after = () => setTurn((n) => n + 1);
  const make = (kind: "File" | "Folder") => {
    const name = prompt(kind + " name")?.trim();
    if (name) void act("make", async () => {
      const made = await claim(inside(name), (path) => bridge.ask(kind === "File" ? "fs.create" : "fs.mkdir", { path }), { openExisting: kind === "File" });
      after();
      if (made && kind === "File") onOpen(made.path.replace(/^\/workspace\//, ""));
    });
  };
  /** Rename or copy the selected item. */
  const place = (op: "fs.move" | "fs.copy", question: string, name?: string) => {
    if (!selected) return;
    const from = selected;
    const to = prompt(question, name ?? from.name)?.trim();
    if (to && to !== from.name) void act("move", async () => {
      await claim(from.path.slice(0, from.path.lastIndexOf("/") + 1) + to, (path) => bridge.ask(op, { path: from.path, to: path }));
      setSelected(undefined);
      after();
    });
  };
  return (
    <div className="flex h-full min-h-0 flex-col">
      <Bar dark={dark} className="gap-0 px-1">
        <Tool dark={dark} className="px-1.5" title="New file" onClick={() => make("File")}><FilePlus size={14} /></Tool>
        <Tool dark={dark} className="px-1.5" title="New folder" onClick={() => make("Folder")}><FolderPlus size={14} /></Tool>
        <Tool dark={dark} className="px-1.5" title="Upload files" onClick={() => input.current?.click()}><Upload size={14} /></Tool>
        <Tool dark={dark} className="px-1.5" title="Download" disabled={!selected || selected.dir} onClick={() => void act("download", () => downloadFile(bridge, selected!.path))}><Download size={14} /></Tool>
        <Tool dark={dark} className="px-1.5" title="Rename" disabled={!selected} onClick={() => place("fs.move", "New name")}><Pencil size={14} /></Tool>
        <Tool dark={dark} className="px-1.5" title="Copy" disabled={!selected} onClick={() => place("fs.copy", "Name of the copy", another(selected!.name))}><Copy size={14} /></Tool>
        <Tool dark={dark} className="px-1.5" title="Delete" disabled={!selected} onClick={() => {
          if (confirm("Delete " + selected!.path + "? This cannot be undone.")) void act("delete", async () => {
            await bridge.ask("fs.delete", { path: selected!.path });
            setSelected(undefined);
            after();
          });
        }}><Trash2 size={14} /></Tool>
        <Tool dark={dark} className="px-1.5" title="Refresh files" onClick={after}><RefreshCw size={14} /></Tool>
        <input ref={input} type="file" multiple hidden aria-label="Upload files" onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = "";
          void act("upload", async () => {
            await uploadFiles(bridge, files, folder, notify);
            notify("");
            after();
          });
        }} />
      </Bar>
      {search && (
        <form className="flex items-center gap-1 border-b border-line p-1.5" onSubmit={(e) => {
          e.preventDefault();
          if (!find) return setHits(undefined);
          void act("search", async () => {
            const { out } = await bridge.ask<{ out: string }>("exec", {
              cmd: 'grep -rnIiF -m 20 --exclude-dir={.git,.venv,.next,node_modules,__pycache__,.irep} -- "$(cat)" . | head -200', stdin: find });
            setHits(out.split("\n").filter(Boolean).map((row) => {
              const [, file, line, text] = row.match(/^\.\/(.*?):(\d+):(.*)$/) ?? [];
              return { file, line, text };
            }).filter((h) => h.file));
          });
        }}>
          <Search size={14} className="text-muted" />
          <input aria-label="Search in files" placeholder="Search in files" className="min-w-0 flex-1 text-label outline-none" value={find} onChange={(e) => {
            setFind(e.target.value);
            if (!e.target.value) setHits(undefined);
          }} />
        </form>
      )}
      <ul className="min-h-0 flex-1 overflow-auto py-1" aria-label="Files">
        {hits ? (
          <>
            <li className="px-2 text-caption text-muted">{hits.length} matches</li>
            {hits.map((h, i) => (
              <li key={i}>
                <button type="button" className="w-full px-2 py-1 text-left text-caption hover:bg-surface-2" onClick={() => onOpen(h.file)}>
                  <span className="text-brand">{h.file}:{h.line}</span> <span className="break-all">{h.text.trim().slice(0, 120)}</span>
                </button>
              </li>
            ))}
          </>
        ) : <Level path={root} depth={0} dark={dark} active={active} onOpen={onOpen} turn={turn} select={setSelected} selected={selected?.path} />}
      </ul>
    </div>
  );
}

const pictures: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp" };
/** Editor tabs. Ctrl+S saves. */
export function Editors({ docs, theme = "vs", extra, empty = "Open a file from the list.", onEditor }: {
  docs: Docs; theme?: string; extra?: React.ReactNode; empty?: string; onEditor?: (editor: MonacoTypes.IStandaloneCodeEditor) => void;
}) {
  const { act } = useAction();
  const { doc } = docs;
  const dark = theme === "vs-dark";
  const latest = useRef(docs);
  latest.current = docs; // eslint-disable-line react-hooks/refs -- read by a Monaco command, never during render
  const kind = pictures[doc?.path.split(".").at(-1)?.toLowerCase() ?? ""];
  return (
    <section aria-label="Editor" className="flex h-full min-h-0 min-w-0 flex-1 flex-col">
      <Bar dark={dark}>
        {docs.docs.map((d) => (
          <span key={d.path} className={cn("inline-flex h-7 shrink-0 items-center rounded-tile text-label",
            d.path === docs.active ? (dark ? "bg-term-line" : "bg-surface text-ink shadow-card") : "opacity-70")}>
            <button type="button" role="tab" aria-selected={d.path === docs.active} title={d.path} className="px-2" onClick={() => docs.setActive(d.path)}>
              {d.path.split("/").at(-1)}{d.text !== d.saved ? " •" : ""}
            </button>
            <button type="button" aria-label={"Close " + d.path} className="pr-1.5" onClick={() => docs.close(d.path)}><X size={13} /></button>
          </span>
        ))}
        <span className="ml-auto" />
        {extra}
        <Tool dark={dark} title="Save (Ctrl+S)" disabled={!doc || doc.text === doc.saved} onClick={() => void act("save", () => docs.save())}><Save size={14} /> Save</Tool>
      </Bar>
      <div className="min-h-0 flex-1">
        {!doc ? <p className="p-6 text-body text-muted">{empty}</p>
          : doc.binary !== undefined ? (
            kind ? (
              // eslint-disable-next-line @next/next/no-img-element -- from the workspace, not from a URL
              <img alt={doc.path} className="max-h-full max-w-full p-4" src={`data:${kind};base64,${doc.binary}`} />
            ) : <p className="p-6 text-body text-muted">This is a binary file. Download it to open it.</p>
          ) : (
            <MonacoEditor
              path={"file:///" + doc.path}
              language={languageOf(doc.path)}
              theme={theme}
              value={doc.text}
              options={EDITOR_OPTIONS}
              onChange={(text) => docs.edit(doc.path, text ?? "")}
              onMount={(editor, monaco) => {
                editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => void act("save", () => latest.current.save()));
                onEditor?.(editor);
              }}
            />
          )}
      </div>
    </section>
  );
}
