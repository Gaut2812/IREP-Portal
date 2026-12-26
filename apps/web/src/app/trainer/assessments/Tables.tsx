import { useState, type ReactNode } from "react";
import { Archive, CalendarClock, ChartColumn, ChevronLeft, ChevronRight, Copy, Download, Ellipsis, Eye, FileSearch,
  ListChecks, Pencil, Plus, Send, Undo2, Users } from "lucide-react";
import { Badge, Menu, SearchBox } from "./Controls";
import { type Bank, type BankItem, type Data, type Group, type Item, type Question, type Tab, field, label, levels, link, primary, toggle } from "./model";
import styles from "./tables.module.css";

type Action = "preview" | "edit" | "assign" | "schedule" | "results" | "questions" | "duplicate" | "publish" | "unpublish" | "archive";
export type { Action };
function Actions({ item, open }: { item: Item; open: (act: Action) => void }) {
  const test = item.kind === "test";
  const published = item.status === "published";
  return <Menu name={"Actions for " + item.title} trigger={<Ellipsis size={20} />}>
    <button onClick={() => open("preview")}><Eye /> Preview {test ? "test" : "problem"}</button>
    {!item.shared && item.status !== "archived" && <button onClick={() => open("edit")}><Pencil /> Edit {test ? "test" : "problem"}</button>}
    {item.status !== "archived" && item.batch_ids !== null && <button onClick={() => open("assign")}><Users /> Assign learning groups</button>}
    {test && !item.shared && item.status !== "archived" && <button onClick={() => open("schedule")}><CalendarClock /> Schedule test</button>}
    <button onClick={() => open("results")}><ListChecks /> {test ? "View student results" : "View submissions"}</button>
    {test && <button onClick={() => open("questions")}><ChartColumn /> Question-wise performance</button>}
    <button onClick={() => open("duplicate")}><Copy /> Duplicate {test ? "test" : "problem"}</button>
    {item.status === "draft" && <button onClick={() => open("publish")}><Send /> Publish{test && " test"}</button>}
    {published && <button onClick={() => open("unpublish")}><Undo2 /> Unpublish</button>}
    {!item.shared && item.status !== "archived" && <button onClick={() => open("archive")} className="text-danger"><Archive /> Archive</button>}
  </Menu>;
}

function Filter({ name, values, value, set }: { name: string; values: string[]; value: string; set: (s: string) => void }) {
  return <select className={field + " capitalize"} aria-label={name} value={value} onChange={e => set(e.target.value)}>
    <option value="">{name}</option>{values.map(v => <option key={v} value={v}>{v}</option>)}</select>;
}
function GroupFilter({ groups, value, set }: { groups: Group[]; value: string; set: (s: string) => void }) {
  return <select className={field} aria-label="Learning group" value={value} onChange={e => set(e.target.value)}>
    <option value="">Learning group</option>{groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}</select>;
}

function Row({ columns, cells }: { columns: string[]; cells: ReactNode[] }) {
  return <>{cells.map((cell, i) => <td data-label={columns[i]} key={columns[i]}>{cell}</td>)}</>;
}

interface LibraryRow { title: string; type: string; topic: string; difficulty?: string | null; source: BankItem; q?: Question }
function library(bank: Bank | null): LibraryRow[] {
  if (!bank) return [];
  return [
    ...bank.tests.flatMap(t => (t.library ?? []).map(q => ({ title: q.question_text, type: "Multiple choice", topic: q.topic, difficulty: q.difficulty, source: t, q }))),
    ...bank.problems.map(p => ({ title: p.title, type: "Coding problem", topic: p.topic ?? "", difficulty: p.difficulty, source: p })),
    ...bank.tests.map(t => ({ title: t.title, type: "Practice test", topic: t.category ?? "", source: t })),
  ];
}

export function Tables({ tab, data, bank, open, inspect, copy, reuse, selected, choose, busy }: {
  tab: Tab; data: Data; bank: Bank | null; open: (action: Action, item: Item) => void;
  inspect: (item: BankItem, question?: Question) => void; copy: (item: BankItem) => void;
  reuse: () => void; selected: Question[]; choose: (q: Question[]) => void; busy: boolean;
}) {
  const [query, search] = useState("");
  const [topic, setTopic] = useState("");
  const [group, setGroup] = useState("");
  const [level, setLevel] = useState("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(10);
  const filter = (set: (v: string) => void) => (v: string) => { setPage(1); set(v); };
  const reset = () => { search(""); setTopic(""); setGroup(""); setLevel(""); setStatus(""); setPage(1); };
  const test = tab === "tests", isBank = tab === "bank";
  const items = isBank ? [] : data[tab];
  const all = library(bank);
  const topics = Array.from(new Set((isBank ? all.map(q => q.topic) : items.map(it => it.topic || it.category || "")).filter(Boolean))).sort();
  const matches = (s: string) => s.toLowerCase().includes(query.toLowerCase().trim());
  const rows = items.filter(it => matches(it.title) && (!level || it.difficulty === level) && (!topic || (it.topic || it.category) === topic)
    && (!group || it.batch_ids === null || it.batch_ids.includes(group)) && (!status || label(it) === status));
  const entries = all.filter(q => matches(q.title + " " + q.topic) && (!level || (q.difficulty || "Unrated") === level) &&
    (!topic || q.topic === topic) && (!status || q.type === status));
  const count = isBank ? entries.length : rows.length;
  const pages = Math.max(1, Math.ceil(count / size)), current = Math.min(pages, page), offset = (current - 1) * size;
  const columns = isBank ? ["Question title", "Type", "Topic", "Difficulty", "Marks", "Actions"] :
    test ? ["Test title", "Category", "Learning groups", "Questions", "Duration", "Marks", "Submitted", "Availability", "Actions"] :
      ["Problem title", "Topic", "Difficulty", "Learning groups", "Solved", "Status", "Actions"];
  const filtered = query || group || topic || level || status;
  return <div className={styles.workspace}>
    <div className={styles.filters}>
      <SearchBox value={query} set={filter(search)} placeholder={isBank ? "Search the question bank" : test ? "Search tests" : "Search problems"} />
      {!test && <Filter name="Difficulty" values={isBank ? [...levels, "Unrated"] : levels} value={level} set={filter(setLevel)} />}
      <Filter name={test ? "Category" : "Topic"} values={topics} value={topic} set={filter(setTopic)} />
      {!isBank && <GroupFilter groups={data.batches} value={group} set={filter(setGroup)} />}
      <Filter name={isBank ? "Question type" : "Status"} values={isBank ? ["Multiple choice", "Coding problem", "Practice test"] :
        test ? ["draft", "scheduled", "active", "completed", "archived"] : ["draft", "published", "archived"]} value={status} set={filter(setStatus)} />
      {filtered && <button className={link + " text-xs"} onClick={reset}>Clear filters</button>}
    </div>
    {isBank && <div className="px-5 pb-4 flex gap-2 justify-between flex-wrap items-center text-muted">
      <span>{selected.length ? selected.length + " selected" : "Select multiple-choice questions or copy a complete assessment."}</span>
      <button disabled={!selected.length} className={primary} onClick={reuse}><Plus size={16} /> Add to practice test</button>
    </div>}
    <table className={styles.table} data-testid="assess-list">
      <thead><tr>{columns.map(c => <th key={c} scope="col">{c}{(c === "Solved" || c === "Submitted") && <span className="font-normal"> / Eligible</span>}</th>)}</tr></thead>
      <tbody>
        {rows.slice(offset, offset + size).map(it => {
          const groups = it.batches === "all" ? "All college groups" : it.batches.join(", ") || "Unassigned";
          const details = <button data-testid="assess-row" className="text-left font-semibold text-ink hover:text-side hover:underline" onClick={() => open("preview", it)}>{it.title}</button>;
          const ratio = <button className="text-left tabular-nums hover:text-side" onClick={() => open("results", it)}>
            <strong>{it.done}</strong> <span className="text-muted">/ {it.eligible}</span>
            <span className="mt-1.5 block w-16 rounded-full bg-line-soft h-1"><span className="block bg-side h-full rounded-full" style={{ width: (it.eligible ? it.done / it.eligible * 100 : 0) + "%" }} /></span></button>;
          return <tr key={it.id}><Row columns={columns} cells={[details, ...(test ? [it.category, groups, it.questions, it.duration_min + " min", it.total_marks] :
            [it.topic, <Badge key="level" value={it.difficulty} />, groups]), ratio, <Badge key="status" value={label(it)} />,
            <Actions key="actions" item={it} open={act => open(act, it)} />]} /></tr>;
        })}
        {isBank && entries.slice(offset, offset + size).map(({ q, title, type, source, topic, difficulty }) =>
          <tr key={q?.id ?? source.id} data-testid="bank-row"><Row columns={columns} cells={[
            <label key="title" className="flex gap-3 items-start font-medium text-ink">{q && <input className="mt-1 accent-side" type="checkbox" checked={selected.includes(q)}
              onChange={() => choose(toggle(selected, q))} />}{title}</label>, type, topic, <Badge key="difficulty" value={difficulty} />,
            q ? source.marks_per_question : source.total_marks ?? "—",
            <div key="actions" className="inline-flex items-center gap-3 flex-wrap">
              <button className={link} aria-label={"Preview " + title} onClick={() => inspect(source, q)}><Eye size={17} /> Preview</button>
              {!q && (source.imported ? <span>Copied</span> : <button className={link} data-testid="bank-import" disabled={busy} onClick={() => copy(source)}><Download size={15} /> Copy</button>)}
            </div>]} /></tr>)}
      </tbody>
    </table>
    {!count && <div className="text-center px-4 py-14 text-muted"><FileSearch size={32} className="mx-auto mb-3 text-side" />
      <strong className="block text-ink">{isBank && !bank ? "Loading library…" : filtered ? "No matches" : "Nothing here yet"}</strong>
      {filtered ? <button className={link} onClick={reset}>Clear filters</button> : !isBank && "Create an assessment or copy one from the IREP Question Bank."}</div>}
    <div className="flex flex-wrap justify-between items-center gap-3 px-5 py-3 border-t border-line text-xs text-muted">
      <span>{count ? offset + 1 : 0}–{Math.min(offset + size, count)} of {count}</span>
      <div className="flex gap-3 items-center"><label>Rows <select aria-label="Rows per page" className="ml-1 p-1 border border-line rounded-tile text-ink" value={size}
        onChange={e => { setSize(+e.target.value); setPage(1); }}>{[5, 10, 20, 50].map(n => <option key={n}>{n}</option>)}</select></label>
        <button className={styles.arrow} aria-label="Previous page" disabled={current <= 1} onClick={() => setPage(current - 1)}><ChevronLeft size={16} /></button>
        <span>Page {current} of {pages}</span>
        <button className={styles.arrow} aria-label="Next page" disabled={current === pages} onClick={() => setPage(current + 1)}><ChevronRight size={16} /></button></div>
    </div>
  </div>;
}
