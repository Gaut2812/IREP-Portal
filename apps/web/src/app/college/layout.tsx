"use client";

import React,{useEffect} from "react";
import {usePathname,useRouter} from "next/navigation";
import {RoleGuard} from "@/components/RoleGuard";

const allowed = new Set(["/college","/college/readiness","/college/recruitment"]);
function CollegeScope({children}:{children:React.ReactNode}){
  const pathname=usePathname();
  const router=useRouter();
  const valid=allowed.has((pathname||"").replace(/\/$/,""));
  useEffect(()=>{if(!valid)router.replace("/college");},[valid,router]);
  if(!valid)return <div className="min-h-[60vh] flex items-center justify-center text-body text-muted" role="status">Returning to College Overview…</div>;
  return <>{children}</>;
}
export default function CollegeLayout({children}:{children:React.ReactNode}){
  return <RoleGuard allowedRoles={["college"]}><CollegeScope>{children}</CollegeScope></RoleGuard>;
}
