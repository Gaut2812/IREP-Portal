"use client";
import {useEffect,useState} from "react";
type Batch={id:string;program:string;active:boolean};
type Component={key:string;label:string;weight:number;score:number|null;observed:number;assigned:number;note:string};
type Report={student_id:string;batch_id:string|null;policy_version:string;computed_at:string;mode:string;score:number|null;coverage_weight:number;status:string;components:Component[]};
const base="http://127.0.0.1:8001/api/v1/v2";
const button="rounded-tile border border-line-strong bg-white px-3 py-2 text-body font-medium disabled:opacity-50";
async function get<T>(token:string,path:string):Promise<T>{
  const r=await fetch(base+path,{headers:{Authorization:"Bearer "+token},cache:"no-store"});
  const d=await r.json();if(!r.ok)throw new Error(typeof d.detail==="string"?d.detail:"Request failed");return d as T;
}
function ReportCard({report:r}:{report:Report}){
  return <section className="space-y-4 rounded-card border border-line bg-white p-5 shadow-card">
    <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-label text-muted">Preview readiness index</p><p className="text-kpi font-bold">{r.score===null?"Not available":r.score+" / 100"}</p><p className="text-body text-muted">{r.status}</p></div><div><p className="text-label text-muted">Evidence coverage</p><p className="text-kpi font-bold">{r.coverage_weight}%</p></div></div>
    <progress className="w-full" max={100} value={r.coverage_weight}/>
    {r.components.map(c=><article key={c.key} className="rounded-tile border border-line p-4"><div className="flex justify-between gap-2"><h3 className="font-semibold">{c.label}</h3><p className="font-semibold">{c.score===null?"No evidence":c.score+"%"}</p></div><p className="my-1 text-caption text-muted">Weight {c.weight}% · Evidence {c.observed}/{c.assigned}</p>{c.score!==null&&<progress className="w-full" max={100} value={c.score}/>}<p className="mt-2 text-body text-muted">{c.note}</p></article>)}
    <p className="text-caption text-muted">Policy {r.policy_version} · Calculated {new Date(r.computed_at).toLocaleString()}</p>
  </section>;
}
export default function ReadinessWorkspace({token,trainer,batches}:{token:string;trainer:boolean;batches:Batch[]}){
  const [batch,setBatch]=useState(""),[reports,setReports]=useState<Report[]>([]),[selected,setSelected]=useState(""),[busy,setBusy]=useState(false),[error,setError]=useState(""),[revision,setRevision]=useState(0);
  useEffect(()=>{
    let active=true;
    setReports([]);setSelected("");setError("");
    if(trainer&&!batch){setBusy(false);return;}
    setBusy(true);
    const request=trainer?get<{items:Report[]}>(token,"/trainer/batches/"+encodeURIComponent(batch)+"/readiness").then(d=>d.items):get<Report>(token,"/student/readiness").then(r=>[r]);
    request.then(rows=>{if(active){setReports(rows);setSelected(rows[0]?.student_id||"");setBusy(false);}}).catch(e=>{if(active){setError(e.message);setBusy(false);}});
    return()=>{active=false;};
  },[token,trainer,batch,revision]);
  const current=reports.find(r=>r.student_id===selected);
  return <div className="space-y-5">
    <p className="rounded-tile border border-line bg-white p-4 text-body">Development preview only. These provisional weights and evidence rules are not an approved placement policy. No ranking, eligibility or hiring decision is generated. Preview GPU minutes and ungraded code submissions do not contribute.</p>
    {error&&<p role="alert" className="rounded-tile bg-danger-soft p-3 text-body text-danger">{error}</p>}
    <div className="flex flex-wrap items-end gap-3">{trainer&&<label className="flex-1 space-y-1 text-label font-medium">Assigned batch<select className="block w-full rounded-tile border border-line-strong bg-white px-3 py-2" value={batch} onChange={e=>setBatch(e.target.value)}><option value="">Select batch</option>{batches.filter(b=>b.active).map(b=><option key={b.id} value={b.id}>{b.program} · {b.id.slice(-8)}</option>)}</select></label>}<button disabled={busy||(trainer&&!batch)} className={button} onClick={()=>setRevision(r=>r+1)}>{busy?"Calculating…":"Refresh evidence"}</button></div>
    {trainer&&batch&&<section className="rounded-card border border-line bg-white p-4"><h2 className="mb-3 font-semibold">Batch evidence summary</h2><div className="overflow-x-auto"><table className="w-full text-left text-body"><thead><tr><th className="p-2">Student</th><th className="p-2">Evidence</th><th className="p-2">Preview score</th><th className="p-2">Action</th></tr></thead><tbody>{reports.map(r=><tr key={r.student_id} className="border-t border-line"><td className="p-2">{r.student_id}</td><td className="p-2">{r.coverage_weight}%</td><td className="p-2">{r.score??"Not available"}</td><td className="p-2"><button className={button} onClick={()=>setSelected(r.student_id)}>View</button></td></tr>)}</tbody></table></div>{!busy&&!reports.length&&<p className="text-body text-muted">No allocated students.</p>}</section>}
    {current&&<ReportCard report={current}/>}
  </div>;
}
