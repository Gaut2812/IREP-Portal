import { useState } from "react";
import Link from "next/link";
import { ArrowDown, ArrowUp, CalendarPlus, CalendarDays, CheckCircle2, Layers, Pencil, Plus, Video } from "lucide-react";
import { Badge, Button, EmptyState, Field, Input, buttonClass } from "@/components/ui";
import { Dialog } from "@/components/portfolio/Showcase";
import { fetchApi } from "@/lib/api";
import { sessionDate, type SyllabusEntry } from "@/lib/syllabus";
import { card, endpoint, message, type PanelProps } from "./model";

type Entry = SyllabusEntry;
type Change = {kind:"modules"|"topics"; item?:Entry; neighbor?:Entry};
const num = (n:number) => String(n).padStart(2,"0");

function Arrows({items,index,move,disabled}: {items: Entry[]; index:number; move:(neighbor: Entry)=>void; disabled:boolean}) {
  return <div className="flex gap-1 shrink-0">
    {([-1,1] as const).map(step => {
      const label = "Move "+items[index].title+(step === -1 ? " up" : " down");
      return <button key={step} type="button" className="rounded-tile border border-line bg-surface p-1.5 text-ink-soft hover:text-brand hover:border-brand-line disabled:opacity-30"
        title={label} aria-label={label} disabled={disabled || !items[index+step]} onClick={()=>move(items[index+step])}>
        {step===-1 ? <ArrowUp size={15}/> : <ArrowDown size={15}/>}
      </button>;
    })}
  </div>;
}

export function SyllabusPanel({data,group,refresh}:PanelProps) {
  const [selected, setSelected] = useState("");
  const [dialog,setDialog] = useState<Change>();
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const [notice,setNotice] = useState("");
  const {modules,group_count:count} = data;
  const current = modules.find(m=>m.id===selected) || modules[0];
  const shared = count > 1;
  const entries = dialog?.kind==="topics" ? current?.topics || [] : modules;
  const used = new Set(entries.map(m=>m.position));
  let next = (entries.at(-1)?.position || 0)+1;
  if (next>9999) { next=1; while(used.has(next)) next++; }
  const name = dialog?.kind==="topics" ? "Topic" : "Module";
  const heading = (dialog?.neighbor ? "Move " : dialog?.item ? "Edit " : "Add ")+name;
  const scope = `This change applies to all ${count} learning groups in ${data.program}. Class schedules and teaching progress stay separate.`;

  function request(change:Change) {
    setError(""); setNotice("");
    if (change.neighbor && !shared) void save(change);
    else setDialog(change);
  }
  async function save({kind,item,neighbor}:Change, form?:FormData) {
    if (busy) return;
    const position = neighbor ? item!.position : Number(form?.get("position"));
    const title = String(form?.get("title") || "").trim();
    if (!neighbor && !title) return setError("Enter a name.");
    if (!neighbor && position!==item?.position && used.has(position)) return setError("That order is in use. Choose another number or use the move controls.");
    const suffix = item ? `/${kind}/${item.id}` : kind==="modules" ? "/modules" : `/modules/${current.id}/topics`;
    setBusy(true); setError("");
    try {
      const result = await fetchApi<{id:string}>(endpoint(group)+suffix+(neighbor?"/move":""), {
        method:item && !neighbor ? "PATCH":"POST",
        body: JSON.stringify({position, ...(neighbor ? {neighbor_id:neighbor.id} : {title}),
          shared_program_id:data.program_id,group_count:count}),
      });
      if (kind==="modules") setSelected(result.id);
      setDialog(undefined);
      setNotice(neighbor ? "Order updated." : (kind==="modules" ? "Module" : "Topic")+(item ? " updated." : " added."));
      refresh();
    } catch(e) { setError(message(e)); } finally { setBusy(false); }
  }
  return <div className="space-y-3">
    {shared && <p className="px-3 py-2 rounded-tile bg-brand-soft text-ink-soft text-label">Shared syllabus · {count} learning groups use these definitions. Class details below are for {data.group}.</p>}
    {notice && <p role="status" className="text-success text-label">{notice}</p>}
    {!dialog && error && <p role="alert" className="text-danger">{error}</p>}
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(16rem,31%)_minmax(0,1fr)]">
      <section className={card} aria-label="Modules">
        <div className="flex justify-between items-center gap-2 p-3 border-b border-line">
          <h2 className="text-heading font-semibold">Modules</h2>
          <Button variant="secondary" size="sm" className="text-brand" disabled={busy} onClick={()=>request({kind:"modules"})}><Plus size={15}/>Add Module</Button>
        </div>
        <ol className="p-2 space-y-1">
          {modules.map((m,i)=>{
            const complete=m.topics.filter(t=>t.status==="Completed").length;
            const done=complete>0 && complete===m.topics.length;
            const scheduled=m.topics.some(t=>t.status==="Upcoming");
            return <li key={m.id} data-testid="module-row" className={"p-3 rounded-tile border "+(current.id===m.id?"bg-brand-soft border-brand-line":"border-transparent hover:bg-surface-2")}>
              <button type="button" aria-pressed={m.id===current.id} onClick={()=>{setSelected(m.id);setNotice("");}} className="w-full text-left">
                <span className={"flex items-start gap-2 font-semibold "+(m.id===current.id?"text-brand":"")}>
                  <span className="tabular-nums">{num(m.position)}</span>{m.title}
                </span>
                <span className="text-caption text-muted">{complete} / {m.topics.length} topics completed</span>
              </button>
              <div className="mt-2 flex justify-between gap-1 items-center">
                <Badge tone={done?"success":complete||scheduled?"brand":"neutral"}>{done?"Completed":complete?"In progress":scheduled?"Scheduled":"Pending"}</Badge>
                <Arrows items={modules} index={i} disabled={busy} move={neighbor=>request({kind:"modules",item:m,neighbor})}/>
              </div>
            </li>;
          })}
        </ol>
        {!modules.length && <p className="text-label text-muted px-4 pb-4">Add your first module to organize the syllabus.</p>}
      </section>
      <section className={card} aria-label="Module details">
        {!current ? <EmptyState icon={<Layers size={26}/>} title="Start your program syllabus" hint="Create a module, add topics and schedule your first class."/> : <>
          <div className="flex flex-wrap gap-3 justify-between items-center p-4 border-b border-line">
            <div className="min-w-0">
              <p className="text-caption font-semibold text-brand">Module {num(current.position)} · {current.topics.length} {current.topics.length===1?"topic":"topics"}</p>
              <h2 className="font-semibold text-heading">{current.title}</h2>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="secondary" disabled={busy} onClick={()=>request({kind:"modules",item:current})}><Pencil size={14}/>Edit Module</Button>
              <Button size="sm" disabled={busy} onClick={()=>request({kind:"topics"})}><Plus size={16}/>Add Topic</Button>
            </div>
          </div>
          {!current.topics.length && <EmptyState title="No topics yet" hint="Add a topic to start scheduling classes for this group."/>}
          <ol className="divide-y divide-line">
            {current.topics.map((topic,i)=><li key={topic.id} data-testid="topic-row" className="p-4 space-y-3">
              <div className="flex flex-wrap gap-2 items-start">
                <span className="text-caption text-brand bg-brand-soft rounded-tile font-semibold px-2 py-1">{num(topic.position)}</span>
                <h3 className="font-semibold flex-1 min-w-24">{topic.title}</h3>
                <Badge tone={topic.status==="Completed"?"success":topic.status==="Upcoming"?"brand":"neutral"}>
                  {topic.status==="Completed" && <CheckCircle2 size={13}/>}{topic.status==="Upcoming"?"Scheduled":topic.status}
                </Badge>
              </div>
              {topic.sessions.map(s=><div key={s.id} className="rounded-tile bg-surface-2 p-3 flex flex-wrap justify-between items-center gap-2 text-label">
                <div><p className="flex gap-2 items-center font-medium"><CalendarDays size={15} className="text-brand shrink-0"/>{sessionDate(s.starts_at)}</p>
                  <p className="text-muted">{s.title} · {s.trainer} · {s.status==="Ended" ? "Time elapsed" : s.status==="Upcoming" ? "Scheduled" : s.status}</p></div>
                <Link className="text-brand font-semibold flex gap-1 items-center" href={`/live/${s.id}`}><Video size={16}/>Open class</Link>
              </div>)}
              <div className="flex items-center gap-2 flex-wrap">
                <Link className={buttonClass("secondary","sm","text-brand")} href={`/trainer/schedule?batch=${encodeURIComponent(group)}&topic=${encodeURIComponent(topic.id)}`}><CalendarPlus size={15}/>Schedule Class</Link>
                <Button variant="ghost" size="sm" disabled={busy} onClick={()=>request({kind:"topics",item:topic})}><Pencil size={14}/>Edit Topic</Button>
                <div className="ml-auto"><Arrows items={current.topics} index={i} disabled={busy} move={neighbor=>request({kind:"topics",item:topic,neighbor})}/></div>
              </div>
            </li>)}
          </ol>
        </>}
      </section>
    </div>
    {dialog && <Dialog title={heading} busy={busy} close={()=>{setDialog(undefined);setError("");}}>
      <form className="space-y-4" onSubmit={e=>{e.preventDefault(); void save(dialog,new FormData(e.currentTarget));}}>
        <p className="text-muted">{data.program}{dialog.kind==="topics" && " · "+current.title}</p>
        {dialog.neighbor ? <p>Swap the order of <strong>{dialog.item?.title}</strong> and <strong>{dialog.neighbor.title}</strong>?</p> : <>
          <Field label={name+" name"}><Input name="title" required maxLength={160} defaultValue={dialog.item?.title}/></Field>
          <Field label="Order"><Input name="position" type="number" required min={1} max={9999} step={1} defaultValue={dialog.item?.position??next}/></Field>
        </>}
        {shared && <label className="flex gap-2 rounded-tile bg-warning-faint p-3 text-label"><input type="checkbox" required/>{scope}</label>}
        {error && <p role="alert" className="text-danger">{error}</p>}
        <div className="flex justify-end gap-2"><Button variant="secondary" disabled={busy} onClick={()=>{setDialog(undefined);setError("");}}>Cancel</Button>
          <Button type="submit" disabled={busy}>{busy?"Saving…":dialog.neighbor?"Confirm move":"Save "+name}</Button></div>
      </form>
    </Dialog>}
  </div>;
}
