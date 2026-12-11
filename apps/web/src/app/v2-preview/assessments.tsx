"use client";
import {useEffect,useState,type FormEvent,type ReactNode} from "react";
type Batch={id:string;program:string;active:boolean};
type Question={id:string;prompt:string;options:string[];marks:number;correct?:number};
type Test={id:string;batch_id:string;title:string;description:string;duration_minutes:number;status:string;question_count:number;max_score:number;questions?:Question[]};
type Attempt={id:string;status:string;deadline:string;remaining_seconds:number;score:number|null;max_score:number;answers:Record<string,number>;questions:Question[]};
type Result={student_id:string;status:string;score:number|null;max_score:number};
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
  const d=await r.json();if(!r.ok)throw new Error(typeof d.detail==="string"?d.detail:"Request failed ("+r.status+")");return d as T;
}
function Card({title,children}:{title:string;children:ReactNode}){
  return <section className="rounded-card border border-line bg-white p-5 shadow-card"><h2 className="mb-4 text-heading font-semibold">{title}</h2>{children}</section>;
}
export default function AssessmentWorkspace({token,trainer,batches}:{token:string;trainer:boolean;batches:Batch[]}){
  const [items,setItems]=useState<Test[]>([]),[current,setCurrent]=useState<Test|null>(null),[attempt,setAttempt]=useState<Attempt|null>(null),[results,setResults]=useState<Result[]>([]);
  const [busy,setBusy]=useState(true),[error,setError]=useState(""),[notice,setNotice]=useState(""),[left,setLeft]=useState(0);
  const [question,setQuestion]=useState(0);
  const prefix=trainer?"/trainer/assessments":"/student/assessments";
  useEffect(()=>{let live=true;request<{items:Test[]}>(token,prefix).then(d=>{if(live){setItems(d.items);setBusy(false);}}).catch(e=>{if(live){setError(e.message);setBusy(false);}});return()=>{live=false;};},[token,prefix]);
  useEffect(()=>{
    if(!attempt||attempt.status!=="active")return;
    const end=performance.now()+attempt.remaining_seconds*1000;
    const tick=()=>setLeft(Math.max(0,Math.ceil((end-performance.now())/1000)));
    tick();const timer=window.setInterval(tick,250);return()=>window.clearInterval(timer);
  },[attempt]);
  async function perform(work:()=>Promise<void>){
    if(busy)return;setBusy(true);setError("");setNotice("");
    try{await work();}catch(e){setError(e instanceof Error?e.message:"Request failed");}finally{setBusy(false);}
  }
  async function refresh(id?:string){
    const d=await request<{items:Test[]}>(token,prefix);setItems(d.items);
    if(id&&d.items.some(x=>x.id===id)&&trainer){
      const [t,r]=await Promise.all([request<Test>(token,prefix+"/"+esc(id)),request<{items:Result[]}>(token,prefix+"/"+esc(id)+"/results")]);
      setCurrent(t);setResults(r.items);
    }else if(!id){setCurrent(null);setAttempt(null);setResults([]);}
  }
  function submit(e:FormEvent<HTMLFormElement>,path:string,body:(f:FormData)=>object,id?:string){
    e.preventDefault();const form=e.currentTarget,f=new FormData(form);
    void perform(async()=>{const r=await request<{id:string;status:string}>(token,path,body(f));form.reset();await refresh(id||r.id);setNotice("Saved successfully.");});
  }
  function apply(a:Attempt){setAttempt(a);setLeft(a.remaining_seconds);}
  function start(t:Test){void perform(async()=>{const a=await request<Attempt>(token,prefix+"/"+esc(t.id)+"/start",{});setCurrent(t);setQuestion(0);apply(a);});}
  function answer(qid:string,choice:number){if(!current)return;void perform(async()=>apply(await request<Attempt>(token,prefix+"/"+esc(current.id)+"/answer",{question_id:qid,choice})));}
  function finish(){if(!current)return;void perform(async()=>apply(await request<Attempt>(token,prefix+"/"+esc(current.id)+"/submit",{})));}
  const draft=trainer&&current?.status==="draft";
  return <div className="space-y-5">
    {error&&<p role="alert" className="rounded-tile bg-danger-soft p-3 text-body text-danger">{error}</p>}
    {notice&&<p role="status" className="rounded-tile bg-success-soft p-3 text-body text-success">{notice}</p>}
    <button disabled={busy} className={alt} onClick={()=>void perform(()=>refresh(current?.id))}>{busy?"Working…":"Refresh assessments"}</button>
    <fieldset disabled={busy} className="min-w-0 space-y-5">
    {trainer&&<Card title="Create timed assessment"><form className="space-y-3" onSubmit={e=>submit(e,prefix,f=>({batch_id:String(f.get("batch")),title:String(f.get("title")),description:String(f.get("description")),duration_minutes:Number(f.get("duration"))}))}>
    <label className={label}>Assigned batch<select name="batch" required className={input}><option value="">Select batch</option>{batches.filter(b=>b.active).map(b=><option key={b.id} value={b.id}>{b.program} · {b.id.slice(-8)}</option>)}</select></label>
    <label className={label}>Title<input name="title" required maxLength={160} className={input}/></label><label className={label}>Instructions<textarea name="description" required maxLength={2000} className={input}/></label><label className={label}>Duration (minutes)<input name="duration" type="number" min={1} max={180} required defaultValue={15} className={input}/></label><button className={btn}>Create draft</button></form></Card>}
    <Card title={trainer?"Your assessments":"Practice assessments"}>{items.length===0?<p className="text-body text-muted">No assessments available.</p>:<div className="grid gap-3 sm:grid-cols-2">{items.map(t=><div key={t.id} className="rounded-card border border-line bg-surface-2 p-4"><h3 className="font-semibold">{t.title}</h3><p className="mt-1 text-body text-muted">{t.description}</p><p className="my-2 text-caption">{t.duration_minutes} min · {t.question_count} questions · {t.max_score} marks · {t.status}</p><button className={alt} onClick={()=>trainer?void perform(()=>refresh(t.id)):start(t)}>{trainer?"Manage":current?.id===t.id&&attempt?.status==="active"?"Resume":"Start / view result"}</button></div>)}</div>}</Card>
    {trainer&&current&&<><Card title={current.title}>{current.questions?.map((q,i)=><div key={q.id} className="mb-3 rounded-tile border border-line p-4"><h3 className="font-semibold">{i+1}. {q.prompt} ({q.marks} marks)</h3>{q.options.map((o,j)=><p key={j} className={"mt-1 text-body "+(j===q.correct?"font-semibold text-success":"")}>{String.fromCharCode(65+j)}. {o}{j===q.correct?" · Correct":""}</p>)}</div>)}
    {draft&&<form className="space-y-3" onSubmit={e=>submit(e,prefix+"/"+esc(current.id)+"/questions",f=>({prompt:String(f.get("prompt")),options:[0,1,2,3].map(i=>String(f.get("opt"+i))),correct:Number(f.get("correct")),marks:Number(f.get("marks"))}),current.id)}><label className={label}>Question<textarea name="prompt" required maxLength={2000} className={input}/></label>{[0,1,2,3].map(i=><label key={i} className={label}>Option {String.fromCharCode(65+i)}<input name={"opt"+i} required maxLength={500} className={input}/></label>)}<label className={label}>Correct option<select name="correct" className={input}>{[0,1,2,3].map(i=><option key={i} value={i}>{String.fromCharCode(65+i)}</option>)}</select></label><label className={label}>Marks<input name="marks" type="number" min={1} max={10} required defaultValue={1} className={input}/></label><button className={alt}>Add question</button></form>}
    {draft&&<button disabled={!current.questions?.length} className={btn+" mt-4"} onClick={()=>{if(window.confirm("Publish and lock questions?"))void perform(async()=>{await request(token,prefix+"/"+esc(current.id)+"/publish",{});await refresh(current.id);setNotice("Published.");});}}>Publish assessment</button>}</Card><Card title="Batch results">{results.length===0?<p className="text-body text-muted">No attempts yet.</p>:<div className="overflow-x-auto"><table className="w-full text-left text-body"><thead><tr><th className="p-2">Student</th><th className="p-2">Status</th><th className="p-2">Score</th></tr></thead><tbody>{results.map(r=><tr key={r.student_id} className="border-t border-line"><td className="p-2">{r.student_id}</td><td className="p-2">{r.status}</td><td className="p-2">{r.score===null?"In progress":r.score+" / "+r.max_score}</td></tr>)}</tbody></table></div>}</Card></>}
    {!trainer&&current&&attempt&&<>{attempt.status==="active"?<div className="space-y-4"><div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-heading font-bold">{current.title}</h2><p className="text-caption text-muted">{attempt.questions.length} questions · {current.duration_minutes} minutes</p></div><div className="flex items-center gap-2"><span className="rounded-tile bg-warning-soft px-3 py-2 text-body text-warning">Time remaining {Math.floor(left/60)}:{String(left%60).padStart(2,"0")}</span><button className={btn} onClick={()=>{if(left===0||window.confirm("Submit saved answers? You cannot retake this test."))finish();}}>{left===0?"Finalize expired test":"Submit test"}</button></div></div>
    {left===0&&<p className="text-body text-danger">Time ended. Finalize saved answers to see your result.</p>}
    <div className="v2-question-grid"><Card title={"Question "+(question+1)+" of "+attempt.questions.length}>{attempt.questions[question]&&<><p className="mb-5 font-medium">{attempt.questions[question].prompt} ({attempt.questions[question].marks} marks)</p><fieldset disabled={left===0||busy} className="space-y-3">{attempt.questions[question].options.map((o,j)=><label key={j} className={"flex cursor-pointer items-center gap-3 rounded-tile border p-3 text-body "+(attempt.answers[attempt.questions[question].id]===j?"border-brand bg-brand-soft":"border-line")}><input type="radio" name={"q"+attempt.questions[question].id} checked={attempt.answers[attempt.questions[question].id]===j} onChange={()=>answer(attempt.questions[question].id,j)}/>{o}</label>)}</fieldset></>}<div className="mt-6 flex justify-between"><button disabled={question===0} className={alt} onClick={()=>setQuestion(q=>q-1)}>Previous</button><button disabled={question>=attempt.questions.length-1} className={btn} onClick={()=>setQuestion(q=>q+1)}>Next question</button></div><p className="mt-4 text-caption text-muted">Answers save immediately. The server enforces the original deadline.</p></Card><div className="space-y-4"><Card title="Question palette"><div className="v2-palette">{attempt.questions.map((q,i)=><button key={q.id} className={(attempt.answers[q.id]!==undefined?"answered ":"")+(question===i?"current":"")} onClick={()=>setQuestion(i)} aria-label={"Question "+(i+1)}>{i+1}</button>)}</div><p className="mt-3 text-caption text-muted">{Object.keys(attempt.answers).length} answered · {attempt.questions.length-Object.keys(attempt.answers).length} unanswered</p></Card><Card title="Progress"><progress max={attempt.questions.length||1} value={Object.keys(attempt.answers).length} className="w-full"/><p className="mt-2 text-caption text-muted">Saved answers</p></Card></div></div></div>:<Card title="Final result"><div className="rounded-tile bg-success-soft p-5"><p className="text-label">{attempt.status}</p><p className="mt-2 text-kpi font-bold">{attempt.score} / {attempt.max_score}</p><p className="mt-2 text-body">One attempt per assessment. Answers cannot be changed.</p></div></Card>}</>}

    </fieldset></div>;
}
