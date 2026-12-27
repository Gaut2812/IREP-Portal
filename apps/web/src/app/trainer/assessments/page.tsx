"use client";

import { useEffect, useState } from "react";
import { BookOpen, CheckCircle2, ChevronDown, ClipboardList, CodeXml, FilePenLine, Plus, Send } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { RoleGuard } from "@/components/RoleGuard";
import { ConfirmDelete, DeleteButton } from "@/components/ui";
import { fetchApi } from "@/lib/api";
import { Badge, Drawer, Groups, Menu, Preview } from "./Controls";
import { Editor, footer, pad } from "./Editor";
import { Performance } from "./Results";
import { Tables, type Action } from "./Tables";
import { type Assignment, type Bank, type BankItem, type Content, type Data, type Item, type Kind, type Question, type Tab,
  base, card, endpoint, failure, field, primary, secondary, send } from "./model";

const tabs = [
  ["problems", "Coding Problems", CodeXml], ["tests", "Practice Tests", ClipboardList], ["bank", "IREP Question Bank", BookOpen],
] as const;
const captions = {
  new: "Create", edit: "Edit", preview: "Preview", assign: "Assign learning groups", schedule: "Schedule test",
  publish: "Publish", unpublish: "Unpublish", archive: "Archive", duplicate: "Duplicate",
  results: "Student performance", questions: "Question-wise performance", bank: "IREP Question Bank", reuse: "IREP Question Bank",
};
type Panel = { view: keyof typeof captions; kind: Kind; item?: Item; content?: Content; extra?: Question[] };
const tabFor = (kind: Kind) => kind === "problem" ? "problems" : "tests";
const path = (tab: Tab) => base + "?tab=" + tab;
const destination = (p: Panel, tab: Tab) => path(tab) + (p.item ? "&" + p.kind + "=" + encodeURIComponent(p.item.id) + "&view=" + p.view : p.view === "new" ? "&new=1" : "");

function Overview({ data }: { data: Data | null }) {
  const items = [...(data?.problems ?? []), ...(data?.tests ?? [])];
  const stats = [
    ["Total Coding Problems", data?.problems.length, CodeXml, "bg-[var(--tr-soft)] text-side"],
    ["Total Practice Tests", data?.tests.length, ClipboardList, "bg-violet-soft text-violet"],
    ["Published Assessments", items.filter(i => i.status === "published").length, CheckCircle2, "bg-success-soft text-success"],
    ["Draft Assessments", items.filter(i => i.status === "draft").length, FilePenLine, "bg-warning-soft text-warning"],
  ] as const;
  return <div className="grid grid-cols-2 xl:grid-cols-4 gap-3 lg:gap-4">
    {stats.map(([title, count, Icon, tone]) => <div key={title} className={card + " p-3 sm:p-5 flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3"}>
      <span className={"grid place-items-center w-10 h-10 sm:w-11 sm:h-11 shrink-0 rounded-card " + tone}><Icon size={22} /></span>
      <div><div className="text-xs sm:text-[13px] text-muted font-medium">{title}</div>
        <div className="text-2xl font-semibold tabular-nums mt-0.5">{data ? count : "—"}</div></div></div>)}
  </div>;
}

function Workspace() {
  const [data, update] = useState<Data | null>(null);
  const [bank, setBank] = useState<Bank | null>(null);
  const [tab, setTab] = useState<Tab>("problems");
  const [panel, show] = useState<Panel>();
  const [selected, choose] = useState<Question[]>([]);
  const [target, setTarget] = useState("");
  const [assignment, assign] = useState<Assignment>({ batch_ids: [], starts_at: null, due_at: null });
  const [busy, setBusy] = useState(false);
  const [error, report] = useState("");
  const [message, notify] = useState("");
  const [deleting, confirm] = useState(false);
  const item = panel?.item, view = panel?.view;
  const groups = data?.batches ?? [];

  function clear() { report(""); notify(""); }
  function selectTab(t: Tab) {
    clear(); show(undefined); setTab(t);
    window.history.replaceState(null, "", path(t));
  }
  function close() {
    show(undefined); clear();
    if (window.history.state?.assessmentDrawer) window.history.back();
    else window.history.replaceState(null, "", path(tab));
  }
  function open(p: Panel) {
    clear();
    const t = p.view === "bank" || p.view === "reuse" || p.extra ? "bank" : tabFor(p.kind);
    if (!panel) {
      window.history.replaceState(null, "", path(t));
      window.history.pushState({ assessmentDrawer: true }, "", destination(p, t));
    } else window.history.replaceState({ assessmentDrawer: !!window.history.state?.assessmentDrawer }, "", destination(p, t));
    setTab(t); show(p);
    if (p.item) assign({ batch_ids: p.item.batch_ids, starts_at: p.item.starts_at, due_at: p.item.due_at });
  }
  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      const d = await fetchApi<Data>(base, { signal: controller.signal });
      update(d);
      const q = new URLSearchParams(window.location.search);
      const it = d.problems.find(i => i.id === q.get("problem")) ?? d.tests.find(i => i.id === q.get("test"));
      const tab = it ? tabFor(it.kind) : tabs.find(([k]) => k === q.get("tab"))?.[0] ?? "problems";
      setTab(tab);
      if (it) {
        const action = q.get("view");
        const view = (["preview", "results", "questions", "edit", "assign", "schedule", "publish", "unpublish", "archive"].find(v => v === action) ?? "results") as Action;
        show({ view, kind: it.kind, item: it });
        assign({ batch_ids: it.batch_ids, starts_at: it.starts_at, due_at: it.due_at });
      } else show(q.get("new") === "1" ? { view: "new", kind: tab === "tests" ? "test" : "problem", content: {} } : undefined);
    };
    const restore = () => {
      show(undefined); clear(); confirm(false);
      void load().catch(e => { if (!controller.signal.aborted) report(failure(e)); });
    };
    restore();
    window.addEventListener("popstate", restore);
    return () => { controller.abort(); window.removeEventListener("popstate", restore); };
  }, []);
  useEffect(() => {
    if (!(tab === "bank" || panel?.kind === "test") || bank) return;
    const controller = new AbortController();
    fetchApi<Bank>("/trainer/bank", { signal: controller.signal }).then(setBank)
      .catch(e => { if (!controller.signal.aborted) report(failure(e)); });
    return () => controller.abort();
  }, [tab, panel?.kind, bank]);
  useEffect(() => {
    if (!panel?.item || panel.content || !["preview", "edit"].includes(panel.view)) return;
    const controller = new AbortController();
    fetchApi<Content>(endpoint(panel.item) + "/content", { signal: controller.signal })
      .then(content => { if (!controller.signal.aborted) show({ ...panel, content }); })
      .catch(e => { if (!controller.signal.aborted) report(failure(e)); });
    return () => controller.abort();
  }, [panel]);

  async function run(fn: () => Promise<void>) {
    if (busy) return;
    clear(); setBusy(true);
    try { await fn(); } catch (e) { report(failure(e)); } finally { setBusy(false); }
  }
  async function saved(record: Item, text: string) {
    const d = await fetchApi<Data>(base);
    update(d);
    const current = d[tabFor(record.kind)].find(it => it.id === record.id);
    if (!current) throw Error("Assessment unavailable. Refresh to reload your list.");
    if (panel?.extra) choose([]);
    open({ view: "preview", kind: current.kind, item: current });
    notify(text);
  }
  function action(view: Action, it: Item) {
    if (view === "duplicate") void run(async () => saved(await send(endpoint(it) + "/duplicate"), "Duplicated as a draft."));
    else open({ view, item: it, kind: it.kind });
  }
  function inspect(source: BankItem, q?: Question) {
    open({ view: "bank", kind: source.kind, item: source, content: q ? { questions: [q] } : source.kind === "test" ? { questions: source.library } :
      { statement: source.statement, constraints: source.constraints, cases: [{ name: "Sample", input_data: source.example_input ?? "",
        expected_output: source.example_output ?? "", is_hidden: false }] } });
  }
  function copy(source: BankItem) {
    void run(async () => {
      const made = await send("/trainer/bank/" + source.kind + "/" + source.id + "/import");
      setBank(null);
      await saved(made, "Imported as a draft.");
    });
  }
  const publish = (draft = false) => run(async () => {
    if (!item) return;
    if (!draft && !assignment.batch_ids?.length) throw Error("Select a learning group to publish.");
    if (view === "schedule" && (!assignment.starts_at || new Date(assignment.starts_at) <= new Date())) throw Error("Choose a future opening time.");
    const updated = await send(endpoint(item) + (draft ? "/assignment" : "/publish"),
      { ...assignment, replace_groups: !item.shared }, draft ? "PUT" : "POST");
    await saved(updated, draft ? "Assignment saved." : updated.availability === "scheduled" ? "Assessment scheduled." : "Published successfully.");
  });
  const create = (kind: Kind) => open({ view: "new", kind, content: {} });
  const createMenu = <Menu primary name="Create Assessment" trigger={<><Plus size={18} /> Create Assessment <ChevronDown size={16} /></>}>
    <button onClick={() => create("problem")}><CodeXml /> Coding Problem</button>
    <button onClick={() => create("test")}><ClipboardList /> Practice Test</button>
  </Menu>;
  const alerts = <>{error && <p role="alert" data-testid="assess-error" className="rounded-tile p-3 my-2 bg-danger-soft text-danger text-sm">{error}</p>}
    {message && <p role="status" data-testid="assess-msg" className="rounded-tile p-3 my-2 bg-success-soft text-success text-sm">{message}</p>}</>;
  const remove = async () => {
    if (!item) return;
    const r = await send<{ mode: string }>(endpoint(item), undefined, "DELETE");
    update(await fetchApi<Data>(base)); setBank(null);
    selectTab(tab); notify(r.mode === "hidden" ? "Removed from lists. Student results have been kept." : "Deleted.");
  };
  return <AppShell pageTitle="Assessments" titleInTopBar={false} pageSubtitle="Manage coding problems, practice tests and student results." pageActions={createMenu}>
    <div className="space-y-6 text-ink">
      <Overview data={data} />
      {!panel && alerts}
      <section className={card}>
        <div role="tablist" aria-label="Assessment type" className="flex border-b border-line px-2 sm:px-5 gap-2 sm:gap-6">
          {tabs.map(([key, title, Icon]) => <button role="tab" key={key} aria-selected={key === tab} data-testid={"assess-tab-" + key}
            onClick={() => selectTab(key)} className={"inline-flex items-center gap-2 px-1 py-4 border-b-2 text-xs sm:text-sm font-semibold " +
              (key === tab ? "text-side border-side" : "text-muted hover:text-ink border-transparent")}>
            <Icon className="hidden sm:block" size={17} />{title}</button>)}
        </div>
        {data ? <Tables key={tab} {...{ tab, data, bank, selected, choose, busy, inspect, copy }} open={action}
          reuse={() => { setTarget(""); open({ view: "reuse", kind: "test" }); }} /> : <p role="status" className="p-8 text-muted">{error ? "Assessments unavailable." : "Loading assessments…"}</p>}
      </section>
    </div>
    {panel && <Drawer key={panel.view + item?.id} busy={busy} close={close} text={alerts}
      title={view === "reuse" ? "Add to practice test" : item?.title ?? (panel.kind === "test" ? "Create Practice Test" : "Create Coding Problem")}
      caption={captions[panel.view]}>
      {view === "reuse" && <div className={pad}>
        <p>Copy {selected.length} selected questions into a new test or append them to an editable draft. Changes stay in your copy.</p>
        <select className={field} aria-label="Destination test" value={target} onChange={e => setTarget(e.target.value)}>
          <option value="">New practice test</option>{data?.tests.filter(t => !t.shared && t.status === "draft").map(t => <option key={t.id} value={t.id}>{t.title}</option>)}</select>
        <button className={primary} disabled={busy} onClick={() => run(async () => {
          const draft = data?.tests.find(t => t.id === target);
          const content = draft ? await fetchApi<Content>(endpoint(draft) + "/content") : {};
          if (content.used) throw Error("This test already has attempts. Choose another draft.");
          open({ view: draft ? "edit" : "new", kind: "test", item: draft, content, extra: selected });
        })}>Continue</button>
      </div>}
      {(view === "new" || view === "edit") && (panel.content ?
        <Editor {...{ item, groups, busy, bank, run, saved }} kind={panel.kind} content={panel.content} selected={panel.extra ?? []} error={report} /> :
        !error && <p className={pad}>Loading editor…</p>)}
      {item && <div className={view === "edit" ? "" : pad}>
        {view !== "edit" && view !== "bank" && <div className="flex flex-wrap gap-3 items-center">
          <span data-testid="assess-status" className="capitalize"><Badge value={item.status} /></span>
          {!item.shared && item.status !== "archived" && <button className={secondary} onClick={() => action("edit", item)}>Edit</button>}
          {view === "preview" && <>
            {item.status === "draft" && <button className={primary} onClick={() => action("publish", item)}>Publish</button>}
            <button className={secondary} onClick={() => action("results", item)}>{item.kind === "problem" ? "View submissions" : "View student results"}</button>
            {item.shared && <button className={secondary} onClick={() => action("duplicate", item)}>Duplicate to edit</button>}
          </>}
          {!item.shared && <DeleteButton testId="assess-delete" className="ml-auto" onClick={() => confirm(true)} />}
        </div>}
        {(view === "preview" || view === "bank") && (panel.content ? <div className={card + " p-5"}><Preview item={item} content={panel.content} groups={view === "bank" ? undefined : groups} /></div> :
          !error && <p>Loading preview…</p>)}
        {(view === "questions" || view === "results") && <Performance item={item} questions={view === "questions"} />}
        {(view === "assign" || view === "publish" || view === "schedule") && <div className={card + " p-5"}>
          <Groups groups={groups} value={assignment} set={assign} schedule={!item.shared} />
        </div>}
        {(view === "archive" || view === "unpublish") && <div className={card + " p-5 space-y-4"}>
          <p>{view === "archive" ? "Archive this assessment? Students will lose access. The assessment and results will stay available to you." :
            "Withdraw this assessment from your learning groups? Other trainers’ groups keep their access."}</p>
          <button className={primary} disabled={busy} onClick={() => run(async () => saved(await send(endpoint(item) + "/" + view), view === "archive" ? "Archived." : "Unpublished from your groups."))}>
            {captions[view]}</button></div>}
      </div>}
      {item && (view === "assign" || view === "publish" || view === "schedule") && <div className={footer}>
        {item.status === "draft" && view === "assign" && <button className={secondary} disabled={busy} onClick={() => publish(true)}>Save assignment</button>}
        <button data-testid="assess-publish" disabled={busy} className={primary} onClick={() => publish()}><Send size={16} />{view === "schedule" ? "Schedule test" : item.status === "published" ? "Save changes" : "Publish"}</button></div>}
      {deleting && item && <ConfirmDelete itemName={item.title} note="If a student used this assessment, its results are retained." onClose={() => confirm(false)} onConfirm={remove} />}
    </Drawer>}
  </AppShell>;
}

export default function AssessmentsPage() {
  return <RoleGuard allowedRoles={["trainer"]}><Workspace /></RoleGuard>;
}