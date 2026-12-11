"use client";
import { useState, type FormEvent, type ReactNode } from "react";
import Registration from "./registration";
import CourseWorkspace from "./courses";
import CodingWorkspace from "./coding";
import AssessmentWorkspace from "./assessments";
import LiveWorkspace from "./live";
import LabWorkspace from "./labs";
import ReadinessWorkspace from "./readiness";
import CollegeWorkspace from "./college";
import RecruitmentWorkspace, {EmployerRegistration} from "./recruitment";
import ParentWorkspace, {StudentParentLinks} from "./parents";
import AdminWorkspace from "./admin";
import StudentDashboard from "./dashboard";
import {screens,roleCode,home,findScreen} from "./screen-catalog";
import {ScreenDesign} from "./screen-design";
import { LayoutDashboard, BookOpen, Code2, FileCheck2, Cpu, Radio, Users, ShieldCheck, Briefcase, Building2, Layers, Network, UserCog, GraduationCap, ChartNoAxesColumnIncreasing, LogOut, RefreshCw, KanbanSquare, Video, Bot, Award, MessageSquare, KeyRound } from "lucide-react";

const BASE = "http://127.0.0.1:8001/api/v1";
type Role = "irep_admin" | "trainer" | "student" | "v2_college_viewer" | "v2_employer" | "v2_parent_viewer";
type User = { id: string; name: string; role: Role };
type Aff = {user_id:string; name:string; college_id:string; branch_id:string; register_no:string; program:string; status:string};
type Batch = {id:string; program:string; capacity:number; active:boolean};
type Person = {id:string; name:string; program?:string; college_id?:string; status?:string; is_active?:boolean};
type Detail = {batch:Batch; trainers:Person[]; students:Person[]; available_seats:number};
type Onboarding = {affiliation:{status:string; program:string; college_id:string}|null; batch_id:string|null; allocation_eligible:boolean; learning_enabled:boolean};
type Data = {affiliations:Aff[]; batches:Batch[]; trainers:Person[]; detail:Detail|null; roster:Person[]; onboarding:Onboarding|null};
const empty = ():Data => ({affiliations:[],batches:[],trainers:[],detail:null,roster:[],onboarding:null});
const control = "w-full rounded-tile border border-line-strong bg-white px-3 py-2 text-body";
const primary = "rounded-tile bg-brand px-4 py-2 text-body font-semibold text-white disabled:opacity-50";
const secondary = "rounded-tile border border-line-strong bg-white px-3 py-2 text-body font-medium disabled:opacity-50";
const label = "block space-y-1 text-label font-medium text-ink-soft";
const roleNames:Record<Role,string> = {irep_admin:"IREP Admin",trainer:"Trainer",student:"Student",v2_college_viewer:"College",v2_employer:"Employer",v2_parent_viewer:"Parent"};
const sample:Record<Role,string> = {irep_admin:"v2_admin@example.invalid",trainer:"v2_trainer@example.invalid",student:"v2_student_a@example.invalid",v2_college_viewer:"v2_college_a@example.invalid",v2_employer:"demo_employer@example.invalid",v2_parent_viewer:"v2_parent_a@example.invalid"};
const code = encodeURIComponent;

async function api<T>(path:string, token?:string, body?:object):Promise<T> {
  const headers:Record<string,string> = {};
  if (token) headers.Authorization = "Bearer " + token;
  if (body) headers["Content-Type"] = "application/json";
  const res = await fetch(BASE+path,{method:body?"POST":"GET",headers,body:body?JSON.stringify(body):undefined,cache:"no-store"});
  if (!res.ok) {
    const payload = await res.json().catch(()=>null);
    throw new Error(typeof payload?.detail==="string"?payload.detail:"Request failed ("+res.status+")");
  }
  return res.json() as Promise<T>;
}
function Panel({title,children}:{title:string;children:ReactNode}) {
  return <section className="rounded-card border border-line bg-white p-5 shadow-card"><h2 className="mb-4 text-heading font-semibold">{title}</h2>{children}</section>;
}
function Table({heads,rows}:{heads:string[];rows:ReactNode[][]}) {
  return <div className="overflow-x-auto"><table className="w-full text-left text-body"><thead className="bg-surface-2 text-muted"><tr>{heads.map(h=><th key={h} className="px-3 py-3 font-medium">{h}</th>)}</tr></thead><tbody>{rows.map((r,i)=><tr key={i} className="border-b border-line-soft">{r.map((v,j)=><td key={j} className="px-3 py-3">{v}</td>)}</tr>)}</tbody></table>{rows.length===0&&<p className="p-4 text-muted">No records.</p>}</div>;
}
function Status({value}:{value:string}) {
  return <span className={"rounded-full px-2 py-1 text-caption font-semibold "+(value==="verified"||value==="allocated"?"bg-success-soft text-success":value==="rejected"?"bg-danger-soft text-danger":"bg-warning-soft text-warning")}>{value}</span>;
}

export default function V2Preview() {
  const [role,setRole]=useState<Role>("irep_admin"),[email,setEmail]=useState(sample.irep_admin),[password,setPassword]=useState("");
  const [session,setSession]=useState<{token:string;user:User}|null>(null),[data,setData]=useState<Data>(empty);
  const [busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
  const [screenId,setScreenId]=useState("72"),[authorTab,setAuthorTab]=useState("coding");
  const [view,setView]=useState("verification"),[selected,setSelected]=useState(""),[reviewId,setReviewId]=useState("");
  const [reason,setReason]=useState(""),[decision,setDecision]=useState("verified");
  const [registering,setRegistering]=useState(false),[correcting,setCorrecting]=useState(false),[employerRegistering,setEmployerRegistering]=useState(false);

  async function load(token:string,user:User,batchId="") {
    const d=empty();
    let id="";
    if(user.role==="irep_admin"){
      const [a,b,t]=await Promise.all([api<{items:Aff[]}>("/v2/admin/affiliations",token),api<{items:Batch[]}>("/v2/admin/batches",token),api<{items:Person[]}>("/v2/admin/trainers",token)]);
      d.affiliations=a.items;d.batches=b.items;d.trainers=t.items;
      id=b.items.some(x=>x.id===batchId)?batchId:b.items[0]?.id||"";
      if(id)d.detail=await api<Detail>("/v2/admin/batches/"+code(id),token);
    } else if(user.role==="trainer"){
      d.batches=(await api<{items:Batch[]}>("/v2/trainer/batches",token)).items;
      id=d.batches.some(x=>x.id===batchId)?batchId:d.batches[0]?.id||"";
      if(id)d.roster=(await api<{items:Person[]}>("/v2/trainer/batches/"+code(id)+"/roster",token)).items;
    } else if(user.role==="student") d.onboarding=await api<Onboarding>("/v2/student/onboarding",token);
    setData(d);setSelected(id);
  }
  async function login(e:FormEvent<HTMLFormElement>){
    e.preventDefault();setBusy(true);setError("");setNotice("");
    try{
      const out=await api<{access_token:string;user:User}>("/auth/login",undefined,{role,identifier:email.trim(),password});
      if(out.user.role!==role)throw new Error("Unexpected role");
      await load(out.access_token,out.user);
      setSession({token:out.access_token,user:out.user});
      const first=home[roleCode[role]];setScreenId(first);setView(findScreen(first)?.view||"dashboard");
    }catch(e){setError(e instanceof Error?e.message:"Sign-in failed");setData(empty());}
    finally{setPassword("");setBusy(false);}
  }
  async function perform(work:()=>Promise<void>){
    if(busy)return;
    setBusy(true);setError("");setNotice("");
    try{await work();}catch(e){setError(e instanceof Error?e.message:"Request failed");}
    finally{setBusy(false);}
  }
  async function mutate(path:string,body:object,done:string){
    if(!session)return;
    await perform(async()=>{
      const result=await api<{id:string;status:string}>(path,session.token,body);
      setNotice(done+" ("+result.status+").");
      await load(session.token,session.user,path==="/v2/admin/batches"?result.id:selected);
    });
  }
  function logout(){setCorrecting(false);setSession(null);setData(empty());setSelected("");setReviewId("");setReason("");setError("");setNotice("");setPassword("");}
  const currentRole=roleCode[session?.user.role||role];
  const roleScreens=screens.filter(s=>s.role===currentRole||s.id==="44");
  const currentScreen=findScreen(screenId);
  const extras=currentRole==="A"?[["admin-accounts","User administration"]]:currentRole==="S"?[["parent-links","Parent access"]]:[];
  const nav=roleScreens.map(s=>[s.id,s.short]);

  const activeBatch=data.batches.find(b=>b.id===selected);
  function chooseBatch(id:string){if(session)void perform(()=>load(session.token,session.user,id));}
  const batchSelect=<label className={label}>Training batch<select className={control} value={selected} onChange={e=>chooseBatch(e.target.value)}>{data.batches.length===0&&<option value="">No batches</option>}{data.batches.map(b=><option key={b.id} value={b.id}>{b.program} · {b.id.slice(-8)}</option>)}</select></label>;
  const rosterTable=(rows:Person[])=><Table heads={["Student","Program / college","ID"]} rows={rows.map(s=>[s.name,s.program||s.college_id||"—",s.id])}/>;

  if(!session&&employerRegistering)return <main className="min-h-screen bg-canvas px-4 py-12"><div className="mx-auto max-w-lg"><EmployerRegistration onBack={()=>setEmployerRegistering(false)} onDone={address=>{setRole("v2_employer");setEmail(address);setPassword("");setEmployerRegistering(false);setNotice("Employer registered. Sign in to track verification.");}}/></div></main>;
  if(!session&&registering)return <main className="min-h-screen bg-canvas px-4 py-12"><div className="mx-auto max-w-lg"><Registration onBack={()=>setRegistering(false)} onDone={address=>{setRole("student");setEmail(address);setPassword("");setRegistering(false);setNotice("Account created. Sign in to track affiliation verification.");}}/></div></main>;
  if(!session)return <main className="min-h-screen bg-canvas px-4 py-16"><div className="mx-auto max-w-md"><div className="mb-6"><p className="font-semibold text-brand">IREP Portal · V2</p><h1 className="mt-2 text-title font-bold">Welcome back</h1><p className="mt-2 text-body text-muted">Local V2 preview · Sign in with your fictional test account.</p></div><Panel title="Sign in"><form onSubmit={login}><fieldset disabled={busy} className="space-y-4"><label className={label}>Role<select className={control} value={role} onChange={e=>{const v=e.target.value as Role;setRole(v);setEmail(sample[v]);}}>{Object.entries(roleNames).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label><label className={label}>Email<input type="email" required className={control} value={email} onChange={e=>setEmail(e.target.value)}/></label><label className={label}>Password<input type="password" required className={control} value={password} onChange={e=>setPassword(e.target.value)} autoComplete="current-password"/></label><button className={primary+" w-full"}>{busy?"Signing in…":"Sign in"}</button></fieldset></form>{error&&<p role="alert" className="mt-4 text-body text-danger">{error}</p>}{notice&&<p role="status" className="mt-3 text-body text-success">{notice}</p>}<button disabled={busy} onClick={()=>{setRegistering(true);setError("");setNotice("");}} className="mt-4 text-body font-semibold text-brand">New student? Create account</button><button disabled={busy} onClick={()=>{setEmployerRegistering(true);setError("");setNotice("");}} className="mt-4 block text-body font-semibold text-brand">New employer? Register company</button><p className="mt-4 text-caption text-muted">This preview is separate from the production login.</p><a href="/v2-preview/screens" className="mt-3 block text-body font-semibold text-brand">Browse all 63 screen designs</a></Panel></div></main>;

  if(session.user.role==="v2_parent_viewer")return <ParentWorkspace key={session.user.id} token={session.token} name={session.user.name} onLogout={logout}/>;
  const student=session.user.role==="student";
  const icons:Record<string,typeof LayoutDashboard>={"dashboard":LayoutDashboard,"admin-overview":LayoutDashboard,"courses":BookOpen,"coding":Code2,"assessments":FileCheck2,"labs":Cpu,"live":Radio,"roster":Users,"verification":ShieldCheck,"recruitment":Briefcase,"college":GraduationCap,"admin-directory":Building2,"admin-accounts":UserCog,"batches":Layers,"allocation":Network,"readiness":ChartNoAxesColumnIncreasing,"parent-links":KeyRound,"onboarding":ShieldCheck,"projects":KanbanSquare,"interviews":Video,"buddy":Bot,"certificates":Award,"portfolio":Briefcase,"discussions":MessageSquare};
  const pending=currentScreen?.status==="design"&&view===currentScreen.view;
  const groups=student?[["Learn",nav.filter(([id])=>["12","11","24","23","29"].includes(id))],["Grow",nav.filter(([id])=>["30","36","25"].includes(id))],["Me",nav.filter(([id])=>!["12","11","24","23","29","30","36","25","44"].includes(id))],["Shared",[["44","Notifications"],...extras]]] as const:[["Workspace",nav],["Account",extras]] as const;
  const navigate=(id:string)=>{const s=roleScreens.find(x=>x.id===id)||roleScreens.find(x=>x.view===id);if(s){setScreenId(s.id);setView(s.view);}else if(extras.some(x=>x[0]===id)){setScreenId("");setView(id);}setError("");setNotice("");};
  const initials=session.user.name.split(/\s+/).slice(0,2).map(x=>x[0]).join("").toUpperCase();
  return <div className="v2-shell">
  <aside className="v2-sidebar"><div className="v2-brand"><span className="v2-brand-icon"><GraduationCap size={19}/></span><div><strong>IREP Portal</strong><small>Industry-ready Engineer</small></div></div><nav aria-label="Portal navigation" className="v2-nav">{groups.map(([group,links])=><div key={group}><p className="v2-nav-label">{group}</p>{links.map(([id,name])=>{const s=findScreen(id);const I=icons[s?.view||id]||LayoutDashboard;return <button disabled={busy} key={id} aria-current={(screenId===id||!screenId&&view===id)?"page":undefined} onClick={()=>navigate(id)} className={"v2-nav-link "+((screenId===id||!screenId&&view===id)?"is-active":"")}><I size={16}/><span>{name}</span>{s?.status==="design"&&<small title="UI only">UI</small>}</button>;})}</div>)}</nav><div className="v2-profile"><span className="v2-avatar">{initials}</span><div className="min-w-0"><strong className="block truncate">{session.user.name}</strong><small>{roleNames[session.user.role]}</small></div></div></aside>
  <main className="v2-main"><header className="v2-topbar"><span className="v2-role-pill">{roleNames[session.user.role]}{student&&data.onboarding?.affiliation?" · "+data.onboarding.affiliation.program:""}</span><div className="flex items-center gap-2"><button aria-label="Refresh portal" title="Refresh portal" disabled={busy} onClick={()=>void perform(()=>load(session.token,session.user,selected))} className="v2-icon-button"><RefreshCw size={16}/></button><span className="v2-avatar">{initials}</span><span className="hidden sm:inline text-body font-medium">{session.user.name}</span><button disabled={busy} onClick={logout} className="v2-icon-button" title="Sign out" aria-label="Sign out"><LogOut size={16}/></button></div></header>
  <div className="v2-content">
    {view!=="dashboard"&&<section className="v2-page-banner"><div><h1>{currentScreen?.title||extras.find(n=>n[0]===view)?.[1]}</h1><p>{student?"Your learning workspace":"Manage your authorized IREP workspace"} · V2 preview</p></div><div className="v2-banner-art" aria-hidden="true"><BookOpen/><Code2/><GraduationCap/><Award/></div></section>}
    {view==="dashboard"&&student&&<StudentDashboard token={session.token} name={session.user.name} navigate={navigate}/>}
    {pending&&currentScreen&&<ScreenDesign screen={currentScreen}/>}
    {view==="trainer-dashboard"&&<><div className="grid gap-4 sm:grid-cols-3">{[["Assigned batches",data.batches.length],["Selected batch capacity",activeBatch?.capacity||0],["Selected roster",data.roster.length]].map(([label,value])=><div key={label} className="rounded-card bg-white border border-line p-5"><p className="text-label text-muted">{label}</p><p className="text-kpi font-bold">{value}</p></div>)}</div><Panel title="Your assigned training batches">{batchSelect}{rosterTable(data.roster)}<button className={primary+" mt-4"} onClick={()=>navigate("21")}>View evaluation and reports</button></Panel></>}
    {view==="assessment-author"&&<><div className="flex gap-2"><button className={authorTab==="coding"?primary:secondary} onClick={()=>setAuthorTab("coding")}>Coding problems</button><button className={authorTab==="tests"?primary:secondary} onClick={()=>setAuthorTab("tests")}>Practice assessments</button></div>{authorTab==="coding"?<CodingWorkspace token={session.token} trainer batches={data.batches}/>:<AssessmentWorkspace token={session.token} trainer batches={data.batches}/>}</>}
    {currentScreen?.status==="partial"&&view!=="dashboard"&&<p className="text-caption text-muted">Connected preview · some capabilities in this screen's original specification remain pending.</p>}

    {error&&<p role="alert" className="rounded-tile border border-danger-line bg-danger-faint p-3 text-body text-danger">{error}</p>}
    {notice&&<p role="status" className="rounded-tile border border-success-line bg-success-faint p-3 text-body text-success">{notice}</p>}
    {busy&&<p role="status" className="text-body text-muted">Working…</p>}
    <fieldset disabled={busy} className="min-w-0 space-y-5">
    {view==="verification"&&<><div className="grid gap-3 sm:grid-cols-3">{[["Applications",data.affiliations.length],["Pending",data.affiliations.filter(a=>a.status==="pending").length],["Verified",data.affiliations.filter(a=>a.status==="verified").length]].map(([k,v])=><div key={k} className="rounded-card bg-white border border-line p-4"><p className="text-label text-muted">{k}</p><p className="text-kpi font-bold">{v}</p></div>)}</div><Panel title="Student affiliation review"><Table heads={["Student","College","Register no.","Program","Status","Action"]} rows={data.affiliations.map(a=>[a.name,a.college_id,a.register_no,a.program,<Status key={a.user_id} value={a.status}/>,a.status==="pending"?<button className={secondary} onClick={()=>{setReviewId(a.user_id);setReason("");setDecision("verified");}}>Review</button>:"Reviewed"])}/>{reviewId&&data.affiliations.some(a=>a.user_id===reviewId&&a.status==="pending")&&<form className="mt-5 space-y-3 border-t border-line pt-4" onSubmit={e=>{e.preventDefault();void mutate("/v2/admin/affiliations/"+code(reviewId)+"/review",{decision,reason:reason.trim()},"Review saved");}}><h3 className="font-semibold">Review {reviewId}</h3><p className="text-caption text-muted">Synthetic preview records only; real evidence upload and review are pending.</p><label className={label}>Decision<select className={control} value={decision} onChange={e=>setDecision(e.target.value)}><option value="verified">Verify</option><option value="correction">Request correction</option><option value="rejected">Reject</option></select></label><label className={label}>Reason<textarea className={control} minLength={3} maxLength={500} required value={reason} onChange={e=>setReason(e.target.value)}/></label><button className={primary}>Save decision</button></form>}</Panel></>}
    {view==="batches"&&<><Panel title="Create IREP-owned batch"><form className="grid items-end gap-3 sm:grid-cols-3" onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);void mutate("/v2/admin/batches",{program:String(f.get("program")).trim(),capacity:Number(f.get("capacity"))},"Batch created");}}><label className={label}>Program<input name="program" required maxLength={64} defaultValue="AI and Data Science" className={control}/></label><label className={label}>Capacity<input name="capacity" type="number" min={1} max={10000} step={1} required defaultValue={40} className={control}/></label><button className={primary}>Create batch</button></form></Panel><Panel title="Training batches"><Table heads={["Program","Batch ID","Capacity","Status"]} rows={data.batches.map(b=>[b.program,b.id,b.capacity,b.active?"Active":"Inactive"])}/></Panel></>}
    {view==="allocation"&&<><Panel title="Select batch">{batchSelect}{data.detail&&<div className="mt-4 grid gap-3 sm:grid-cols-3">{[["Capacity",data.detail.batch.capacity],["Enrolled",data.detail.students.length],["Available seats",data.detail.available_seats]].map(([k,v])=><div key={k} className="rounded-tile bg-surface-2 p-4"><p className="text-label text-muted">{k}</p><p className="text-kpi font-bold">{v}</p></div>)}</div>}</Panel>{activeBatch&&data.detail&&<><div className="grid gap-5 lg:grid-cols-2"><Panel title="Assign trainer"><form key={selected+"trainer"} className="space-y-3" onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);void mutate("/v2/admin/batches/"+code(selected)+"/trainers",{trainer_id:String(f.get("trainer"))},"Trainer assigned");}}><label className={label}>Trainer<select required name="trainer" className={control}><option value="">Select trainer</option>{data.trainers.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}</select></label><button className={primary}>Assign trainer</button></form><p className="mt-4 text-body text-muted">Assigned: {data.detail.trainers.map(t=>t.name+(t.is_active?"":" (inactive)")).join(", ")||"None"}</p></Panel><Panel title="Allocate student"><form key={selected+"student"} className="space-y-3" onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);void mutate("/v2/admin/batches/"+code(selected)+"/enrollments",{student_id:String(f.get("student")),transfer:f.get("transfer")==="on"},"Allocation saved");}}><label className={label}>Verified student<select required name="student" className={control}><option value="">Select student</option>{data.affiliations.filter(a=>a.status==="verified"&&a.program===activeBatch.program).map(a=><option key={a.user_id} value={a.user_id}>{a.name} · {a.college_id}</option>)}</select></label><label className="flex gap-2 text-body"><input type="checkbox" name="transfer"/> Explicitly transfer from an existing batch if needed</label><button className={primary}>Allocate student</button></form></Panel></div><Panel title="Enrolled students">{rosterTable(data.detail.students)}</Panel></>}</>}
    {view==="roster"&&<><Panel title="My assigned batches">{batchSelect}{activeBatch&&<p className="mt-4 text-body text-muted">Program: {activeBatch.program} · Capacity: {activeBatch.capacity}</p>}</Panel><Panel title="Assigned student roster">{rosterTable(data.roster)}</Panel></>}
    {view.startsWith("admin-")&&session.user.role==="irep_admin"&&<AdminWorkspace key={view} token={session.token} view={view}/>}
    {view==="parent-links"&&session.user.role==="student"&&<StudentParentLinks key={session.user.id} token={session.token}/>}
    {view==="recruitment"&&<RecruitmentWorkspace key={session.user.id+screenId} token={session.token} role={session.user.role} screenId={screenId}/>}
    {view==="college"&&session.user.role==="v2_college_viewer"&&<CollegeWorkspace key={session.user.id+screenId} token={session.token}/>}
    {view==="readiness"&&<ReadinessWorkspace key={session.user.id+screenId} token={session.token} trainer={session.user.role==="trainer"} batches={data.batches}/>}
    {view==="labs"&&<LabWorkspace key={session.user.id+screenId} token={session.token} trainer={session.user.role==="trainer"} batches={data.batches}/>}
    {view==="live"&&<LiveWorkspace key={session.user.id+screenId} token={session.token} trainer={session.user.role==="trainer"} batches={data.batches}/>}
    {view==="assessments"&&<AssessmentWorkspace key={session.user.id} token={session.token} trainer={session.user.role==="trainer"} batches={data.batches}/>}
    {view==="coding"&&<CodingWorkspace key={session.user.id+screenId} token={session.token} trainer={session.user.role==="trainer"} batches={data.batches}/>}
    {view==="courses"&&<CourseWorkspace key={session.user.id} token={session.token} trainer={session.user.role==="trainer"} batches={data.batches}/>}
    {view==="onboarding"&&correcting&&<Registration token={session.token} onBack={()=>setCorrecting(false)} onDone={()=>{setCorrecting(false);void perform(()=>load(session.token,session.user));}}/>}
    {view==="onboarding"&&!correcting&&data.onboarding&&<Panel title="Your enrollment"><div className="grid gap-3 sm:grid-cols-2"><div className="rounded-tile bg-surface-2 p-4"><p className="text-label text-muted">Affiliation</p><p className="mt-2"><Status value={data.onboarding.affiliation?.status||"not submitted"}/></p></div><div className="rounded-tile bg-surface-2 p-4"><p className="text-label text-muted">Allocation</p><p className="mt-2"><Status value={data.onboarding.allocation_eligible?"allocated":"not allocated"}/></p></div></div><dl className="mt-5 space-y-2 text-body"><dt className="font-semibold">Program</dt><dd>{data.onboarding.affiliation?.program||"Not available"}</dd><dt className="font-semibold">Batch ID</dt><dd className="break-all">{data.onboarding.batch_id||"Awaiting allocation"}</dd>{["correction","rejected"].includes(data.onboarding.affiliation?.status||"")&&<button className={primary} onClick={()=>setCorrecting(true)}>Correct and resubmit</button>}<dt className="font-semibold">Learning access</dt><dd>{data.onboarding.learning_enabled?"Enabled · My courses":"Awaiting verified allocation"}</dd></dl></Panel>}
    </fieldset>
  </div></main></div>;
}
