"use client";
import React,{useCallback,useEffect,useState} from "react";
import {AppShell} from "@/components/AppShell";
import {RoleGuard} from "@/components/RoleGuard";
import {fetchApi,ApiError} from "@/lib/api";
type Row={program:string|null;id:string;name:string;email:string;register_no:string;college:string;department:string;semester:number;status:string;review_reason:string|null};
type Batch={id:string;name:string;track:string};
const input="w-full rounded-tile border border-line bg-surface-2 p-2 text-xs";
const btn="rounded-tile bg-brand px-3 py-2 text-xs font-semibold text-white disabled:opacity-50";
export default function StudentApplications(){
 const [rows,setRows]=useState<Row[]>([]),[offset,setOffset]=useState(0),[total,setTotal]=useState(0),[selected,setSelected]=useState(""),[batches,setBatches]=useState<Batch[]>([]),[busy,setBusy]=useState(true),[error,setError]=useState(""),[notice,setNotice]=useState(""),[link,setLink]=useState("");
 const load=useCallback((signal?:AbortSignal)=>
   fetchApi<{items:Row[];total:number}>("/admin/student-applications?offset="+offset,{signal})
     .then(d=>{if(!signal?.aborted){setRows(d.items);setTotal(d.total);setError("");}})
     .catch(e=>{if(!signal?.aborted)setError(e instanceof ApiError?e.detail:"Unable to load applications.");})
     .finally(()=>{if(!signal?.aborted)setBusy(false);}),[offset]);
 useEffect(()=>{const controller=new AbortController();void load(controller.signal);return()=>controller.abort();},[load]);
 async function action(path:string,body:object){setBusy(true);setError("");setNotice("");setLink("");
 try{const r=await fetchApi<{status:string;invite_link?:string;invite?:string}>(path,{method:"POST",body:JSON.stringify(body)});setNotice(r.invite||"Saved: "+r.status);setLink(r.invite_link||"");setSelected("");setBatches([]);await load();}catch(e){setError(e instanceof ApiError?e.detail:"Action failed.");}finally{setBusy(false);}}
 async function choose(id:string){setSelected(id);setBatches([]);setBusy(true);setError("");try{setBatches((await fetchApi<{items:Batch[]}>("/admin/student-applications/"+encodeURIComponent(id)+"/batches")).items);}catch(e){setError(e instanceof ApiError?e.detail:"Unable to load batches.");}finally{setBusy(false);}}
 return <RoleGuard allowedRoles={["admin"]}><AppShell pageTitle="Student applications"><div className="space-y-4 max-w-6xl"><p className="text-body text-muted">Verify affiliation through authorized college records. Choose an eligible program batch or a matching college batch. Allocation issues a one-time password setup invitation.</p>
 {error&&<p role="alert" className="text-xs text-red-600">{error}</p>}{notice&&<p role="status" className="text-body text-success">{notice}</p>}{link&&<div className="rounded-card border border-line bg-white p-4"><p className="text-body font-semibold">Private one-time invitation link</p><p className="break-all text-xs">{link}</p><p className="mt-2 text-caption text-muted">Share securely only with the verified applicant. Do not put this link in source control.</p></div>}
 <div className="flex items-center justify-between"><p className="text-body">{total} applications</p><button className={btn} disabled={busy} onClick={()=>{setBusy(true);void load();}}>Refresh</button></div>
 {rows.map(r=><article key={r.id} className="rounded-card border border-line bg-white p-4 space-y-3"><div className="flex flex-wrap items-start justify-between gap-2"><div><h2 className="font-semibold">{r.name}</h2><p className="text-xs text-muted">{r.email} · {r.register_no}</p><p className="text-xs">{r.college} · {r.department} · Semester {r.semester}</p></div><span className="rounded-tile bg-surface-2 px-3 py-1 text-xs capitalize">{r.status}</span></div>
 {r.program&&<p className="text-body">Selected program: {r.program}</p>}
 {r.review_reason&&<p className="text-xs text-muted">{r.review_reason}</p>}
 {r.status==="pending"&&<form className="flex flex-wrap gap-2" onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);void action("/admin/student-applications/"+encodeURIComponent(r.id)+"/review",{decision:String(f.get("decision")),reason:String(f.get("reason"))});}}><fieldset disabled={busy} className="flex flex-wrap gap-2"><select name="decision" aria-label="Decision" className={input}><option value="verified">Verify</option><option value="rejected">Reject</option></select><input name="reason" required minLength={3} maxLength={500} placeholder="Verification evidence reference / reason" className={input}/><button className={btn}>Save review</button></fieldset></form>}
 {r.status==="verified"&&<><button disabled={busy} className={btn} onClick={()=>void choose(r.id)}>Select eligible batch</button>{selected===r.id&&<form className="space-y-2" onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);void action("/admin/student-applications/"+encodeURIComponent(r.id)+"/allocate",{batch_id:String(f.get("batch"))});}}><select required name="batch" className={input}><option value="">Select batch</option>{batches.map(b=><option key={b.id} value={b.id}>{b.name} · {b.track}</option>)}</select>{!busy&&!batches.length&&<p className="text-xs text-muted">No eligible assigned batch.</p>}<button disabled={busy||!batches.length} className={btn}>Allocate and invite</button></form>}</>}
 </article>)}
 {!busy&&!rows.length&&<p className="rounded-card border border-line bg-white p-6 text-center text-muted">No applications.</p>}
 <div className="flex gap-2"><button className={btn} disabled={busy||!offset} onClick={()=>{setBusy(true);setLink("");setOffset(n=>Math.max(0,n-50));}}>Previous</button><button className={btn} disabled={busy||offset+50>=total} onClick={()=>{setBusy(true);setLink("");setOffset(n=>n+50);}}>Next</button></div></div></AppShell></RoleGuard>;
}
