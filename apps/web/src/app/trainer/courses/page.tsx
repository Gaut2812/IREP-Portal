"use client";
import React,{useEffect,useState} from "react";
import {AppShell} from "@/components/AppShell";
import {RoleGuard} from "@/components/RoleGuard";
import {fetchApi,ApiError} from "@/lib/api";
type Course={id:string;title:string;description:string;batch_id:string;skill_key:string;status:string;lessons:number};
type Detail=Course&{
  items:{id:string;title:string;body:string;position:number;duration_min:number}[];
  progress:{id:string;name:string;completed:number}[];
};
type Data={batches:{id:string;name:string;track:string}[];courses:Course[];skills:{key:string;label:string}[]};
const card="rounded-card border border-line bg-white p-5 shadow-card space-y-3";
const input="w-full rounded-tile border border-line bg-surface-2 p-2 text-xs";
const btn="rounded-tile bg-brand px-3 py-2 text-xs font-semibold text-white disabled:opacity-50";
const alt="rounded-tile border border-line-strong bg-white px-3 py-2 text-xs font-semibold text-brand disabled:opacity-50";
export default function TrainerCourses(){
 const [data,setData]=useState<Data>({batches:[],courses:[],skills:[]}),[current,setCurrent]=useState<Detail|null>(null),[busy,setBusy]=useState(true),[error,setError]=useState(""),[notice,setNotice]=useState("");
 const base="/trainer/courses";
 const msg=(e:unknown)=>e instanceof ApiError?e.detail:"Request failed.";
 async function load(id?:string){const d=await fetchApi<Data>(base);setData(d);if(id)setCurrent(await fetchApi<Detail>(base+"/"+encodeURIComponent(id)));else setCurrent(null);}
 useEffect(()=>{let live=true;fetchApi<Data>(base).then(d=>{if(live){setData(d);setBusy(false);}}).catch(e=>{if(live){setError(msg(e));setBusy(false);}});return()=>{live=false;};},[]);
 async function perform(work:()=>Promise<void>){if(busy)return;setBusy(true);setError("");setNotice("");try{await work();}catch(e){setError(msg(e));}finally{setBusy(false);}}
 const post=<T,>(url:string,body:object={})=>fetchApi<T>(url,{method:"POST",body:JSON.stringify(body)});
 return <RoleGuard allowedRoles={["trainer"]}><AppShell pageTitle="Course management"><div className="space-y-4 max-w-6xl"><p className="text-body text-muted">Create batch-specific courses using the original learning library. Existing IREP library content remains available to students. Published lessons appear in My Courses.</p>
 {error&&<p role="alert" className="text-xs text-red-600">{error}</p>}{notice&&<p role="status" className="text-body text-success">{notice}</p>}
 <section className={card}><h2 className="font-semibold">Create course</h2><form className="space-y-3" onSubmit={e=>{e.preventDefault();const form=e.currentTarget;const f=new FormData(form);void perform(async()=>{const c=await post<Course>(base,Object.fromEntries(f.entries()));form.reset();await load(c.id);setNotice("Draft created.");});}}><fieldset disabled={busy} className="space-y-3"><label className="block text-xs font-semibold">Assigned batch<select required name="batch_id" className={input}><option value="">Select batch</option>{data.batches.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select></label><label className="block text-xs font-semibold">Course title<input required name="title" maxLength={255} className={input}/></label><label className="block text-xs font-semibold">Description<textarea required name="description" maxLength={5000} className={input}/></label><label className="block text-xs font-semibold">Skill<select required name="skill_key" className={input}><option value="">Select skill</option>{data.skills.map(s=><option key={s.key} value={s.key}>{s.label}</option>)}</select></label><button className={btn}>Create draft</button></fieldset></form></section>
 <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{data.courses.map(c=><section className={card} key={c.id}><p className="text-caption text-muted">{c.status} · {c.lessons} lessons</p><h2 className="font-semibold">{c.title}</h2><p className="text-body">{c.description}</p><button className={alt} disabled={busy} onClick={()=>void perform(()=>load(c.id))}>Manage course</button></section>)}</div>{!busy&&!data.courses.length&&<p className={card}>No trainer-created courses yet.</p>}
 {current&&<section className={card}><h2 className="font-semibold">{current.title}</h2>{current.items.map(l=><article key={l.id} className="border-t border-line pt-3"><p className="font-semibold text-body">{l.position}. {l.title} · {l.duration_min} min</p><p className="text-body whitespace-pre-wrap">{l.body}</p></article>)}
 {current.status==="published"&&<div className="border-t border-line pt-3">
   <h3 className="font-semibold text-body">Student progress</h3>
   {current.progress.length ? <ul className="divide-y divide-line-soft">
     {current.progress.map(student=><li key={student.id} className="flex justify-between gap-2 py-2 text-body">
       <span>{student.name}</span><span>{student.completed} / {current.lessons} lessons</span>
     </li>)}
   </ul> : <p className="text-body text-muted">No active students in this batch.</p>}
 </div>}
 {current.status==="draft"&&<><form className="space-y-3" onSubmit={e=>{e.preventDefault();const form=e.currentTarget;const f=new FormData(form);void perform(async()=>{await post(base+"/"+current.id+"/lessons",{title:f.get("title"),body:f.get("body"),duration_min:Number(f.get("duration_min"))});form.reset();await load(current.id);setNotice("Lesson added.");});}}><fieldset disabled={busy} className="space-y-3"><label className="block text-xs font-semibold">Lesson title<input name="title" required maxLength={255} className={input}/></label><label className="block text-xs font-semibold">Lesson content<textarea name="body" required maxLength={20000} rows={5} className={input}/></label><label className="block text-xs font-semibold">Duration (minutes)<input name="duration_min" type="number" min={1} max={180} defaultValue={20} required className={input}/></label><button className={alt}>Add lesson</button></fieldset></form><button className={btn} disabled={busy||!current.items.length} onClick={()=>{if(window.confirm("Publish this course to the assigned batch?"))void perform(async()=>{await post(base+"/"+current.id+"/publish");await load(current.id);setNotice("Course published.");});}}>Publish course</button></>}</section>}
 </div></AppShell></RoleGuard>;
}
