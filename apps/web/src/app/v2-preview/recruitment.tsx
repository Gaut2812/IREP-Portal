"use client";
import {useEffect,useState,type FormEvent,type ReactNode} from "react";
const base="http://127.0.0.1:8001/api/v1/v2";
const input="w-full rounded-tile border border-line-strong bg-white px-3 py-2 text-body";
const label="block space-y-1 text-label font-medium";
const btn="rounded-tile bg-brand px-4 py-2 text-body font-semibold text-white disabled:opacity-50";
const alt="rounded-tile border border-line-strong bg-white px-3 py-2 text-body font-medium disabled:opacity-50";
type Employer={user_id:string;company:string;status:string;evidence_ref:string;review_reason:string|null};
type Candidate={candidate_id:string;skills:string;program:string;college_name:string};
type Req={id:string;candidate_id?:string;student_id?:string;company?:string;job_title:string;message?:string;status:string};
type Profile={shared:boolean;skills:string};
type Data={employers:Employer[];employer:Employer|null;candidates:Candidate[];requests:Req[];profile:Profile|null};
const empty=():Data=>({employers:[],employer:null,candidates:[],requests:[],profile:null});
async function api<T>(path:string,token?:string,body?:object):Promise<T>{
  const headers:Record<string,string>={};if(token)headers.Authorization="Bearer "+token;if(body)headers["Content-Type"]="application/json";
  const r=await fetch(base+path,{method:body?"POST":"GET",headers,body:body?JSON.stringify(body):undefined,cache:"no-store"});
  const d=await r.json();if(!r.ok)throw new Error(typeof d.detail==="string"?d.detail:"Check the fields or request permissions.");return d as T;
}
function Card({title,children}:{title:string;children:ReactNode}){return <section className="rounded-card border border-line bg-white p-5 shadow-card"><h2 className="mb-4 text-heading font-semibold">{title}</h2>{children}</section>;}
export function EmployerRegistration({onBack,onDone}:{onBack:()=>void;onDone:(email:string)=>void}){
  const [busy,setBusy]=useState(false),[error,setError]=useState("");
  async function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();setBusy(true);setError("");const f=new FormData(e.currentTarget);
    try{await api("/employer-registration",undefined,{name:String(f.get("name")),email:String(f.get("email")),password:String(f.get("password")),company:String(f.get("company")),evidence_ref:String(f.get("evidence"))});onDone(String(f.get("email")).trim().toLowerCase());}
    catch(e){setError(e instanceof Error?e.message:"Registration failed");}finally{setBusy(false);}
  }
  return <Card title="Register demo employer"><p className="mb-4 text-body text-muted">Fictional accounts only. This does not verify a real email or company.</p><form className="space-y-3" onSubmit={submit}><fieldset disabled={busy} className="space-y-3">{[["name","Representative name"],["company","Demo company name"],["evidence","Demo company evidence reference"]].map(([n,l])=><label key={n} className={label}>{l}<input name={n} required maxLength={100} className={input}/></label>)}<label className={label}>Fictional email<input type="email" name="email" placeholder="demo_employer@example.invalid" required className={input}/></label><label className={label}>Password<input type="password" name="password" minLength={12} maxLength={72} required className={input} autoComplete="new-password"/></label><button className={btn}>Submit registration</button></fieldset></form>{error&&<p role="alert" className="mt-3 text-danger">{error}</p>}<button className={alt+" mt-4"} disabled={busy} onClick={onBack}>Back to sign in</button></Card>;
}
export default function RecruitmentWorkspace({token,role}:{token:string;role:string}){
  const [data,setData]=useState<Data>(empty),[busy,setBusy]=useState(true),[error,setError]=useState(""),[notice,setNotice]=useState(""),[offset,setOffset]=useState(0),[skills,setSkills]=useState(""),[consent,setConsent]=useState(false),[revision,setRevision]=useState(0);
  const admin=role==="irep_admin",student=role==="student",employer=role==="v2_employer";
  useEffect(()=>{
    let active=true;setBusy(true);setError("");setData(empty());
    async function load(){
      const d=empty();
      if(admin)d.employers=(await api<{items:Employer[]}>("/admin/employers",token)).items;
      else if(student)d.profile=await api<Profile>("/student/recruitment-profile",token);
      else if(employer){d.employer=await api<Employer>("/employer/status",token);if(d.employer.status==="verified"){const [c,r]=await Promise.all([api<{items:Candidate[]}>("/employer/candidates?offset="+offset,token),api<{items:Req[]}>("/employer/requests",token)]);d.candidates=c.items;d.requests=r.items;}}
      else if(role==="v2_college_viewer")d.requests=(await api<{items:Req[]}>("/college/recruitment-requests",token)).items;
      if(active){setData(d);setSkills(d.profile?.skills||"");setConsent(false);setBusy(false);}
    }
    load().catch(e=>{if(active){setError(e.message);setBusy(false);}});return()=>{active=false;};
  },[token,role,admin,student,employer,offset,revision]);
  async function mutate(path:string,body:object,message:string){
    if(busy)return;setBusy(true);setError("");setNotice("");
    try{await api(path,token,body);setNotice(message);setRevision(x=>x+1);}catch(e){setError(e instanceof Error?e.message:"Request failed");setBusy(false);}
  }
  return <div className="space-y-5">
    <p className="rounded-tile border border-line bg-white p-3 text-body">Synthetic recruitment preview. No real recruiting, identity verification, private contact sharing or automated candidate ranking.</p>
    {error&&<p role="alert" className="text-danger">{error}</p>}{notice&&<p role="status" className="text-success">{notice}</p>}
    <button className={alt} disabled={busy} onClick={()=>setRevision(x=>x+1)}>{busy?"Loading…":"Refresh"}</button>
    <fieldset disabled={busy} className="min-w-0 space-y-5">
    {admin&&<Card title="Employer verification">{!data.employers.length?<p>No applications.</p>:data.employers.map(e=><article key={e.user_id} className="mb-3 rounded-tile border border-line p-4"><h3 className="font-semibold">{e.company}</h3><p className="text-body">{e.status} · {e.evidence_ref}</p>{["pending","verified","suspended"].includes(e.status)&&<form className="mt-3 space-y-2" onSubmit={ev=>{ev.preventDefault();const f=new FormData(ev.currentTarget);void mutate("/admin/employers/"+encodeURIComponent(e.user_id)+"/review",{decision:String(f.get("decision")),reason:String(f.get("reason"))},"Review saved.");}}><label className={label}>Decision<select name="decision" className={input}>{(e.status==="pending"?["verified","rejected"]:e.status==="verified"?["suspended"]:["verified"]).map(v=><option key={v}>{v}</option>)}</select></label><label className={label}>Reason<input name="reason" required minLength={3} maxLength={500} className={input}/></label><button className={btn}>Save review</button></form>}</article>)}</Card>}
    {student&&<Card title="Recruitment sharing preferences"><p className="mb-3 text-body">Current sharing: {data.profile?.shared?"Enabled":"Disabled"}. Sharing is optional. Verified demo employers can see a random candidate ID, college, program and the skills you enter. They do not receive your name, contact details or readiness score.</p><form className="space-y-3" onSubmit={e=>{e.preventDefault();void mutate("/student/recruitment-profile/share",{skills,consent},"Sharing enabled.");}}><label className={label}>Self-described skills (no personal contact details)<textarea required maxLength={1000} value={skills} onChange={e=>setSkills(e.target.value)} className={input}/></label><label className="flex gap-2 text-body"><input type="checkbox" required checked={consent} onChange={e=>setConsent(e.target.checked)}/>I choose to share these fields with verified demo employers for college-mediated recruitment.</label><button className={btn} disabled={!consent}>Enable / update sharing</button></form>{data.profile?.shared&&<button className={alt+" mt-4"} onClick={()=>void mutate("/student/recruitment-profile/revoke",{},"Sharing withdrawn; pending requests withdrawn.")}>Withdraw sharing</button>}</Card>}
    {employer&&data.employer&&<Card title={data.employer.company}><p>Status: {data.employer.status}</p><p className="text-body text-muted">{data.employer.review_reason||"Awaiting IREP review."}</p></Card>}
    {employer&&data.employer?.status==="verified"&&<><Card title="Opted-in candidate directory">{data.candidates.length===0?<p>No shared candidates on this page.</p>:data.candidates.map(c=><article key={c.candidate_id} className="mb-4 rounded-tile border border-line p-4"><h3 className="font-semibold">Candidate {c.candidate_id.slice(-8)}</h3><p className="text-body">{c.college_name||"Demo college"} · {c.program}</p><p className="my-2 whitespace-pre-wrap text-body">{c.skills}</p>{data.requests.some(r=>r.candidate_id===c.candidate_id)?<p className="text-body text-muted">Request already submitted.</p>:<form className="space-y-2" onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);void mutate("/employer/requests",{candidate_id:c.candidate_id,job_title:String(f.get("title")),message:String(f.get("message"))},"Request routed to college.");}}><label className={label}>Demo job title<input name="title" required maxLength={160} className={input}/></label><label className={label}>Opportunity details<textarea name="message" required maxLength={1000} className={input}/></label><button className={btn}>Request through college</button></form>}</article>)}<div className="flex gap-2"><button className={alt} disabled={!offset} onClick={()=>setOffset(x=>Math.max(0,x-50))}>Previous</button><button className={alt} disabled={data.candidates.length<50} onClick={()=>setOffset(x=>x+50)}>Next</button></div></Card></>}
    {(employer&&data.employer?.status==="verified"||role==="v2_college_viewer")&&<Card title={employer?"My requests":"Incoming recruitment requests"}>{!data.requests.length?<p>No requests.</p>:data.requests.map(r=><article key={r.id} className="mb-3 rounded-tile border border-line p-4"><h3 className="font-semibold">{r.job_title}</h3><p className="text-body">{r.status}{r.company?" · "+r.company:""}</p>{r.student_id&&<p className="text-body">Student: {r.student_id}</p>}{r.message&&<p className="mt-2 whitespace-pre-wrap text-body">{r.message}</p>}</article>)}{!employer&&<p className="text-caption text-muted">Forwarding and student acceptance will be added in the next phase.</p>}</Card>}
    </fieldset>
  </div>;
}
