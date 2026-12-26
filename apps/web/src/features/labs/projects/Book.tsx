import { memo, useEffect, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  ClipboardPaste,
  Copy,
  CopyPlus,
  GripVertical,
  Play,
  Scissors,
  Trash2,
} from "lucide-react";
import { newCell, newCellId, serializeNotebook, type NbCell } from "../notebook/nbformat";
import { MonacoEditor, EDITOR_OPTIONS } from "../components/workspace/monaco";
import Outputs from "../components/notebook/Outputs";
import NbMarkdown from "../components/notebook/NbMarkdown";
import { checkBook } from "./storage";
import { Chart, DataTable } from "./DataView";
import type { Engine } from "./useRuntime";
import s from "./studio.module.css";

const StaticCode = memo(function StaticCode({ source }: { source: string }) {
  return (
    <div className="whitespace-pre-wrap break-words font-mono text-body leading-6">
      {source.split("\n").map((line, n) => (
        <div key={n}>
          <span className="mr-4 opacity-60 select-none">{n + 1}</span>
          {line
            .split(
              /(#[^\n]*|"[^"]*"|'[^']*'|\b(?:import|from|as|def|return|if|else|for|while|in|class|with|True|False|None)\b)/g,
            )
            .map((part, i) =>
              i % 2 ? (
                <span
                  key={i}
                  className={part.startsWith("#") ? "opacity-70" : /^['"]/.test(part) ? s.literal : s.keyword}
                >
                  {part}
                </span>
              ) : (
                part
              ),
            )}
        </div>
      ))}
    </div>
  );
});

export default function Book({
  text,
  change,
  engine,
  dark,
  fail,
  canStart,
}: {
  canStart: boolean;
  text: string;
  change: (value: string) => void;
  engine: Engine;
  dark: boolean;
  fail: (e: unknown) => void;
}) {
  const [book, setBook] = useState(() => checkBook(text));
  const [selected, setSelected] = useState(0);
  const [edit, setEdit] = useState(false);
  const [clip, setClip] = useState<NbCell>();
  const [collapsed, setCollapsed] = useState<string[]>([]);
  const [running, setRunning] = useState(false);
  const latest = useRef(book);
  const live = useRef(true);
  const count = useRef(Math.max(0, ...book.cells.map((c) => c.execution_count ?? 0)));
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const { cells } = book;
  function update(next: NbCell[]) {
    if (next.length > 500) {
      fail(new Error("Maximum 500 cells."));
      return;
    }
    const value = { ...book, cells: next };
    latest.current = value;
    setBook(value);
    change(serializeNotebook(value));
  }
  function insert(c: NbCell, i = selected + 1) {
    const next = cells.slice();
    const index = Math.min(i, next.length);
    next.splice(index, 0, { ...c, id: newCellId() });
    update(next);
    setSelected(index);
    setEdit(true);
  }
  function move(from: number, to: number) {
    if (from < 0 || from >= cells.length || to < 0 || to >= cells.length) return;
    const next = cells.slice();
    next.splice(to, 0, next.splice(from, 1)[0]);
    update(next);
    setSelected(to);
    setEdit(false);
  }
  function remove(i: number) {
    update(cells.filter((_, n) => n !== i));
    setSelected(Math.max(0, i - 1));
    setEdit(false);
  }
  async function run(group: NbCell[], advance = false) {
    if (running) return;
    setEdit(false);
    setRunning(true);
    try {
      for (const c of group) {
        if (!live.current) return;
        if (c.cell_type !== "code") continue;
        const result = await engine.execute({ kind: "notebook", source: c.source });
        if (!result || !live.current) break;
        update(
          latest.current.cells.map((row) =>
            row.id !== c.id || row.source !== c.source
              ? row
              : {
                  ...row,
                  execution_count: ++count.current,
                  metadata: { ...row.metadata, irep_demo_ms: result.duration },
                  outputs: [
                    { output_type: "stream", name: result.error ? "stderr" : "stdout", text: result.text },
                  ],
                },
          ),
        );
        if (result.error) break;
      }
      if (advance) setSelected(Math.min(cells.length - 1, selected + 1));
    } finally {
      if (live.current) setRunning(false);
    }
  }
  function runAt(index: number, advance: boolean) {
    const cell = latest.current.cells[index];
    if (cell) void runRef.current([cell], advance);
  }
  function setSource(id: string, value: string) {
    update(latest.current.cells.map((row) => (row.id === id ? { ...row, source: value } : row)));
  }
  const runRef = useRef(run);
  useEffect(() => {
    runRef.current = run;
  });
  const rendered = [];
  for (const [i, c] of cells.entries()) {
    const code = c.cell_type === "code",
      fold = collapsed.includes(c.id);
    const demo = c.outputs?.some(
      (o) => o.output_type === "stream" && o.text.startsWith("Demo output · Training complete"),
    );
    rendered.push(
      <article
        id={"cell-" + i}
        className={s.cell}
        key={c.id}
        aria-current={selected === i}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          const from = e.dataTransfer.getData("application/irep-cell");
          if (from) move(Number(from), i);
        }}
      >
        <div className={s.strip}>
          <span
            draggable
            onDragStart={(e) => e.dataTransfer.setData("application/irep-cell", String(i))}
            title="Drag to reorder"
            className="cursor-grab"
          >
            <GripVertical size={16} />
          </span>
          <button
            className={s.tool}
            title="Toggle cell"
            onClick={() => setCollapsed(fold ? collapsed.filter((x) => x !== c.id) : [...collapsed, c.id])}
          >
            {fold ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
          </button>
          <button
            className={s.tool + " text-action"}
            disabled={running}
            title="Run this cell"
            onClick={() => {
              setSelected(i);
              void run([c]);
            }}
          >
            <Play size={15} />
          </button>
          <button
            className={s.tool + " mr-auto"}
            onClick={() => {
              setSelected(i);
              setEdit(!edit || selected !== i);
            }}
          >
            {code
              ? "Code [" + (c.execution_count ?? " ") + "]"
              : selected === i && edit
                ? "Preview"
                : "Edit " + c.cell_type}
          </button>
          {c.outputs?.length && typeof c.metadata.irep_demo_ms === "number" ? (
            <span>{c.metadata.irep_demo_ms} ms</span>
          ) : null}
          <button className={s.tool} disabled={!i} title="Move cell up" onClick={() => move(i, i - 1)}>
            <ArrowUp size={14} />
          </button>
          <button
            className={s.tool}
            disabled={i === cells.length - 1}
            title="Move cell down"
            onClick={() => move(i, i + 1)}
          >
            <ArrowDown size={14} />
          </button>
          <button className={s.tool} title="Copy cell" onClick={() => setClip(c)}>
            <Copy size={14} />
          </button>
          <button
            className={s.tool}
            title="Cut cell"
            onClick={() => {
              setClip(c);
              remove(i);
            }}
          >
            <Scissors size={14} />
          </button>
          <button className={s.tool} title="Duplicate cell" onClick={() => insert(c, i + 1)}>
            <CopyPlus size={14} />
          </button>
          <button className={s.tool} title="Delete cell" onClick={() => remove(i)}>
            <Trash2 size={14} />
          </button>
        </div>
        {!fold && (
          <>
            {selected === i && edit ? (
              <MonacoEditor
                height={Math.max(92, Math.min(430, (c.source.split("\n").length + 2) * 21))}
                language={code ? "python" : "markdown"}
                theme={dark ? "vs-dark" : "light"}
                defaultValue={c.source}
                options={{
                  ...EDITOR_OPTIONS,
                  wordWrap: "on",
                  ariaLabel: "Edit cell " + (i + 1),
                  fixedOverflowWidgets: true,
                }}
                onMount={(ed, m) => {
                  ed.focus();
                  ed.addCommand(m.KeyMod.Shift | m.KeyCode.Enter, () => runAt(i, true));
                  ed.addCommand(m.KeyMod.CtrlCmd | m.KeyCode.Enter, () => runAt(i, false));
                  ed.addCommand(
                    m.KeyCode.Escape,
                    () => setEdit(false),
                    "!suggestWidgetVisible && !findWidgetVisible",
                  );
                }}
                onChange={(value) => setSource(c.id, value ?? "")}
              />
            ) : (
              <div
                role="button"
                tabIndex={0}
                className="cursor-text p-4 min-h-14"
                onClick={() => {
                  setSelected(i);
                  setEdit(true);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    setSelected(i);
                    setEdit(true);
                  }
                }}
              >
                {code ? (
                  <StaticCode source={c.source || "Click to write code…"} />
                ) : (
                  <NbMarkdown text={c.source || "_Click to edit Markdown_"} attachments={c.extra.attachments} />
                )}
              </div>
            )}
            {!!c.outputs?.length && (
              <div className={s.output}>
                <span className="text-caption text-term-prompt">Saved output · unverified</span>
                <Outputs outputs={c.outputs} practice={false} />
                {demo && (
                  <>
                    <progress value={100} max={100} /> <span>Demo training · loss by epoch</span>
                    <Chart values={[0.92, 0.77, 0.53, 0.4, 0.24, 0.18, 0.11]} />
                    <DataTable
                      rows={[
                        ["Split", "Samples", "Accuracy"],
                        ["Train", "800", "96%"],
                        ["Validation", "200", "93.4%"],
                      ]}
                    />
                  </>
                )}
              </div>
            )}
          </>
        )}
      </article>,
    );
  }
  return (
    <div className={s.section}>
      <div className={s.strip}>
        <button className={s.tool} onClick={() => insert(newCell("code"))}>
          + Code
        </button>
        <button className={s.tool} onClick={() => insert(newCell("markdown"))}>
          + Markdown
        </button>
        <button
          className={s.tool}
          disabled={running || !cells[selected]}
          onClick={() => run([cells[selected]], true)}
        >
          Run cell
        </button>
        <button className={s.tool} disabled={running} onClick={() => run(cells)}>
          Run all
        </button>
        <button className={s.tool} disabled={running || !selected} onClick={() => run(cells.slice(0, selected))}>
          Run above
        </button>
        <button
          className={s.tool}
          disabled={running || selected >= cells.length - 1}
          onClick={() => run(cells.slice(selected + 1))}
        >
          Run below
        </button>
        <button className={s.tool} disabled={!running} onClick={() => engine.act("interrupt")}>
          Interrupt
        </button>
        <button className={s.tool} disabled={!canStart} onClick={() => engine.act("restart")}>
          Restart runtime
        </button>
        <button
          className={s.tool}
          onClick={() =>
            update(cells.map((c) => (c.cell_type === "code" ? { ...c, execution_count: null, outputs: [] } : c)))
          }
        >
          Clear outputs
        </button>
        <button className={s.tool} disabled={!clip} onClick={() => clip && insert(clip)}>
          <ClipboardPaste size={14} />
          Paste
        </button>
      </div>
      <div className="overflow-auto flex-1 px-2 py-4 sm:px-6">
        {!cells.length && <p>Start with a code or Markdown cell.</p>}
        {rendered}
      </div>
    </div>
  );
}
