"use client";

/**
 * Screen 50, Lab board (UI reference p10–p14). Batch select and four tabs: Live sessions, Assessments (list,
 * builder, results), Access requests and Usage. State lives in the URL (`?tab=`, `batch=`, `results=`, `student=`,
 * `edit=`) so a reload or a shared link opens the same view.
 */
import { Suspense, useCallback, useState } from "react";
import dynamic from "next/dynamic";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { AppShell } from "@/components/AppShell";
import { inputClass } from "@/components/ui";
import { fill, labsCopy } from "@/components/labs/copy";
import { cn } from "@/lib/cn";
import { useLabRequests, useLiveRows, useTrainerBatches } from "../../api/queries";
import LabToast from "../common/LabToast";
import AssessmentsTab from "./AssessmentsTab";
import LiveTab from "./LiveTab";
import RequestsTab from "./RequestsTab";
import ResultsView from "./ResultsView";

const b = labsCopy.board;
const UsageTab = dynamic(() => import("./UsageTab"), { ssr: false, loading: () => <div className="h-64 rounded-card border border-line bg-surface" /> });
export const BOARD_TABS = ["live", "assessments", "requests", "usage"] as const;
export type BoardTab = (typeof BOARD_TABS)[number];

export default function LabBoard() {
  return (
    <AppShell pageTitle={b.title} header={false}>
      <a className="inline-flex items-center rounded-tile bg-action px-4 py-2 text-body font-semibold text-white mb-4 hover:bg-action-hover" href="/trainer/labs/assignments">Practical lab assignments →</a>
      <Suspense fallback={<div className="h-64" />}>
        <Board />
      </Suspense>
    </AppShell>
  );
}

export function Board() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const batches = useTrainerBatches();
  const batchId = params.get("batch") ?? batches.data?.[0]?.batchId;
  const batch = batches.data?.find((x) => x.batchId === batchId) ?? batches.data?.[0];
  const rawTab = params.get("tab");
  const tab: BoardTab = (BOARD_TABS as readonly string[]).includes(rawTab ?? "") ? (rawTab as BoardTab) : "live";
  const live = useLiveRows(batch?.batchId);
  const requests = useLabRequests();
  const pending = (requests.data ?? []).filter((r) => r.status === "pending").length;
  const [toast, setToast] = useState<{ text: string; tone: "info" | "error"; at: number } | null>(null);
  const say = useCallback((text: string, tone: "info" | "error" = "info") => setToast({ text, tone, at: Date.now() }), []);
  const clearToast = useCallback(() => setToast(null), []);

  /** Replaces the given params; null removes one. */
  const go = useCallback((next: Record<string, string | null>) => {
    const p = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(next)) { if (v === null) p.delete(k); else p.set(k, v); }
    const qs = p.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }, [params, pathname, router]);

  const results = params.get("results");
  const labels: Record<BoardTab, string> = {
    live: fill(b.tab_live, { n: live.data?.length ?? 0 }),
    assessments: b.tab_assessments,
    requests: b.tab_requests,
    usage: b.tab_usage,
  };

  return (
    <div className="space-y-5" lang="en" data-testid="lab-board-v15">
      {/* p10: title and batch on one line, then the tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-title font-semibold text-ink">{b.title}</h1>
        <label className="flex items-center gap-2 text-body text-muted">
          {b.batch}
          <select className={cn(inputClass, "w-56")} value={batch?.batchId ?? ""} data-testid="board-batch"
            onChange={(e) => go({ batch: e.target.value, results: null, student: null, edit: null })}>
            {(batches.data ?? []).map((x) => <option key={x.batchId} value={x.batchId}>{x.name}</option>)}
          </select>
        </label>
      </div>
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-line">
        <div role="tablist" aria-label={b.title} className="flex gap-1">
          {BOARD_TABS.map((t) => (
            <button key={t} type="button" role="tab" aria-selected={tab === t} data-testid={`board-tab-${t}`}
              onClick={() => go({ tab: t === "live" ? null : t, results: null, student: null, edit: null })}
              className={cn("-mb-px inline-flex items-center gap-2 border-b-2 px-3 py-2.5 text-body font-medium transition-colors",
                tab === t ? "border-brand text-brand" : "border-transparent text-muted hover:text-ink")}>
              {labels[t]}
              {t === "requests" && pending > 0 && (
                <span className="rounded-full bg-danger px-1.5 text-caption text-white" data-testid="requests-count">{pending}</span>
              )}
            </button>
          ))}
        </div>
      </div>

      {tab === "live" && (
        <LiveTab batch={batch} say={say} onResults={(id, student) => go({ tab: "assessments", results: id, student, edit: null })} />
      )}
      {tab === "assessments" && (results
        ? <ResultsView batch={batch} assessmentId={results} student={params.get("student")} say={say}
            onBack={() => go({ results: null, student: null })} />
        : <AssessmentsTab batch={batch} edit={params.get("edit")} say={say}
            onEdit={(id) => go({ edit: id })} onResults={(id) => go({ results: id, edit: null })} />)}
      {tab === "requests" && <RequestsTab say={say} />}
      {tab === "usage" && <UsageTab batch={batch} />}

      {toast && <LabToast key={toast.at} text={toast.text} tone={toast.tone} onDone={clearToast} />}
    </div>
  );
}
