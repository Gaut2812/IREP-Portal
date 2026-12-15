"use client";
import React,{useEffect,useState} from "react";
import Link from "next/link";
import {BrandMark} from "@/components/ui/BrandMark";
import {fetchApi,ApiError} from "@/lib/api";
type Directory={colleges:{id:string;name:string}[];departments:{id:string;college_id:string;name:string}[];programs:{id:string;name:string;track:string}[]};
const input="w-full rounded-card border border-line bg-surface-2 px-3.5 py-2.5 text-xs text-ink focus:outline-none focus:border-brand";
export default function Register(){
 const [data,setData]=useState<Directory>({colleges:[],departments:[],programs:[]}),[college,setCollege]=useState(""),[branch,setBranch]=useState(""),[busy,setBusy]=useState(true),[error,setError]=useState(""),[done,setDone]=useState(false);
 useEffect(()=>{let live=true;fetchApi<Directory>("/registration/directory").then(d=>{if(live){setData(d);setBusy(false);}}).catch(e=>{if(live){setError(e.message);setBusy(false);}});return()=>{live=false;};},[]);
 async function submit(e:React.FormEvent<HTMLFormElement>){e.preventDefault();setBusy(true);setError("");const f=new FormData(e.currentTarget);
 try{await fetchApi("/registration/applications",{method:"POST",body:JSON.stringify({name:f.get("name"),email:f.get("email"),register_no:f.get("register_no"),college_id:college,branch_id:branch,program_id:f.get("program_id"),semester:Number(f.get("semester")),date_of_birth:f.get("dob")})});setDone(true);}
 catch(e){setError(e instanceof ApiError?e.detail:"Application could not be submitted.");}finally{setBusy(false);}}
 return <main className="min-h-screen bg-canvas flex items-center justify-center p-6"><div className="w-full max-w-lg rounded-card bg-white border border-line p-8 shadow-card space-y-5">
 <div className="flex items-center gap-3"><BrandMark className="w-10 h-10"/><h1 className="text-heading font-semibold text-ink">Student registration</h1></div>
 {done?<p role="status" className="rounded-card bg-success-soft p-4 text-body">Application submitted. IREP staff will review your college affiliation, allocate training and issue a set-password invitation if eligible.</p>:<><p className="text-body text-muted">Adult applicants only; applicants under 18 should contact IREP for authorized onboarding. Choose your IREP training program independently of your academic department. Submitting this form does not create a login or grant training access. Your details are used for affiliation verification and onboarding.</p>
 <form onSubmit={submit} className="space-y-3"><fieldset disabled={busy} className="space-y-3">
 {([["name","Full name","text"],["email","Email","email"],["register_no","Register number","text"],["dob","Date of birth","date"]] as const).map(([key,label,type])=><label key={key} className="block text-xs font-semibold text-ink">{label}<input name={key} type={type} required className={input+" mt-1"} maxLength={key==="register_no"?64:255}/></label>)}
 <label className="block text-xs font-semibold text-ink">College<select required value={college} onChange={e=>{setCollege(e.target.value);setBranch("");}} className={input+" mt-1"}><option value="">Select college</option>{data.colleges.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
 <label className="block text-xs font-semibold text-ink">Academic department (affiliation only)<select required value={branch} onChange={e=>setBranch(e.target.value)} className={input+" mt-1"}><option value="">Select department</option>{data.departments.filter(b=>b.college_id===college).map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
 <label className="block text-xs font-semibold text-ink">Semester<select required name="semester" className={input+" mt-1"}>{[2,3,4,5,6,7].map(n=><option key={n} value={n}>{n}</option>)}</select></label>
 <label className="block text-xs font-semibold text-ink">IREP training program<select required name="program_id" defaultValue="" className={input+" mt-1"}><option value="">Select the program you want to learn</option>{data.programs.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
 {!busy&&!data.programs.length&&<p className="text-xs text-muted">No training programs are available yet. Contact IREP to register.</p>}
 <button disabled={busy||!data.programs.length} className="w-full rounded-card bg-brand text-white py-3 text-xs font-semibold disabled:opacity-50">Submit application</button></fieldset></form></>}
 {error&&<p role="alert" className="text-xs text-red-600">{error}</p>}<Link href="/login" className="block text-center text-xs font-semibold text-brand">Back to sign in</Link></div></main>;
}
