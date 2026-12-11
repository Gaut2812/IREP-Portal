"use client";
import {useEffect,useState,type FormEvent,type ReactNode} from "react";
type Batch={id:string;program:string;active:boolean};
type Case={id:string;input_data:string;expected_output:string;is_hidden:boolean};
type Problem={id:string;batch_id:string;title:string;description:string;difficulty:string;status:string;cases?:Case[]};
type Attempt={id:string;student_id:string;language:string;status:string;passed:number|null;total:number|null;created_at:string};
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
export default function CodingWorkspace({token,trainer,batches}:{token:string;trainer:boolean;batches:Batch[]}){
  const [items,setItems]=useState<Problem[]>([]),[current,setCurrent]=useState<Problem|null>(null),[history,setHistory]=useState<Attempt[]>([]);
  const [busy,setBusy]=useState(true),[error,setError]=useState(""),[notice,setNotice]=useState(""),[runner,setRunner]=useState("ungraded");
  const [source,setSource]=useState(""),[language,setLanguage]=useState("python");
  const prefix=trainer?"/trainer/coding":"/student/coding";
  useEffect(()=>{let live=true;request<{items:Problem[];runner?:string}>(token,prefix).then(d=>{if(live){setItems(d.items);setRunner(d.runner||"ungraded");setBusy(false);}}).catch(e=>{if(live){setError(e.message);setBusy(false);}});return()=>{live=false;};},[token,prefix]);
  async function perform(work:()=>Promise<void>){
    if(busy)return;setBusy(true);setError("");setNotice("");
    try{await work();}catch(e){setError(e instanceof Error?e.message:"Request failed");}finally{setBusy(false);}
  }
  async function refresh(id?:string){
    const d=await request<{items:Problem[];runner?:string}>(token,prefix);
    setItems(d.items);setRunner(d.runner||"ungraded");
    if(id&&d.items.some(x=>x.id===id)){
      const [p,h]=await Promise.all([request<Problem>(token,prefix+"/"+esc(id)),request<{items:Attempt[]}>(token,prefix+"/"+esc(id)+"/submissions")]);
      setCurrent(p);setHistory(h.items);
    }else{setCurrent(null);setHistory([]);}
  }
  function submit(e:FormEvent<HTMLFormElement>,path:string,body:(f:FormData)=>object,id?:string){
    e.preventDefault();const form=e.currentTarget,f=new FormData(form);
    void perform(async()=>{const r=await request<{id:string;status:string}>(token,path,body(f));form.reset();setNotice("Saved successfully.");await refresh(id||r.id);});
  }
  const draft=trainer&&current?.status==="draft";
  return <div className="space-y-5">
    {error&&<p role="alert" className="rounded-tile bg-danger-soft p-3 text-body text-danger">{error}</p>}
    {notice&&<p role="status" className="rounded-tile bg-success-soft p-3 text-body text-success">{notice}</p>}
    <button disabled={busy} className={alt} onClick={()=>void perform(()=>refresh(current?.id))}>{busy?"Working…":"Refresh problems"}</button>
    {!trainer&&<p className="rounded-tile border border-line bg-white p-3 text-body">{runner==="judge0"?"Judge0 configured: submissions will be sent to the sandbox.":"Local preview: solutions are saved but not executed or graded. Real judging requires Judge0."}</p>}
    <fieldset disabled={busy} className="min-w-0 space-y-5">
    {trainer&&<Card title="Create coding problem"><form className="space-y-3" onSubmit={e=>submit(e,prefix,f=>({batch_id:String(f.get("batch")),title:String(f.get("title")),description:String(f.get("description")),difficulty:String(f.get("difficulty"))}))}>
      <label className={label}>Assigned batch<select required name="batch" className={input}><option value="">Select batch</option>{batches.filter(b=>b.active).map(b=><option key={b.id} value={b.id}>{b.program} · {b.id.slice(-8)}</option>)}</select></label>
      <label className={label}>Problem title<input required name="title" maxLength={160} className={input}/></label>
      <label className={label}>Problem statement (include input, output and constraints)<textarea required name="description" maxLength={10000} rows={5} className={input}/></label>
      <label className={label}>Difficulty<select name="difficulty" className={input}>{["Easy","Medium","Hard"].map(d=><option key={d}>{d}</option>)}</select></label><button className={btn}>Create draft</button></form></Card>}
    <div className={trainer?"space-y-5":"v2-coding-grid"}><aside><Card title={trainer?"Your coding problems":"Problems"}>{items.length===0?<p className="text-body text-muted">No problems available.</p>:<div className={trainer?"grid gap-3 sm:grid-cols-2":"grid gap-2"}>{items.map(p=><button key={p.id} onClick={()=>void perform(async()=>{setCurrent(null);setSource("");await refresh(p.id);})} className={"rounded-card border p-4 text-left "+(current?.id===p.id?"border-brand bg-brand-soft":"border-line bg-surface-2")}><p className="font-semibold">{p.title}</p><p className="mt-2 text-caption text-muted">{p.difficulty} · {p.status} · Batch {p.batch_id.slice(-8)}</p></button>)}</div>}</Card></aside><div className="space-y-4">
    {current&&<><Card title={current.title}><p className="whitespace-pre-wrap break-words text-body">{current.description}</p><h3 className="mt-5 font-semibold">{trainer?"Test cases":"Public examples"}</h3>
      <div className="mt-3 space-y-3">{current.cases?.map((c,i)=><div key={c.id} className="rounded-tile bg-surface-2 p-4"><p className="font-medium">Test {i+1} · {c.is_hidden?"Hidden":"Public"}</p><p className="mt-2 text-label text-muted">Input</p><pre className="whitespace-pre-wrap break-words">{c.input_data}</pre><p className="mt-2 text-label text-muted">Expected output</p><pre className="whitespace-pre-wrap break-words">{c.expected_output}</pre></div>)}</div>
      {draft&&<form className="mt-5 space-y-3" onSubmit={e=>submit(e,prefix+"/"+esc(current.id)+"/cases",f=>({input_data:String(f.get("input")),expected_output:String(f.get("output")),hidden:f.get("hidden")==="on"}),current.id)}>
        <label className={label}>Input (stdin)<textarea name="input" maxLength={4000} className={input}/></label><label className={label}>Expected output (stdout)<textarea name="output" maxLength={4000} className={input}/></label><label className="flex gap-2 text-body"><input name="hidden" type="checkbox"/> Hidden test case (not visible to students)</label><button className={alt}>Add test case</button></form>}
      {draft&&<div className="mt-5"><p className="mb-2 text-body text-muted">Add at least one public and one hidden case. Published problems and test cases are locked in this preview.</p><button className={btn} disabled={!current.cases?.some(c=>c.is_hidden)||!current.cases?.some(c=>!c.is_hidden)} onClick={()=>{if(window.confirm("Publish this problem and lock its test cases?"))void perform(async()=>{await request(token,prefix+"/"+esc(current.id)+"/publish",{});await refresh(current.id);setNotice("Problem published.");});}}>Publish problem</button></div>}
    </Card>{!trainer&&<Card title="Solution editor"><form className="space-y-3" onSubmit={e=>{e.preventDefault();void perform(async()=>{const r=await request<{status:string;passed:number|null;total:number|null}>(token,prefix+"/"+esc(current.id)+"/submit",{language,source});setNotice("Submission: "+r.status+(r.total===null?"":" · "+r.passed+"/"+r.total+" passed"));await refresh(current.id);});}}><label className={label}>Language<select className={input} value={language} onChange={e=>setLanguage(e.target.value)}>{["python","cpp","java","javascript"].map(l=><option key={l}>{l}</option>)}</select></label><label className={label}>Source code (read stdin, write stdout)<textarea required maxLength={30000} rows={12} spellCheck={false} className={input+" font-mono v2-editor"} value={source} onChange={e=>setSource(e.target.value)}/></label><button className={btn}>Submit solution</button></form></Card>}
    <Card title={trainer?"Batch submission history":"My submissions"}>{history.length===0?<p className="text-body text-muted">No submissions yet.</p>:<div className="overflow-x-auto"><table className="w-full text-left text-body"><thead><tr>{(trainer?["Student","Language","Verdict","Tests"]:["Language","Verdict","Tests"]).map(h=><th key={h} className="p-2 text-muted">{h}</th>)}</tr></thead><tbody>{history.map(s=><tr key={s.id} className="border-t border-line">{trainer&&<td className="p-2">{s.student_id}</td>}<td className="p-2">{s.language}</td><td className="p-2">{s.status}</td><td className="p-2">{s.total===null?"Not graded":s.passed+" / "+s.total}</td></tr>)}</tbody></table></div>}</Card></>}{!current&&!trainer&&<Card title="Select a problem"><p className="text-body text-muted">Choose a published problem to view its statement and write your solution.</p></Card>}</div></div>
    </fieldset></div>;
}
