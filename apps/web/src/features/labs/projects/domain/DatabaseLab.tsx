"use client";
import { useMemo, useRef, useState } from "react";
import { ReactFlow, Background, Controls, Handle, MarkerType, Position, type NodeProps, type Node } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { ChevronDown, ChevronRight, Database, FileDown, FileUp, Key, Play, Plus, RefreshCw, Square, Table2 } from "lucide-react";
import type { editor as MonacoTypes } from "monaco-editor";
import { cn } from "@/lib/cn";
import { download } from "../storage";
import { q, useAction, useLab, useLoad } from "./bridge";
import { claim, useDocs } from "./docs";
import { Editors } from "./Files";
import { Bar, Tool, Wrong } from "./kit";

type Server = { engine: Engine; name: string; version?: string; error?: string; databases: string[] };
type Engine = "postgres" | "mysql" | "sqlite";
type Column = { name: string; type: string; null: boolean; default: string | null; primary: boolean };
type TableInfo = { schema: string; name: string; kind: string; rows: number | null; columns: Column[]; keys: { column: string; table: string; target: string }[]; indexes: string[] };
type Value = string | number | boolean | null;
type Result = { sql: string; ms: number; columns?: string[]; rows?: Value[][]; more?: boolean; count?: number; affected?: number; tag?: string; error?: string };
type Place = { engine: Engine; db: string };

const mark = (engine: Engine, name: string) => (engine === "mysql" ? "`" + name.replaceAll("`", "``") + "`" : '"' + name.replaceAll('"', '""') + '"');
const full = (place: Place, t: TableInfo) => (t.schema && t.schema !== "public" ? mark(place.engine, t.schema) + "." : "") + mark(place.engine, t.name);
export function toCsv(columns: string[], rows: Value[][]) {
  const cell = (v: Value) => (v === null ? "" : /[",\n\r]/.test(String(v)) ? '"' + String(v).replaceAll('"', '""') + '"' : String(v));
  return [columns, ...rows].map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}

function TableNode({ data }: NodeProps<Node<{ table: TableInfo }>>) {
  const t = data.table;
  return (
    <div className="min-w-44 rounded-tile border border-line-strong bg-surface text-caption shadow-card">
      <Handle type="target" position={Position.Left} />
      <p className="rounded-t-tile bg-brand-soft px-2 py-1 font-semibold text-brand">{t.name}</p>
      {t.columns.map((c) => <p key={c.name} className="flex justify-between gap-3 px-2 py-0.5"><span>{c.primary ? "🔑 " : ""}{c.name}</span><span className="text-muted">{c.type}</span></p>)}
      <Handle type="source" position={Position.Right} />
    </div>
  );
}
const nodeTypes = { table: TableNode };
function Diagram({ tables }: { tables: TableInfo[] }) {
  const { nodes, edges } = useMemo(() => {
    const across = Math.ceil(Math.sqrt(tables.length));
    return {
      nodes: tables.map((t, i) => ({ id: t.name, type: "table", data: { table: t }, position: { x: (i % across) * 300, y: Math.floor(i / across) * 240 } })),
      edges: tables.flatMap((t) => t.keys.map((k) => ({ id: t.name + k.column, source: t.name, target: k.table, label: k.column + " → " + k.target, markerEnd: { type: MarkerType.ArrowClosed } }))),
    };
  }, [tables]);
  return <div className="h-full" data-testid="relationships"><ReactFlow key={tables.map((t) => t.name).join()} defaultNodes={nodes} defaultEdges={edges} nodeTypes={nodeTypes} fitView><Background /><Controls showInteractive={false} /></ReactFlow></div>;
}

function Results({ results }: { results: Result[] }) {
  const [chosen, setChosen] = useState<number>();
  const last = results.findLastIndex((r) => r.columns || r.error);
  const index = chosen ?? (last < 0 ? results.length - 1 : last);
  const r = results[index];
  if (!r) return <p className="p-4 text-label text-muted">Run a query to see its results. Ctrl+Enter runs the selection, or everything.</p>;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <Bar>
        {results.length > 1 && results.map((x, i) => <Tool key={i} active={i === index} title={x.sql} onClick={() => setChosen(i)}>{x.error ? "Error" : x.columns ? "Result" : x.tag?.split(" ")[0]} {i + 1}</Tool>)}
        <span role="status" className="ml-auto whitespace-nowrap px-2 text-label text-muted" data-testid="query-status">
          {r.error ? "Failed" : r.columns ? `${r.rows!.length}${r.more ? "+" : ""} rows` : `${r.tag} · ${r.affected} rows affected`} · {r.ms} ms
        </span>
        {r.columns && <Tool onClick={() => download("result.csv", toCsv(r.columns!, r.rows!))}><FileDown size={14} /> Export CSV</Tool>}
      </Bar>
      {r.error ? <pre role="alert" className="overflow-auto whitespace-pre-wrap p-3 font-mono text-label text-danger">{r.error}</pre> : r.columns ? (
        <div className="min-h-0 flex-1 overflow-auto">
          <table className="border-collapse text-label" data-testid="results">
            <thead className="sticky top-0 bg-surface-2"><tr><th className="border border-line px-2 text-muted">#</th>{r.columns.map((c, i) => <th key={i} className="whitespace-nowrap border border-line px-3 py-1 text-left font-medium">{c}</th>)}</tr></thead>
            <tbody>{r.rows!.map((row, i) => (
              <tr key={i} className="hover:bg-surface-2"><td className="border border-line px-2 text-right text-muted">{i + 1}</td>
                {row.map((v, j) => <td key={j} className={cn("max-w-md truncate whitespace-nowrap border border-line px-3 py-1", typeof v === "number" && "text-right tabular-nums")} title={String(v)}>{v === null ? <i className="text-subtle">NULL</i> : String(v)}</td>)}</tr>
            ))}</tbody>
          </table>
          {r.more && <p className="p-2 text-caption text-muted">The first 1,000 rows are shown. Add LIMIT or a filter for others.</p>}
        </div>
      ) : <p className="p-3 text-label text-success">{r.tag} finished.</p>}
    </div>
  );
}

export default function DatabaseLab() {
  const { bridge, notify } = useLab();
  const { busy, act } = useAction();
  const docs = useDocs("database");
  const [place, setPlace] = useState<Place>({ engine: "postgres", db: "postgres" });
  const [open, setOpen] = useState<Set<string>>(new Set(["postgres"]));
  const [table, setTable] = useState("");
  const [results, setResults] = useState<{ turn: number; list: Result[] }>({ turn: 0, list: [] });
  const [transaction, setTransaction] = useState(false);
  const [side, setSide] = useState<"table" | "diagram" | "">("table");
  const [editor, setEditor] = useState<MonacoTypes.IStandaloneCodeEditor>();
  const csv = useRef<HTMLInputElement>(null);
  const { data: servers, error, refresh: again } = useLoad(() => bridge.ask<Server[]>("sql", { action: "databases" }), "servers", 8000);
  const schema = useLoad(() => bridge.ask<TableInfo[]>("sql", { action: "schema", ...place }), place.engine + "/" + place.db);
  const { data: scripts, refresh: reread } = useLoad(() => bridge.ask<{ rel: string }[]>("fs.find", { ext: [".sql"] }), "scripts", 8000);
  const tables = schema.data ?? [];
  const shown = tables.find((t) => t.name === table);
  const refresh = () => {
    again();
    schema.refresh();
  };
  const run = (source: string) => act("query", async () => {
    const reply = await bridge.ask<{ results: Result[]; transaction: boolean }>("sql", { action: "run", ...place, source });
    setResults((r) => ({ turn: r.turn + 1, list: reply.results }));
    setTransaction(reply.transaction);
    if (reply.results.some((r) => !r.columns)) refresh();
  });
  const execute = async () => {
    const range = editor?.getSelection();
    const part = range ? (editor?.getModel()?.getValueInRange(range) ?? "") : "";
    const doc = docs.now();
    if (doc && doc.text !== doc.saved) await docs.save();
    await run(part.trim() ? part : (doc?.text ?? ""));
  };
  const latest = useRef(execute);
  latest.current = execute; // eslint-disable-line react-hooks/refs -- read by a key handler only
  const create = (engine: Engine) => {
    const name = prompt(engine === "sqlite" ? "File name" : "Database name")?.trim();
    if (!name) return;
    if (!/^[A-Za-z_][\w.-]{0,60}$/.test(name)) return notify("Use letters, digits and _ for the name.");
    void act("create", async () => {
      const db = engine === "sqlite" ? name.replace(/(\.\w+)?$/, ".sqlite") : name;
      const reply = await bridge.ask<{ results: Result[] }>("sql", engine === "sqlite" ? { action: "run", engine, db, source: "PRAGMA user_version = 1" } : { action: "run", engine, db: null, source: "CREATE DATABASE " + mark(engine, name) });
      if (reply.results[0]?.error) throw Error(reply.results[0].error);
      setPlace({ engine, db });
      again();
    });
  };
  const dump = () => act("dump", async () => {
    const file = "backup-" + place.db.replace(/\W/g, "-") + ".sql";
    await bridge.run(
      place.engine === "postgres" ? `/usr/lib/postgresql/*/bin/pg_dump -h /tmp -U student --inserts ${q(place.db)} > ${q(file)}`
        : place.engine === "mysql" ? `mariadb-dump --no-defaults -S /tmp/mysql.sock -u root ${q(place.db)} > ${q(file)}` : `sqlite3 ${q(place.db)} .dump > ${q(file)}`, 60);
    reread();
    notify("Saved the database as " + file + " in the project. It is part of your submission.");
  });
  return (
    <div className="flex min-h-0 flex-1 bg-surface text-body text-ink" data-testid="database-lab">
      <aside className="flex w-64 shrink-0 flex-col border-r border-line" aria-label="Database explorer">
        <Bar><span className="px-1 font-medium">Database explorer</span><Tool className="ml-auto" title="Refresh databases" onClick={refresh}><RefreshCw size={14} /></Tool></Bar>
        <div className="min-h-0 flex-1 overflow-auto py-1 text-label">
          {error && <Wrong>{error}</Wrong>}
          {servers?.map((s) => (
            <div key={s.engine}>
              <div className="flex items-center gap-1 px-2 py-1">
                <button type="button" className="flex min-w-0 flex-1 items-center gap-1 text-left font-medium" onClick={() => setOpen((o) => { const n = new Set(o); if (!n.delete(s.engine)) n.add(s.engine); return n; })}>
                  {open.has(s.engine) ? <ChevronDown size={13} /> : <ChevronRight size={13} />}<span className="truncate" title={s.version}>{s.name}</span>
                  <span className={cn("ml-1 size-1.5 shrink-0 rounded-full", s.error ? "bg-danger-fill" : "bg-success-fill")} />
                </button>
                <button type="button" title={"New " + s.name + " database"} onClick={() => create(s.engine)}><Plus size={14} /></button>
              </div>
              {open.has(s.engine) && (s.error ? <p className="px-6 text-caption text-danger">Starting, or not available. {s.error}</p> : s.databases.map((db) => {
                const here = place.engine === s.engine && place.db === db;
                return (
                  <div key={db}>
                    <button type="button" aria-pressed={here} className={cn("flex w-full items-center gap-1.5 py-1 pl-6 pr-2 text-left hover:bg-surface-2", here && "bg-brand-soft text-brand")} onClick={() => { setPlace({ engine: s.engine, db }); setTable(""); setTransaction(false); }}>
                      <Database size={13} /> <span className="truncate">{db}</span>
                    </button>
                    {here && tables.map((t) => (
                      <button type="button" key={t.schema + t.name} aria-pressed={t.name === table} className={cn("flex w-full items-center gap-1.5 py-1 pl-11 pr-2 text-left hover:bg-surface-2", t.name === table && "text-brand")}
                        onClick={() => { setTable(t.name); setSide("table"); }} onDoubleClick={() => void run(`SELECT * FROM ${full(place, t)} LIMIT 200`)}>
                        <Table2 size={13} /> <span className="truncate">{t.name}</span>{t.kind === "view" && <span className="text-caption text-muted">view</span>}
                      </button>
                    ))}
                    {here && !tables.length && <p className="pl-11 text-caption text-muted">{schema.error || (schema.data ? "No tables yet" : "Loading…")}</p>}
                  </div>
                );
              }))}
            </div>
          ))}
          {!servers && !error && <p className="p-3 text-muted">Connecting to the databases…</p>}
          <p className="mt-3 px-2 font-medium">SQL scripts</p>
          {scripts?.map((f) => <button type="button" key={f.rel} className={cn("block w-full truncate py-1 pl-6 pr-2 text-left hover:bg-surface-2", docs.active === f.rel && "bg-brand-soft text-brand")} onClick={() => void docs.open(f.rel)}>{f.rel}</button>)}
          <button type="button" className="py-1 pl-6 text-brand" onClick={() => {
            const name = prompt("Script name", "query.sql")?.trim();
            if (name) void act("script", async () => {
              const made = await claim(name.endsWith(".sql") ? name : name + ".sql", (path) => bridge.ask("fs.create", { path }), { openExisting: true });
              reread();
              if (made) await docs.open(made.path);
            });
          }}>+ New script</button>
        </div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <Bar>
          {busy === "query" ? (
            <Tool className="bg-danger text-white hover:bg-danger" onClick={() => void bridge.ask("sql", { action: "cancel", ...place })}><Square size={13} /> Cancel</Tool>
          ) : <Tool className="bg-action text-white hover:bg-action-hover" disabled={!!busy || !docs.doc} title="Run (Ctrl+Enter)" onClick={() => void execute()}><Play size={13} /> Run</Tool>}
          <span className="px-2 text-label text-muted" data-testid="target">{place.engine === "mysql" ? "MariaDB" : place.engine === "postgres" ? "PostgreSQL" : "SQLite"} · {place.db}</span>
          <Tool disabled={!!busy || transaction} onClick={() => void run("BEGIN")}>Begin</Tool>
          <Tool disabled={!!busy || !transaction} onClick={() => void run("COMMIT")}>Commit</Tool>
          <Tool disabled={!!busy || !transaction} onClick={() => void run("ROLLBACK")}>Rollback</Tool>
          {transaction && <span className="rounded-full bg-warning-soft px-2 text-caption text-warning">Transaction open</span>}
          <Tool className="ml-auto" disabled={!!busy} onClick={() => csv.current?.click()}><FileUp size={14} /> Import CSV</Tool>
          <Tool disabled={!!busy} title="Save the whole database as SQL in the project" onClick={() => void dump()}><FileDown size={14} /> Backup</Tool>
          <Tool active={side === "diagram"} onClick={() => setSide(side === "diagram" ? "" : "diagram")}>Relationships</Tool>
          <Tool active={side === "table"} onClick={() => setSide(side === "table" ? "" : "table")}>Structure</Tool>
          <input ref={csv} hidden type="file" accept=".csv,text/csv" aria-label="CSV file" onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (!f) return;
            const name = prompt("Import into table (a new table is created if it does not exist)", f.name.replace(/\.\w+$/, "").replace(/\W+/g, "_").toLowerCase())?.trim();
            if (name) void act("import", async () => {
              const done = await bridge.ask<{ rows: number; created: boolean }>("sql", { action: "load", ...place, table: name, content: await f.text() });
              notify(`${done.rows} rows imported into ${done.created ? "the new table " : ""}${name}.`);
              refresh();
              setTable(name);
            });
          }} />
        </Bar>
        <div className="flex min-h-0 flex-1">
          <div className="flex min-w-0 flex-1 flex-col">
            <div className="min-h-0 flex-1" onKeyDownCapture={(e) => {
              if (e.ctrlKey && e.key === "Enter") {
                e.preventDefault();
                e.stopPropagation();
                void latest.current();
              }
            }}><Editors docs={docs} onEditor={setEditor} empty="Open a SQL script on the left, or create one." /></div>
            <div className="h-2/5 shrink-0 border-t border-line"><Results key={results.turn} results={results.list} /></div>
          </div>
          {side && (
            <aside className={cn("shrink-0 overflow-auto border-l border-line", side === "diagram" ? "w-1/2" : "w-80")} aria-label={side === "diagram" ? "Relationships" : "Table structure"}>
              {side === "diagram" ? tables.length ? <Diagram tables={tables} /> : <p className="p-4 text-label text-muted">No tables in this database.</p> : !shown ? <p className="p-4 text-label text-muted">Select a table to see its structure.</p> : (
                <div className="space-y-3 p-3 text-label">
                  <div className="flex items-center"><h3 className="mr-auto text-heading font-semibold">{shown.name}</h3><Tool onClick={() => void run(`SELECT * FROM ${full(place, shown)} LIMIT 200`)}>View data</Tool></div>
                  <ul className="divide-y divide-line-soft">{shown.columns.map((c) => (
                    <li key={c.name} className="py-1.5"><span className="flex items-center gap-1 font-medium">{c.primary && <Key size={12} className="text-warning" />}{c.name}<span className="ml-auto font-normal text-muted">{c.type}</span></span>
                      <span className="text-caption text-muted">{c.null ? "NULL allowed" : "NOT NULL"}{c.default !== null && " · default " + c.default}</span></li>
                  ))}</ul>
                  {shown.keys.length > 0 && <div><p className="font-medium">Foreign keys</p>{shown.keys.map((k) => <p key={k.column}>{k.column} → {k.table}.{k.target}</p>)}</div>}
                  {shown.indexes.length > 0 && <div><p className="font-medium">Indexes</p>{shown.indexes.map((i) => <p key={i}>{i}</p>)}</div>}
                </div>
              )}
            </aside>
          )}
        </div>
      </div>
    </div>
  );
}
