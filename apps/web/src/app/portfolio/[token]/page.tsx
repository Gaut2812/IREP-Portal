"use client";

import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { BrandMark } from "@/components/ui";
import { PublicView } from "@/components/portfolio/Showcase";
import type { Showcase } from "@/components/portfolio/types";
import { API_BASE } from "@/lib/api";

export default function PublicPortfolio() {
  const {token} = useParams<{token: string}>();
  const [view,setView] = useState<{token:string; data:Showcase | null}>();
  useEffect(() => {
    let controller: AbortController;
    const load = async () => {
      controller?.abort();
      controller = new AbortController();
      const {signal} = controller;
      try {
        const response = await fetch(API_BASE + "/public/portfolios/" + encodeURIComponent(token), {
          signal, credentials:"omit", cache:"no-store", referrerPolicy:"no-referrer",
        });
        const data = response.ok ? await response.json() : null;
        if (!signal.aborted) setView({token,data});
      } catch { if (!signal.aborted) setView({token,data:null}); }
    };
    void load();
    const timer = setInterval(load, 30000);
    window.addEventListener("pageshow",load);
    window.addEventListener("focus",load);
    return () => {
      controller.abort();
      clearInterval(timer);
      window.removeEventListener("pageshow",load);
      window.removeEventListener("focus",load);
    };
  },[token]);
  return <main className="max-w-5xl mx-auto p-4 sm:p-8 text-ink space-y-5">
    <div className="flex items-center gap-3 text-brand font-semibold"><BrandMark className="size-10"/>IREP · Engineering Portfolio</div>
    {view?.token !== token ? <p>Loading portfolio…</p> : view.data ? <PublicView data={view.data} token={token}/> : <p>This portfolio is unavailable.</p>}
  </main>;
}
