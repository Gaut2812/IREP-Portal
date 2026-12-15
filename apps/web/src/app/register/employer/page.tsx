"use client";
import React,{useState} from "react";
import Link from "next/link";
import {BrandMark} from "@/components/ui/BrandMark";
import {fetchApi,ApiError} from "@/lib/api";
export default function EmployerRegister(){
 const [busy,setBusy]=useState(false),[error,setError]=useState(""),[done,setDone]=useState(false);
 async function submit(e:React.FormEvent<HTMLFormElement>){e.preventDefault();setBusy(true);setError("");const f=new FormData(e.currentTarget);
 try{await fetchApi("/registration/employers",{method:"POST",body:JSON.stringify(Object.fromEntries(f.entries()))});setDone(true);}catch(e){setError(e instanceof ApiError?e.detail:"Registration failed.");}finally{setBusy(false);}}
 return <main className="min-h-screen bg-canvas flex items-center justify-center p-6"><div className="max-w-lg w-full rounded-card border border-line bg-white p-8 shadow-card space-y-4"><div className="flex gap-3 items-center"><BrandMark className="w-10 h-10"/><h1 className="text-heading font-semibold">Employer registration</h1></div>{done?<p className="text-body text-success">Application submitted. IREP will review the company and invite eligible representatives.</p>:<form className="space-y-3" onSubmit={submit}><p className="text-body text-muted">Provide a company evidence reference for manual verification. Do not upload sensitive documents here.</p>{[["company","Company name","text",160],["representative","Representative name","text",160],["email","Work email","email",255],["evidence_ref","Company evidence reference","text",255]].map(([n,label,type,max])=><label key={String(n)} className="block text-xs font-semibold">{label}<input name={String(n)} type={String(type)} maxLength={Number(max)} required className="mt-1 block w-full rounded-card border border-line bg-surface-2 px-3 py-2 text-xs"/></label>)}<button disabled={busy} className="w-full rounded-card bg-brand py-3 text-white font-semibold text-xs disabled:opacity-50">Submit application</button></form>}{error&&<p role="alert" className="text-xs text-red-600">{error}</p>}<Link href="/login" className="text-xs font-semibold text-brand">Back to sign in</Link></div></main>;
}
