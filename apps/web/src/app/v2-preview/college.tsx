"use client";
import {useEffect,useState} from "react";
type Student={student_id:string;name:string;register_no:string;program:string;study_year:number|null;allocated:boolean;score:number|null;coverage_weight:number;status:string};
type Page={college_name:string;total:number;offset:number;limit:number;items:Student[];policy_version:string};
type Component={key:string;label:string;weight:number;score:number|null;observed:number;assigned:number;note:string};
type Report={student_id:string;score:number|null;coverage_weight:number;status:string;components:Component[];computed_at:string};
const base="http://127.0.0.1:8001/api/v1/v2/college/readiness";
const button="rounded-tile border border-line-strong bg-white px-3 py-2 text-body font-medium disabled:opacity-50";
async function get<T>(token:string,path=""):Promise<T>{
  const r=await fetch(base+path,{headers:{Authorization:"Bearer "+token},cache:"no-store"});
  const d=await r.json();if(!r.ok)throw new Error(typeof d.detail==="string"?d.detail:"Request failed");return d as T;
}
export default function CollegeWorkspace({token}:{token:string}){
  const [page,setPage]=useState<Page|null>(null),[offset,setOffset]=useState(0),[refresh,setRefresh]=useState(0),[selected,setSelected]=useState(""),[detail,setDetail]=useState<Report|null>(null),[busy,setBusy]=useState(true),[detailBusy,setDetailBusy]=useState(false),[error,setError]=useState(""),[query,setQuery]=useState("");
  useEffect(()=>{
    let active=true;setBusy(true);setError("");setPage(null);setSelected("");setDetail(null);
    get<Page>(token,"?offset="+offset+"&limit=50").then(p=>{if(active){setPage(p);setBusy(false);}}).catch(e=>{if(active){setError(e.message);setBusy(false);}});
    return()=>{active=false;};
  },[token,offset,refresh]);
  useEffect(()=>{
    let active=true;setDetail(null);setDetailBusy(false);
    if(!selected)return;
    setDetailBusy(true);
    get<Report>(token,"/"+encodeURIComponent(selected)).then(r=>{if(active){setDetail(r);setDetailBusy(false);}}).catch(e=>{if(active){setError(e.message);setDetailBusy(false);}});
    return()=>{active=false;};
  },[token,selected]);
  const rows=(page?.items||[]).filter(s=>(s.name+" "+s.register_no+" "+s.program).toLowerCase().includes(query.toLowerCase()));
  const student=page?.items.find(s=>s.student_id===selected);
  return <div className="space-y-5">
    <section className="rounded-card border border-line bg-white p-5"><h2 className="text-title font-bold">{page?.college_name||"College placement readiness"}</h2><p className="mt-2 text-body text-muted">Read-only development preview. Only verified, active students affiliated with this college are included. Provisional readiness is not hiring eligibility.</p><button className={button+" mt-3"} disabled={busy} onClick={()=>setRefresh(x=>x+1)}>{busy?"Loading…":"Refresh readiness"}</button></section>
    {error&&<p role="alert" className="rounded-tile bg-danger-soft p-3 text-body text-danger">{error}</p>}
    {page&&<><div className="grid gap-3 sm:grid-cols-3">{[["Verified students (all)",page.total],["Allocated (this page)",page.items.filter(s=>s.allocated).length],["Evidence complete (this page)",page.items.filter(s=>s.score!==null).length]].map(([label,value])=><div key={label} className="rounded-card border border-line bg-white p-4"><p className="text-label text-muted">{label}</p><p className="text-kpi font-bold">{value}</p></div>)}</div>
    <section className="rounded-card border border-line bg-white p-5"><div className="mb-4 flex flex-wrap items-center justify-between gap-3"><h2 className="font-semibold">Student readiness</h2><input aria-label="Filter current page" placeholder="Filter current page" value={query} onChange={e=>setQuery(e.target.value)} className="rounded-tile border border-line-strong px-3 py-2"/></div>
    <div className="overflow-x-auto"><table className="w-full text-left text-body"><thead><tr>{["Student","Register no.","Program / year","Enrollment","Evidence","Preview score","Action"].map(h=><th key={h} className="p-2 text-muted">{h}</th>)}</tr></thead><tbody>{rows.map(s=><tr key={s.student_id} className="border-t border-line"><td className="p-2 font-medium">{s.name}</td><td className="p-2">{s.register_no}</td><td className="p-2">{s.program} / {s.study_year??"—"}</td><td className="p-2">{s.allocated?"Allocated":"Awaiting allocation"}</td><td className="p-2">{s.coverage_weight}%</td><td className="p-2">{s.score??"Insufficient evidence"}</td><td className="p-2"><button className={button} onClick={()=>{setError("");setSelected(s.student_id);}}>View report</button></td></tr>)}</tbody></table></div>
    {!rows.length&&<p className="p-4 text-body text-muted">No matching students.</p>}<div className="mt-4 flex flex-wrap items-center justify-between gap-2"><p className="text-caption text-muted">{page.total?offset+1:0}–{Math.min(offset+page.limit,page.total)} of {page.total}</p><div className="flex gap-2"><button className={button} disabled={offset===0||busy} onClick={()=>setOffset(x=>Math.max(0,x-50))}>Previous</button><button className={button} disabled={offset+page.limit>=page.total||busy} onClick={()=>setOffset(x=>x+50)}>Next</button></div></div></section></>}
    {detailBusy&&<p className="text-body text-muted">Loading student report…</p>}
    {detail&&student&&<section className="space-y-4 rounded-card border border-line bg-white p-5"><div className="flex items-start justify-between gap-3"><div><h2 className="text-heading font-semibold">{student.name} · Readiness report</h2><p className="text-body text-muted">{detail.status}</p><p className="my-2 text-kpi font-bold">{detail.score===null?"Not available":detail.score+" / 100"}</p><p className="text-body">Evidence coverage: {detail.coverage_weight}%</p></div><button className={button} onClick={()=>setSelected("")}>Close</button></div>{detail.components.map(c=><article key={c.key} className="rounded-tile border border-line p-4"><div className="flex justify-between gap-2"><h3 className="font-semibold">{c.label}</h3><p>{c.score===null?"No evidence":c.score+"%"}</p></div><p className="text-caption text-muted">Weight {c.weight}% · Evidence {c.observed}/{c.assigned}</p>{c.score!==null&&<progress className="mt-2 w-full" max={100} value={c.score}/>}<p className="mt-2 text-body text-muted">{c.note}</p></article>)}<p className="text-caption text-muted">Calculated {new Date(detail.computed_at).toLocaleString()}</p></section>}
  </div>;
}
