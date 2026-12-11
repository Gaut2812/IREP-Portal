"use client";
import {useEffect,useState,type FormEvent,type ReactNode} from "react";
type Batch={id:string;program:string;active:boolean};
type Lab={id:string;batch_id:string;title:string;instructions:string;kind:"cpu"|"gpu";session_minutes:number;status:string};
type Session={id:string;lab_id:string;student_id:string;title:string;kind:string;status:string;expires_at:string;used_seconds:number;remaining_seconds:number};
type Quota={kind:string;limit_seconds:number;used_seconds:number;remaining_seconds:number};
type Payload={items:Lab[];sessions?:Session[];quota?:Quota[];resets_at?:string};
const base="http://127.0.0.1:8001/api/v1/v2";
const input="w-full rounded-tile border border-line-strong bg-white px-3 py-2 text-body";
const label="block space-y-1 text-label font-medium";
const btn="rounded-tile bg-brand px-4 py-2 text-body font-semibold text-white disabled:opacity-50";
const alt="rounded-tile border border-line-strong bg-white px-3 py-2 text-body font-medium disabled:opacity-50";
const esc=encodeURIComponent;
const clock=(n:number)=>Math.floor(n/60)+":"+String(n%60).padStart(2,"0");
async function request<T>(token:string,path:string,body?:object):Promise<T>{
  const headers:Record<string,string>={Authorization:"Bearer "+token};
  if(body)headers["Content-Type"]="application/json";
  const r=await fetch(base+path,{method:body?"POST":"GET",headers,body:body?JSON.stringify(body):undefined,cache:"no-store"});
  const d=await r.json();if(!r.ok)throw new Error(typeof d.detail==="string"?d.detail:"Request failed ("+r.status+")");return d as T;
}
function Card({title,children}:{title:string;children:ReactNode}){
  return <section className="rounded-card border border-line bg-white p-5 shadow-card"><h2 className="mb-4 text-heading font-semibold">{title}</h2>{children}</section>;
}
export default function LabWorkspace({token,trainer,batches}:{token:string;trainer:boolean;batches:Batch[]}){
  const [data,setData]=useState<Payload>({items:[]}),[selected,setSelected]=useState(""),[usage,setUsage]=useState<Session[]>([]);
  const [busy,setBusy]=useState(true),[error,setError]=useState(""),[notice,setNotice]=useState(""),[left,setLeft]=useState(0);
  const prefix=trainer?"/trainer/labs":"/student/labs";
  const active=data.sessions?.find(s=>s.status==="active");
  useEffect(()=>{let live=true;request<Payload>(token,prefix).then(d=>{if(live){setData(d);setBusy(false);}}).catch(e=>{if(live){setError(e.message);setBusy(false);}});return()=>{live=false;};},[token,prefix]);
  useEffect(()=>{
    if(!active){setLeft(0);return;}
    const deadline=performance.now()+active.remaining_seconds*1000;
    const tick=()=>setLeft(Math.max(0,Math.ceil((deadline-performance.now())/1000)));
    tick();const timer=window.setInterval(tick,500);return()=>window.clearInterval(timer);
  },[active]);
  async function perform(work:()=>Promise<void>){
    if(busy)return;setBusy(true);setError("");setNotice("");
    try{await work();}catch(e){setError(e instanceof Error?e.message:"Request failed");}finally{setBusy(false);}
  }
  async function refresh(id=selected){
    const d=await request<Payload>(token,prefix);setData(d);
    if(trainer&&id&&d.items.some(x=>x.id===id)){setSelected(id);setUsage((await request<{items:Session[]}>(token,prefix+"/"+esc(id)+"/usage")).items);}
    else{setSelected("");setUsage([]);}
  }
  function create(e:FormEvent<HTMLFormElement>){
    e.preventDefault();const form=e.currentTarget,f=new FormData(form);
    void perform(async()=>{const r=await request<{id:string}>(token,prefix,{batch_id:String(f.get("batch")),title:String(f.get("title")),instructions:String(f.get("instructions")),kind:String(f.get("kind")),session_minutes:Number(f.get("minutes"))});form.reset();await refresh(r.id);setNotice("Lab draft created.");});
  }
  function action(path:string,message:string,id?:string){
    void perform(async()=>{await request(token,path,{});await refresh(id);setNotice(message);});
  }
  const chosen=data.items.find(x=>x.id===selected);
  function history(rows:Session[]){return !rows.length?<p className="text-body text-muted">No preview sessions yet.</p>:<div className="overflow-x-auto"><table className="w-full text-left text-body"><thead><tr>{(trainer?["Student","Lab","Status","Used (min:sec)"]:["Lab","Status","Used (min:sec)"]).map(h=><th key={h} className="p-2 text-muted">{h}</th>)}</tr></thead><tbody>{rows.map(s=><tr key={s.id} className="border-t border-line">{trainer&&<td className="p-2">{s.student_id}</td>}<td className="p-2">{s.title}</td><td className="p-2">{s.status}</td><td className="p-2">{clock(s.used_seconds)}</td></tr>)}</tbody></table></div>;}
  return <div className="space-y-5">
    <p className="rounded-tile border border-line bg-white p-3 text-body font-medium">Usage preview only — no notebook, CPU instance or GPU is provisioned, and no cloud billing occurs. Allowances reset monthly in UTC.</p>
    {error&&<p role="alert" className="rounded-tile bg-danger-soft p-3 text-body text-danger">{error}</p>}
    {notice&&<p role="status" className="rounded-tile bg-success-soft p-3 text-body text-success">{notice}</p>}
    <button disabled={busy} className={alt} onClick={()=>void perform(()=>refresh())}>{busy?"Working…":"Refresh labs"}</button>
    <fieldset disabled={busy} className="min-w-0 space-y-5">
    {trainer?<Card title="Create virtual lab"><form onSubmit={create} className="space-y-3"><label className={label}>Assigned batch<select name="batch" required className={input}><option value="">Select batch</option>{batches.filter(b=>b.active).map(b=><option key={b.id} value={b.id}>{b.program} · {b.id.slice(-8)}</option>)}</select></label><label className={label}>Lab title<input name="title" required maxLength={160} className={input}/></label><label className={label}>Lab instructions<textarea name="instructions" required maxLength={10000} rows={5} className={input}/></label><label className={label}>Requested resource<select name="kind" className={input}><option value="cpu">CPU notebook</option><option value="gpu">GPU / AI notebook</option></select></label><label className={label}>Maximum session minutes<input name="minutes" type="number" min={5} max={120} required defaultValue={120} className={input}/></label><button className={btn}>Create draft</button></form></Card>:<><div className="grid gap-3 sm:grid-cols-2">{data.quota?.map(q=><Card key={q.kind} title={q.kind.toUpperCase()+" monthly preview allowance"}><p className="text-kpi font-bold">{clock(q.remaining_seconds)} <span className="text-label">min:sec remaining</span></p><progress className="my-3 w-full" max={q.limit_seconds} value={q.used_seconds}/><p className="text-caption text-muted">Used {clock(q.used_seconds)} of {clock(q.limit_seconds)} · refresh for latest usage.</p></Card>)}</div>{data.resets_at&&<p className="text-caption text-muted">Resets: {new Date(data.resets_at).toLocaleString()}</p>}
    {active&&<Card title="Active preview session"><p className="font-semibold">{active.title}</p><p className="my-3 text-kpi font-bold">{clock(left)} <span className="text-label">min:sec remaining</span></p><p className="mb-3 text-body text-muted">Server expiry: {new Date(active.expires_at).toLocaleString()}. Closing the browser does not stop the preview timer.</p><button className={btn} onClick={()=>action("/student/lab-sessions/"+esc(active.id)+"/stop","Session released or already expired.")}>Stop / release session</button></Card>}</>}
    <Card title={trainer?"Your virtual labs":"Available labs"}>{!data.items.length?<p className="text-body text-muted">No labs available.</p>:<div className="grid gap-3 sm:grid-cols-2">{data.items.map(l=><article key={l.id} className="rounded-card border border-line bg-surface-2 p-4"><h3 className="font-semibold">{l.title}</h3><p className="my-2 text-caption text-brand">{l.kind.toUpperCase()} · {l.session_minutes} min · {l.status}</p><p className="mb-3 whitespace-pre-wrap break-words text-body">{l.instructions}</p>{trainer?<button className={alt} onClick={()=>void perform(()=>refresh(l.id))}>Manage lab</button>:<button className={btn} disabled={!!active&&active.lab_id!==l.id&&left>0} onClick={()=>action(prefix+"/"+esc(l.id)+"/launch","Preview reservation recorded.")}>{active?.lab_id===l.id&&left>0?"Resume preview":"Launch preview"}</button>}</article>)}</div>}</Card>
    {trainer&&chosen&&<Card title={chosen.title+" · Management"}>{chosen.status==="draft"&&<button className={btn+" mb-4"} onClick={()=>action(prefix+"/"+esc(chosen.id)+"/publish","Lab published.",chosen.id)}>Publish lab</button>}<h3 className="mb-3 font-semibold">Batch preview usage</h3>{history(usage)}</Card>}
    {!trainer&&<Card title="My usage history">{history(data.sessions||[])}</Card>}
    </fieldset></div>;
}
