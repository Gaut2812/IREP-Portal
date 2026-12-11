"use client";
import {useEffect,useState,type FormEvent,type ReactNode} from "react";

type Batch={id:string;program:string;capacity:number;active:boolean};
type Lesson={id:string;title:string;content:string;completed?:boolean};
type Module={id:string;title:string;lessons:Lesson[]};
type Course={id:string;batch_id:string;title:string;description:string;status:string;modules?:Module[];lesson_count?:number;completed_count?:number};
const base="http://127.0.0.1:8001/api/v1/v2";
const input="w-full rounded-tile border border-line-strong bg-white px-3 py-2 text-body";
const label="block space-y-1 text-label font-medium";
const btn="rounded-tile bg-brand px-4 py-2 text-body font-semibold text-white disabled:opacity-50";
const alt="rounded-tile border border-line-strong bg-white px-3 py-2 text-body font-medium disabled:opacity-50";
const esc=encodeURIComponent;
async function request<T>(token:string,path:string,body?:object):Promise<T>{
  const headers:Record<string,string>={Authorization:"Bearer "+token};
  if(body)headers["Content-Type"]="application/json";
  const r=await fetch(base+path,{method:body?"POST":"GET",headers,body:body?JSON.stringify(body):undefined,cache:"no-store"});
  const d=await r.json();
  if(!r.ok)throw new Error(typeof d.detail==="string"?d.detail:"Request failed ("+r.status+")");
  return d as T;
}
function Card({title,children}:{title:string;children:ReactNode}){
  return <section className="rounded-card border border-line bg-white p-5 shadow-card"><h2 className="mb-4 text-heading font-semibold">{title}</h2>{children}</section>;
}
export default function CourseWorkspace({token,trainer,batches}:{token:string;trainer:boolean;batches:Batch[]}){
  const [items,setItems]=useState<Course[]>([]),[current,setCurrent]=useState<Course|null>(null),[busy,setBusy]=useState(true),[error,setError]=useState(""),[notice,setNotice]=useState("");
  const prefix=trainer?"/trainer/courses":"/student/courses";
  useEffect(()=>{let live=true;request<{items:Course[]}>(token,prefix).then(d=>{if(live){setItems(d.items);setBusy(false);}}).catch(e=>{if(live){setError(e.message);setBusy(false);}});return()=>{live=false;};},[token,prefix]);
  async function perform(work:()=>Promise<void>){
    if(busy)return;setBusy(true);setError("");setNotice("");
    try{await work();}catch(e){setError(e instanceof Error?e.message:"Request failed");}finally{setBusy(false);}
  }
  async function refresh(id?:string){
    const d=await request<{items:Course[]}>(token,prefix);setItems(d.items);
    if(id&&d.items.some(x=>x.id===id))setCurrent(await request<Course>(token,prefix+"/"+esc(id)));
    else setCurrent(null);
  }
  function open(id:string){void perform(async()=>{setCurrent(null);setCurrent(await request<Course>(token,prefix+"/"+esc(id)));});}
  function submit(e:FormEvent<HTMLFormElement>,path:string,body:(f:FormData)=>object,id?:string){
    e.preventDefault();const form=e.currentTarget,f=new FormData(form);
    void perform(async()=>{const r=await request<{id:string;status:string}>(token,path,body(f));form.reset();setNotice("Saved successfully.");await refresh(id||r.id);});
  }
  const lessons=current?.modules?.flatMap(m=>m.lessons)||[];
  const completed=lessons.filter(l=>l.completed).length;
  const draft=trainer&&current?.status==="draft";
  return <div className="space-y-5">
    {error&&<p role="alert" className="rounded-tile bg-danger-soft p-3 text-body text-danger">{error}</p>}
    {notice&&<p role="status" className="rounded-tile bg-success-soft p-3 text-body text-success">{notice}</p>}
    <button disabled={busy} className={alt} onClick={()=>void perform(()=>refresh(current?.id))}>{busy?"Working…":"Refresh courses"}</button>
    <fieldset disabled={busy} className="min-w-0 space-y-5">
      {trainer&&<Card title="Create course"><form className="grid gap-3" onSubmit={e=>submit(e,prefix,f=>({batch_id:String(f.get("batch")),title:String(f.get("title")),description:String(f.get("description"))}))}>
        <label className={label}>Assigned batch<select required name="batch" className={input}><option value="">Select batch</option>{batches.filter(b=>b.active).map(b=><option key={b.id} value={b.id}>{b.program} · {b.id.slice(-8)}</option>)}</select></label>
        <label className={label}>Course title<input name="title" required maxLength={160} className={input} placeholder="Python fundamentals"/></label>
        <label className={label}>Description<textarea name="description" required maxLength={2000} className={input}/></label><button className={btn}>Create draft</button>
      </form></Card>}
      {!trainer&&items.some(c=>(c.completed_count||0)<(c.lesson_count||0))&&(()=>{const c=items.find(c=>(c.completed_count||0)<(c.lesson_count||0))!;return <div className="v2-page-banner"><div><p>Continue learning</p><h2 className="font-semibold">{c.title}</h2><progress className="mt-3 w-full" max={c.lesson_count||1} value={c.completed_count||0}/></div><button className={btn} onClick={()=>open(c.id)}>Continue</button></div>;})()}
      {items.length===0?<Card title={trainer?"Your courses":"My courses"}><p className="text-body text-muted">No courses available.</p></Card>:<div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{items.map((c,i)=><button key={c.id} onClick={()=>open(c.id)} className="v2-course-card" style={{borderTopColor:["#9b86eb","#85b5ec","#73c9af","#e6b49b"][i%4]}}><div className="mb-3 flex justify-between gap-2 text-caption"><span className="rounded bg-brand-soft px-2 py-1 text-brand">{c.status}</span>{!trainer&&<span>{c.lesson_count??0} lessons</span>}</div><p className="font-semibold">{c.title}</p><p className="mt-1 text-body text-muted">{c.description}</p>{!trainer&&<><div className="mt-4 flex justify-between text-caption"><span>{c.completed_count??0} of {c.lesson_count??0} lessons</span><strong>{c.lesson_count?Math.round(100*(c.completed_count||0)/c.lesson_count):0}%</strong></div><progress className="mt-2 w-full" max={c.lesson_count||1} value={c.completed_count||0}/></>}<div className="mt-4 border-t border-line pt-3 text-right"><span className="rounded-tile border border-line px-3 py-1 text-caption font-semibold text-brand">{trainer?"Manage":c.lesson_count&&c.completed_count===c.lesson_count?"Review":c.completed_count?"Continue":"Start"}</span></div></button>)}</div>}

      {current&&<Card title={current.title}><p className="mb-4 whitespace-pre-wrap text-body text-muted">{current.description}</p>
        {!trainer&&<div className="mb-5"><p className="text-body font-semibold">{completed} / {lessons.length} lessons completed</p><progress value={completed} max={lessons.length||1} className="mt-2 w-full"/></div>}
        {draft&&<form className="mb-5 flex flex-wrap items-end gap-3" onSubmit={e=>submit(e,prefix+"/"+esc(current.id)+"/modules",f=>({title:String(f.get("title"))}),current.id)}><label className={label+" flex-1"}>Module title<input required name="title" maxLength={160} className={input}/></label><button className={btn}>Add module</button></form>}
        <div className="space-y-4">{current.modules?.map((m,i)=><section key={m.id} className="rounded-tile border border-line p-4"><h3 className="font-semibold">Module {i+1} · {m.title}</h3><div className="mt-3 space-y-3">{m.lessons.map((l,j)=><article key={l.id} className="rounded-tile bg-surface-2 p-4"><h4 className="font-medium">Lesson {j+1} · {l.title}</h4><p className="mt-2 whitespace-pre-wrap break-words text-body">{l.content}</p>{!trainer&&<button disabled={busy||l.completed} className={alt+" mt-3"} onClick={()=>void perform(async()=>{await request(token,prefix+"/"+esc(current.id)+"/lessons/"+esc(l.id)+"/complete",{});await refresh(current.id);})}>{l.completed?"Completed":"Mark complete"}</button>}</article>)}</div>
        {draft&&<form className="mt-4 space-y-3" onSubmit={e=>submit(e,prefix+"/"+esc(current.id)+"/modules/"+esc(m.id)+"/lessons",f=>({title:String(f.get("title")),content:String(f.get("content"))}),current.id)}><label className={label}>Lesson title<input required name="title" maxLength={160} className={input}/></label><label className={label}>Lesson content<textarea required name="content" maxLength={20000} rows={5} className={input}/></label><button className={alt}>Add lesson</button></form>}</section>)}</div>
        {draft&&<div className="mt-5 space-y-2"><p className="text-body text-muted">Publishing makes this text course available to the assigned batch. Published content cannot be changed in this preview.</p><button className={btn} disabled={!current.modules?.length||current.modules.some(m=>!m.lessons.length)} onClick={()=>{if(window.confirm("Publish this course? Published content is locked."))void perform(async()=>{await request(token,prefix+"/"+esc(current.id)+"/publish",{});await refresh(current.id);setNotice("Course published.");});}}>Publish course</button></div>}
      </Card>}
    </fieldset></div>;
}
