"use client";
import {useEffect,useState,type FormEvent} from "react";

type Directory = {college_id:string;college_name:string;branch_id:string;branch_name:string};
const base="http://127.0.0.1:8001/api/v1/v2";
const input="w-full rounded-tile border border-line-strong bg-white px-3 py-2 text-body";
const label="block space-y-1 text-label font-medium";
const button="rounded-tile bg-brand px-4 py-2 font-semibold text-white disabled:opacity-50";
async function request<T>(path:string,body?:object,token?:string):Promise<T>{
  const headers:Record<string,string>={};
  if(body)headers["Content-Type"]="application/json";
  if(token)headers.Authorization="Bearer "+token;
  const r=await fetch(base+path,{method:body?"POST":"GET",headers,body:body?JSON.stringify(body):undefined,cache:"no-store"});
  const d=await r.json();
  if(!r.ok)throw new Error(typeof d.detail==="string"?d.detail:Array.isArray(d.detail)?d.detail.map((x:{msg:string})=>x.msg).join("; "):"Request failed");
  return d as T;
}
export default function Registration({onBack,onDone,token}:{onBack:()=>void;onDone:(email:string)=>void;token?:string}){
  const [rows,setRows]=useState<Directory[]>([]),[college,setCollege]=useState(""),[branch,setBranch]=useState("");
  const [email,setEmail]=useState(""),[stage,setStage]=useState("details"),[busy,setBusy]=useState(false),[error,setError]=useState("");
  useEffect(()=>{let active=true;request<{items:Directory[]}>("/registration/directory").then(d=>{if(active)setRows(d.items);}).catch(e=>{if(active)setError(e.message);});return()=>{active=false;};},[]);
  const colleges=Array.from(new Map(rows.map(r=>[r.college_id,r.college_name])).entries());
  async function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();if(busy)return;setBusy(true);setError("");
    const form=e.currentTarget,f=new FormData(form);
    try{
      if(stage==="confirm"){
        await request("/registration/confirm",{email,code:String(f.get("code")).trim()});
        onDone(email);return;
      }
      const affiliation={college_id:college,branch_id:branch,register_no:String(f.get("register_no")),program:"AI and Data Science",study_year:Number(f.get("study_year")),evidence_ref:String(f.get("evidence_ref"))};
      if(token){await request("/student/affiliation/correction",affiliation,token);onDone("");return;}
      const address=String(f.get("email")).trim().toLowerCase();
      await request("/registration/start",{...affiliation,name:String(f.get("name")),email:address,password:String(f.get("password"))});
      setEmail(address);setStage("confirm");
    }catch(e){setError(e instanceof Error?e.message:"Request failed");}
    finally{setBusy(false);}
  }
  return <section className="rounded-card border border-line bg-white p-5 shadow-card"><h2 className="mb-2 text-title font-bold">{token?"Correct affiliation":stage==="confirm"?"Verify demo email":"Create student account"}</h2><p className="mb-5 text-body text-muted">Local preview only. Use fictional information. No real email is sent.</p>
  <form key={stage} onSubmit={submit}><fieldset disabled={busy} className="space-y-4">
  {stage==="confirm"?<><p className="text-body">Copy the single-use code for {email} from your backend PowerShell terminal. It expires after ten minutes.</p><label className={label}>Verification code<input name="code" required minLength={32} maxLength={32} autoComplete="off" className={input}/></label></>:<>
  {!token&&<><label className={label}>Full name<input name="name" required minLength={2} maxLength={100} className={input}/></label><label className={label}>Email (fictional @example.invalid)<input name="email" type="email" required placeholder="student.new@example.invalid" className={input}/></label><label className={label}>Password<input name="password" type="password" required minLength={12} maxLength={72} autoComplete="new-password" className={input}/></label></>}
  <label className={label}>College<select className={input} required value={college} onChange={e=>{setCollege(e.target.value);setBranch("");}}><option value="">Select college</option>{colleges.map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label>
  <label className={label}>Department<select className={input} required value={branch} onChange={e=>setBranch(e.target.value)}><option value="">Select department</option>{rows.filter(r=>r.college_id===college).map(r=><option key={r.branch_id} value={r.branch_id}>{r.branch_name}</option>)}</select></label>
  <label className={label}>Study year<select name="study_year" required className={input} defaultValue=""><option value="">Select year</option>{[1,2,3,4].map(y=><option key={y} value={y}>Year {y}</option>)}</select></label>
  <label className={label}>Register number<input name="register_no" required minLength={3} maxLength={64} className={input}/></label>
  <label className={label}>Training program<input readOnly value="AI and Data Science" className={input}/></label>
  <label className={label}>Demo affiliation evidence reference<input name="evidence_ref" required minLength={3} maxLength={120} placeholder="DEMO-PROOF-001" className={input}/></label></>}
  <button className={button+" w-full"}>{busy?"Working…":token?"Resubmit affiliation":stage==="confirm"?"Confirm and create account":"Request demo verification code"}</button>
  </fieldset></form>{error&&<p role="alert" className="mt-3 text-body text-danger">{error}</p>}<button disabled={busy} onClick={onBack} className="mt-4 text-body font-semibold text-brand">{token?"Cancel":"Back to sign in"}</button></section>;
}
