"use client";
import {useEffect,useState,type FormEvent,type ReactNode} from "react";
type Batch={id:string;program:string;active:boolean};
type Member={student_id:string;first_join_at:string|null;last_join_at:string|null;attendance:string|null;reason:string|null};
type Live={id:string;batch_id:string;title:string;agenda:string;starts_at:string;ends_at:string;status:string;started_at:string|null;ended_at:string|null;attendance?:string|null;joined_preview?:boolean;roster?:Member[]};
const base="http://127.0.0.1:8001/api/v1/v2";
const input="w-full rounded-tile border border-line-strong bg-white px-3 py-2 text-body";
const label="block space-y-1 text-label font-medium";
const btn="rounded-tile bg-brand px-4 py-2 text-body font-semibold text-white disabled:opacity-50";
const alt="rounded-tile border border-line-strong bg-white px-3 py-2 text-body font-medium disabled:opacity-50";
const esc=encodeURIComponent;
const date=(v:string|null)=>v?new Date(v).toLocaleString():"—";
async function request<T>(token:string,path:string,body?:object):Promise<T>{
  const headers:Record<string,string>={Authorization:"Bearer "+token};
  if(body)headers["Content-Type"]="application/json";
  const r=await fetch(base+path,{method:body?"POST":"GET",headers,body:body?JSON.stringify(body):undefined,cache:"no-store"});
  const d=await r.json();if(!r.ok)throw new Error(typeof d.detail==="string"?d.detail:"Request failed ("+r.status+")");return d as T;
}
function Card({title,children}:{title:string;children:ReactNode}){
  return <section className="rounded-card border border-line bg-white p-5 shadow-card"><h2 className="mb-4 text-heading font-semibold">{title}</h2>{children}</section>;
}
export default function LiveWorkspace({token,trainer,batches}:{token:string;trainer:boolean;batches:Batch[]}){
  const [items,setItems]=useState<Live[]>([]),[current,setCurrent]=useState<Live|null>(null),[busy,setBusy]=useState(true),[error,setError]=useState(""),[notice,setNotice]=useState("");
  const prefix=trainer?"/trainer/live":"/student/live";
  useEffect(()=>{let active=true;request<{items:Live[]}>(token,prefix).then(d=>{if(active){setItems(d.items);setBusy(false);}}).catch(e=>{if(active){setError(e.message);setBusy(false);}});return()=>{active=false;};},[token,prefix]);
  async function perform(work:()=>Promise<void>){
    if(busy)return;setBusy(true);setError("");setNotice("");
    try{await work();}catch(e){setError(e instanceof Error?e.message:"Request failed");}finally{setBusy(false);}
  }
  async function refresh(id?:string){
    const d=await request<{items:Live[]}>(token,prefix);setItems(d.items);
    const row=d.items.find(x=>x.id===id);
    setCurrent(row?(trainer?await request<Live>(token,prefix+"/"+esc(row.id)):row):null);
  }
  function schedule(e:FormEvent<HTMLFormElement>){
    e.preventDefault();const form=e.currentTarget,f=new FormData(form);
    void perform(async()=>{const r=await request<{id:string}>(token,prefix,{batch_id:String(f.get("batch")),title:String(f.get("title")),agenda:String(f.get("agenda")),starts_at:new Date(String(f.get("starts"))).toISOString(),duration_minutes:Number(f.get("minutes"))});form.reset();await refresh(r.id);setNotice("Session scheduled.");});
  }
  function action(id:string,name:string,body:object={}){
    void perform(async()=>{const r=await request<{status:string}>(token,prefix+"/"+esc(id)+"/"+name,body);await refresh(id);setNotice(r.status==="preview_joined"?"Preview join recorded. This does not verify video attendance.":"Saved: "+r.status);});
  }
  return <div className="space-y-5">
    <p className="rounded-tile border border-line bg-white p-3 text-body">Classroom preview: scheduling, roster and attendance are connected to the database. No camera, microphone or video provider is connected. All times are displayed in your browser's local timezone.</p>
    {error&&<p role="alert" className="rounded-tile bg-danger-soft p-3 text-body text-danger">{error}</p>}
    {notice&&<p role="status" className="rounded-tile bg-success-soft p-3 text-body text-success">{notice}</p>}
    <button disabled={busy} className={alt} onClick={()=>void perform(()=>refresh(current?.id))}>{busy?"Working…":"Refresh sessions"}</button>
    <fieldset disabled={busy} className="min-w-0 space-y-5">
    {trainer&&<Card title="Schedule a live class"><form className="space-y-3" onSubmit={schedule}>
      <label className={label}>Assigned batch<select name="batch" required className={input}><option value="">Select batch</option>{batches.filter(b=>b.active).map(b=><option key={b.id} value={b.id}>{b.program} · {b.id.slice(-8)}</option>)}</select></label>
      <label className={label}>Session title<input name="title" required maxLength={160} className={input}/></label>
      <label className={label}>Agenda<textarea name="agenda" required maxLength={3000} className={input}/></label>
      <div className="grid gap-3 sm:grid-cols-2"><label className={label}>Start date and time<input name="starts" type="datetime-local" required className={input}/></label><label className={label}>Duration (minutes)<input name="minutes" type="number" min={5} max={180} required defaultValue={60} className={input}/></label></div><button className={btn}>Schedule class</button>
    </form></Card>}
    <Card title={trainer?"Your live sessions":"Upcoming & previous classes"}>{!items.length?<p className="text-body text-muted">No sessions available.</p>:<div className="grid gap-3 sm:grid-cols-2">{items.map(s=><div key={s.id} className="rounded-card border border-line bg-surface-2 p-4"><h3 className="font-semibold">{s.title}</h3><p className="mt-2 text-body">{date(s.starts_at)} – {date(s.ends_at)}</p><p className="my-2 text-caption text-brand">{s.status} · Batch {s.batch_id.slice(-8)}</p>{!trainer&&<p className="my-2 text-body text-muted">Attendance: {s.attendance||"Not confirmed"}</p>}<button className={alt} onClick={()=>void perform(()=>refresh(s.id))}>View session</button></div>)}</div>}</Card>
    {current&&<Card title={current.title}><p className="whitespace-pre-wrap text-body">{current.agenda}</p><p className="my-3 text-body text-muted">{date(current.starts_at)} · {current.status}</p>
    {trainer?<><div className="flex flex-wrap gap-2">{current.status==="scheduled"&&<><button className={btn} onClick={()=>action(current.id,"start")}>Start classroom preview</button><button className={alt} onClick={()=>{if(window.confirm("Cancel this class?"))action(current.id,"cancel");}}>Cancel class</button></>}{(current.status==="live"||(current.status==="expired"&&current.started_at))&&<button className={btn} onClick={()=>{if(window.confirm("End this class?"))action(current.id,"end");}}>End class</button>}</div>
    <h3 className="mt-6 font-semibold">Session roster & attendance</h3><p className="mb-3 text-body text-muted">Roster is captured at start. Join activity does not automatically mark anyone present.</p>
    {!current.roster?.length?<p className="text-body text-muted">No captured participants yet.</p>:<div className="space-y-3">{current.roster.map(m=><div key={m.student_id} className="rounded-tile border border-line p-4"><p className="font-medium">{m.student_id}</p><p className="my-2 text-body">Preview join: {date(m.first_join_at)} · Attendance: {m.attendance||"Unmarked"}</p>{current.status==="ended"&&<form key={m.student_id+String(m.attendance)+String(m.reason)} className="space-y-2" onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);action(current.id,"attendance",{student_id:m.student_id,status:String(f.get("status")),reason:String(f.get("reason"))});}}><label className={label}>Attendance<select name="status" required defaultValue={m.attendance||""} className={input}><option value="">Select status</option>{["Present","Absent","Excused"].map(s=><option key={s}>{s}</option>)}</select></label><label className={label}>Reason<input name="reason" required maxLength={500} defaultValue={m.reason||""} className={input}/></label><button className={alt}>Save attendance</button></form>}</div>)}</div>}</>:<><p className="my-3 text-body">Attendance: {current.attendance||"Not confirmed"}</p>{current.status==="live"&&<button className={btn} onClick={()=>action(current.id,"join")}>{current.joined_preview?"Rejoin preview":"Join classroom preview"}</button>}{current.joined_preview&&<p className="mt-3 text-body text-success">Your preview join is recorded.</p>}<div className="mt-5 rounded-card bg-slate-900 p-10 text-center text-white"><p className="font-semibold">Video classroom</p><p className="mt-2 text-body text-slate-300">Meeting provider not connected in this preview.</p></div></>}
    </Card>}
    </fieldset></div>;
}
