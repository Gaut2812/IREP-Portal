"use client";

import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { Check, Copy, FileCode2, Maximize2, MessageSquarePlus, Minimize2, PanelLeft } from "lucide-react";
import { fetchApi } from "@/lib/api";
import { base, errorText, field, primary, secondary, type Detail, type Side } from "./model";

type Line = { kind: "hunk" | "add" | "remove" | "context"; text: string; old?: number; new?: number };
function parse(patch: string): Line[] {
  let old = 0,
    next = 0;
  return patch.split("\n").map((row) => {
    const match = row.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (match) {
      old = +match[1];
      next = +match[2];
      return { kind: "hunk", text: row };
    }
    if ((!old && !next) || !/^[ +\-]/.test(row)) return { kind: "hunk", text: row };
    const text = row.slice(1);
    if (row.startsWith("+")) return { kind: "add", text, new: next++ };
    if (row.startsWith("-")) return { kind: "remove", text, old: old++ };
    return { kind: "context", text, old: old++, new: next++ };
  });
}

// Pair adjacent deletion and insertion blocks without losing the hunk's two line counters.
function align(lines: Line[], split: boolean) {
  const rows: { left?: Line; right?: Line }[] = [];
  for (let i = 0; i < lines.length;) {
    const l = lines[i];
    if (!split || l.kind === "hunk" || l.kind === "context") {
      rows.push({ left: l, right: split && l.kind === "context" ? l : undefined });
      i++;
      continue;
    }
    const left: Line[] = [],
      right: Line[] = [];
    while (lines[i]?.kind === "remove") left.push(lines[i++]);
    while (lines[i]?.kind === "add") right.push(lines[i++]);
    for (let j = 0; j < Math.max(left.length, right.length); j++) rows.push({ left: left[j], right: right[j] });
  }
  return rows;
}

function Syntax({ text }: { text: string }) {
  const tokens = text.split(
    /(\/\/.*|#.*|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\b(?:def|class|if|else|elif|None|True|False|for|while|import|from|export|async|await|try|except|catch|throw|return|raise|new|function|const|var|let|int|public|private|static|void|boolean|true|false|null|interface|type|in|and|or|not|\d+)\b)/g,
  );
  return (
    <>
      {tokens.map((s, i) =>
        i % 2 === 0 ? (
          s
        ) : (
          <span
            key={i}
            className={
              /^(#|\/\/)/.test(s)
                ? "text-muted italic"
                : /^["']/.test(s)
                  ? "text-success"
                  : /^\d/.test(s)
                    ? "text-[var(--tr-text)]"
                    : "text-violet font-semibold"
            }
          >
            {s}
          </span>
        ),
      )}
    </>
  );
}

interface Target {
  side: Side;
  line: number;
}

export default function Diff({ data, refresh }: { data: Detail; refresh?: () => void }) {
  const [index, setIndex] = useState(0);
  const [split, setSplit] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [full, setFull] = useState(false);
  const [copied, setCopied] = useState(false);
  const [target, setTarget] = useState<Target>();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const ref = useRef<HTMLDialogElement>(null);
  const files = data.files;
  const file = files[index] || files[0];
  const lines = useMemo(() => parse(file?.diff_content || ""), [file]);
  const rows = useMemo(() => align(lines, split), [lines, split]);
  useEffect(() => {
    if (full) ref.current?.showModal();
  }, [full]);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);
  if (!file)
    return <p className="py-10 text-center text-muted">No changed files are available for this revision.</p>;
  const canComment = !!refresh && data.revision === data.pr.revision;
  const comments = data.comments.filter((c) => c.revision === data.revision && c.file_id === file.id);
  async function post() {
    if (!target || !note.trim() || busy) return;
    setBusy(true);
    setError("");
    try {
      await fetchApi(base + "/" + data.pr.id + "/comments", {
        method: "POST",
        body: JSON.stringify({
          file_id: file.id,
          revision: data.revision,
          side: target.side,
          line_number: target.line,
          comment_text: note,
        }),
      });
      setTarget(undefined);
      setNote("");
      refresh?.();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  function cell(l?: Line, side?: Side) {
    if (!l) return <div className="bg-surface-2" />;
    const s = side || (l.kind === "remove" ? "old" : "new");
    const n = l[s];
    const current = target?.line === n && target?.side === s;
    const related = comments.filter((c) => c.line_number === n && c.side === s);
    const color = {
      add: "bg-success-soft border-success-line",
      remove: "bg-danger-soft border-danger-line",
      context: "bg-surface border-transparent",
      hunk: "bg-[var(--tr-soft)] text-[var(--tr-text)] border-transparent",
    }[l.kind];
    return (
      <div className={"min-w-0 border-l-2 " + color}>
        <div className="flex font-mono text-[12.5px] leading-6 group">
          {!side && <span className="shrink-0 w-10 text-right text-muted select-none">{l.old}</span>}
          <span className="shrink-0 w-10 pr-2 text-right text-muted select-none">{side ? n : l.new}</span>
          {canComment && n != null ? (
            <button
              title="Add line comment"
              aria-label={`Comment on ${s} line ${n}`}
              className="shrink-0 grid place-items-center w-5 text-brand opacity-50 hover:opacity-100 focus:opacity-100"
              onClick={() => {
                setTarget({ side: s, line: n });
                setNote("");
                setError("");
              }}
            >
              <MessageSquarePlus size={14} />
            </button>
          ) : (
            <span className="w-2" />
          )}
          <span className="w-4 shrink-0 text-center select-none">
            {l.kind === "add" ? "+" : l.kind === "remove" ? "−" : ""}
          </span>
          <code className="whitespace-pre-wrap [overflow-wrap:anywhere] min-w-0 pr-2">
            <Syntax text={l.text} />
          </code>
        </div>
        {related.map((c) => (
          <div key={c.id} className="bg-[var(--tr-soft)] border-y border-line px-4 py-2 text-[13px]">
            <strong>{c.author_name}</strong>
            <p className="whitespace-pre-wrap">{c.comment_text}</p>
          </div>
        ))}
        {current && (
          <div className="bg-surface p-3 space-y-2">
            <label>
              Comment on line {n}
              <textarea
                autoFocus
                rows={2}
                maxLength={4000}
                className={field}
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </label>
            <div className="flex gap-2">
              <button className={primary} onClick={post} disabled={busy || !note.trim()}>
                Post comment
              </button>
              <button className={secondary} onClick={() => setTarget(undefined)}>
                Cancel
              </button>
            </div>
          </div>
        )}
      </div>
    );
  }
  const content = (
    <div className="text-ink [overflow-wrap:anywhere]">
      <div className="flex items-center flex-wrap gap-2 p-3 border-b border-line text-xs">
        <button
          className={secondary}
          onClick={() => setCollapsed(!collapsed)}
          aria-label="Toggle files"
          aria-expanded={!collapsed}
        >
          <PanelLeft size={16} />
        </button>
        <strong className="flex-1 min-w-[110px] font-mono">{file.filename}</strong>
        <div className="rounded-tile bg-surface-2 p-1 flex">
          {["Unified", "Side by side"].map((name, i) => (
            <button
              key={name}
              className={
                "rounded-tile py-1.5 px-2 font-semibold " +
                (split === !!i ? "text-brand bg-surface shadow-card" : "text-ink-soft")
              }
              aria-pressed={split === !!i}
              onClick={() => {
                setSplit(!!i);
                setTarget(undefined);
              }}
            >
              {name}
            </button>
          ))}
        </div>
        <button
          className={secondary}
          disabled={!file.diff_content && !file.source_text}
          title={file.source_text == null ? "Copy visible new-side lines" : "Copy source file"}
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(
                file.source_text ??
                  lines
                    .filter((l) => l.new != null)
                    .map((l) => l.text)
                    .join("\n"),
              );
              setCopied(true);
            } catch {
              setError("Clipboard unavailable. Select and copy the lines directly.");
            }
          }}
        >
          {copied ? <Check size={15} /> : <Copy size={15} />}
          {copied ? "Copied" : file.source_text == null ? "Copy lines" : "Copy code"}
        </button>
        <button
          aria-label={full ? "Exit full screen" : "Full screen"}
          className={secondary}
          onClick={() => setFull(!full)}
        >
          {full ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
        </button>
      </div>
      {error && (
        <p role="alert" className="text-danger px-4 py-2">
          {error}
        </p>
      )}
      <div className={collapsed ? "" : "grid lg:grid-cols-[minmax(160px,20%)_minmax(0,1fr)]"}>
        {!collapsed && (
          <aside className="bg-surface-2 p-2 border-r border-line">
            <p className="font-semibold text-ink-soft text-xs p-2">Changed files ({files.length})</p>
            {files.map((f, i) => (
              <button
                key={f.id}
                aria-pressed={index === i}
                className={
                  "w-full flex items-start gap-2 p-2 text-xs text-left rounded-tile " +
                  (index === i ? "text-brand bg-[var(--tr-soft)] font-semibold" : "hover:bg-surface-2")
                }
                onClick={() => {
                  setIndex(i);
                  setTarget(undefined);
                  setNote("");
                  setError("");
                  setCopied(false);
                }}
              >
                <FileCode2 className="shrink-0" size={16} />
                <span>
                  {f.filename}
                  <span className="block mt-1">
                    <span className="text-success">+{f.additions}</span>{" "}
                    <span className="text-danger">−{f.deletions}</span>
                  </span>
                </span>
              </button>
            ))}
          </aside>
        )}
        <div data-testid="code-diff" className="min-w-0">
          {split && (
            <div className="grid grid-cols-2 bg-surface-2 text-center py-2 text-xs font-semibold">
              <span>Before</span>
              <span>After</span>
            </div>
          )}
          {!file.diff_content ? (
            <p className="p-4 text-muted">No changes to display.</p>
          ) : (
            rows.map(({ left, right }, i) =>
              split && left?.kind !== "hunk" ? (
                <div key={i} className="grid grid-cols-2 divide-x divide-line">
                  {cell(left, "old")}
                  {cell(right, "new")}
                </div>
              ) : (
                <Fragment key={i}>{cell(left)}</Fragment>
              ),
            )
          )}
        </div>
      </div>
    </div>
  );
  return full ? (
    <dialog
      ref={ref}
      className="m-0 h-dvh max-h-none w-screen max-w-none bg-surface overscroll-contain"
      aria-label="Full screen diff"
      onCancel={() => setFull(false)}
    >
      {content}
    </dialog>
  ) : (
    content
  );
}
