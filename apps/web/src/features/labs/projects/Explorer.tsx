import { useRef, useState } from "react";
import { FileCode2, Folder, FilePlus2, FolderPlus, Upload, FolderUp, Database, ImageIcon } from "lucide-react";
import { bytes, ext, pretty, size, type Entry } from "./model";
import { checkBook, createFile, download, encodeFiles, limits, upload, validate } from "./storage";
import s from "./studio.module.css";

export type Files = {
  files: Entry[];
  active: string;
  open: (path: string) => void;
  replace: (files: Entry[], next?: string) => void;
  fail: (e: unknown) => void;
  budget: number;
};
export function folders(files: Entry[]) {
  const paths = new Set<string>();
  for (const f of files) {
    const p = f.path.split("/");
    if (!f.folder) p.pop();
    while (p.length) {
      paths.add(p.join("/"));
      p.pop();
    }
  }
  return [...paths];
}
export default function Explorer({
  files,
  active,
  open,
  replace,
  fail,
  budget,
  search = false,
  datasets = false,
}: Files & { search?: boolean; datasets?: boolean }) {
  const [query, setQuery] = useState("");
  const [progress, setProgress] = useState<number>();
  const [closed, setClosed] = useState<string[]>([]);
  const [dir, setDir] = useState("");
  const pick = useRef<HTMLInputElement>(null);
  const folder = useRef<HTMLInputElement>(null);
  const dirs = folders(files);
  const prefix = dirs.includes(dir) ? dir + "/" : "";
  const items = files.filter(
    (f) => !f.folder && (!datasets || /csv|json|xlsx?|png|webp|jpg|txt|zip/.test(ext(f.path))),
  );
  const rows = [...dirs.map((path) => createFile(path, true)), ...items].sort((a, b) =>
    a.path.localeCompare(b.path),
  );
  const queryLower = query.toLowerCase();
  function add(isFolder: boolean) {
    const path = prompt(
      isFolder ? "New folder path" : "New file path",
      prefix + (isFolder ? "src" : "untitled.py"),
    );
    if (!path) return;
    try {
      const next = validate([...files, createFile(path, isFolder)], budget);
      replace(next, isFolder ? undefined : path);
      if (isFolder) setDir(path);
    } catch (e) {
      fail(e);
    }
  }
  async function action(f: Entry, a: string) {
    const group = (v: Entry) => v.path === f.path || v.path.startsWith(f.path + "/");
    const affected = files.filter(group);
    if (a === "Download") {
      if (f.folder) return download(f.path + ".json", JSON.stringify(await encodeFiles(affected)));
      return download(f.path, f.data ?? f.text);
    }
    if (a === "Delete") {
      if (confirm("Delete " + f.path + " and its contents?")) replace(files.filter((v) => !group(v)));
      return;
    }
    const target = prompt(a + " · enter full destination path", a === "Duplicate" ? "copy-" + f.path : f.path);
    if (!target || target === f.path) return;
    if (target.startsWith(f.path + "/")) throw new Error("Choose a destination outside this folder.");
    const next = [
      ...(a === "Duplicate" ? files : files.filter((v) => !group(v))),
      ...affected.map((v) => ({ ...v, path: target + v.path.slice(f.path.length) })),
    ];
    if (!f.folder && ext(target) === "ipynb") checkBook(f.text);
    replace(validate(next, budget), !f.folder ? target : undefined);
  }
  async function read(input: FileList) {
    setProgress(0);
    try {
      const entries = await upload(input, setProgress, prefix);
      replace(validate([...files, ...entries], budget), entries[0]?.path);
    } catch (e) {
      fail(e);
    } finally {
      setProgress(undefined);
    }
  }
  return (
    <div
      className="space-y-2"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        if (e.dataTransfer.files.length) void read(e.dataTransfer.files);
      }}
    >
      <div className="flex gap-1 flex-wrap">
        <button className={s.tool} title="New file" onClick={() => add(false)}>
          <FilePlus2 size={16} />
        </button>
        <button className={s.tool} title="New folder" onClick={() => add(true)}>
          <FolderPlus size={16} />
        </button>
        <button className={s.tool} title="Upload files" onClick={() => pick.current?.click()}>
          <Upload size={16} />
        </button>
        <button className={s.tool} title="Upload folder" onClick={() => folder.current?.click()}>
          <FolderUp size={16} />
        </button>
        <input
          hidden
          aria-label="Upload files"
          multiple
          type="file"
          ref={pick}
          onChange={(e) => {
            if (e.target.files) void read(e.target.files);
            e.target.value = "";
          }}
        />
        <input
          hidden
          multiple
          type="file"
          ref={folder}
          {...{ webkitdirectory: "" }}
          onChange={(e) => {
            if (e.target.files) void read(e.target.files);
            e.target.value = "";
          }}
        />
      </div>
      <input
        className={s.field + " w-full"}
        aria-label="Search files"
        placeholder={search ? "Find text in files" : "Filter files"}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {dirs.length > 0 && (
        <select
          className={s.field + " w-full"}
          aria-label="Destination folder"
          value={prefix ? dir : ""}
          onChange={(e) => setDir(e.target.value)}
        >
          <option value="">Project root</option>
          {dirs.map((d) => (
            <option key={d}>{d}</option>
          ))}
        </select>
      )}
      {progress !== undefined && <progress value={progress} max={100} />}
      {rows
        .filter((f) =>
          query
            ? f.path.toLowerCase().includes(queryLower) || (search && f.text.toLowerCase().includes(queryLower))
            : !closed.some((p) => f.path.startsWith(p + "/")),
        )
        .map((f) => {
          const Icon = f.folder ? Folder : ext(f.path) === "csv" ? Database : f.data ? ImageIcon : FileCode2;
          return (
            <div key={f.path} className="flex items-center gap-1">
              <button
                title={f.path}
                className={s.tool + " flex-1 !justify-start !shrink min-w-0"}
                style={{ paddingLeft: 4 + Math.min(5, f.path.split("/").length - 1) * 10 }}
                aria-pressed={active === f.path}
                onClick={() =>
                  f.folder
                    ? setClosed(closed.includes(f.path) ? closed.filter((v) => v !== f.path) : [...closed, f.path])
                    : open(f.path)
                }
              >
                <Icon size={15} className="shrink-0" />
                <span className="truncate">{f.path.split("/").at(-1)}</span>
              </button>
              <small className="text-caption opacity-75">
                {f.folder ? (closed.includes(f.path) ? "+" : "−") : pretty(size(f))}
              </small>
              <select
                aria-label={"Actions for " + f.path}
                className="w-6"
                value=""
                onChange={(e) => void action(f, e.target.value).catch(fail)}
              >
                <option value="" disabled>
                  ⋮
                </option>
                {["Rename", "Move", "Duplicate", "Download", "Delete"].map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
            </div>
          );
        })}
      <p className="text-caption opacity-75 pt-3 border-t border-slate-400/30">
        Drop files here · {pretty(bytes(files))} used. {limits}
      </p>
    </div>
  );
}
