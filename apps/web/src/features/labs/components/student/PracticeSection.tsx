"use client";

/**
 * "Practise anytime" on Virtual Labs (UI reference p2, plan S1): track filter chips and one card per lab.
 * Linux, Docker & K8s, AI Notebook and Cloud Lab come from the labs contract; the portal's other labs (browser labs,
 * cyber range, the college's AWS Academy link...) still come from the existing `/student/labs` API (decision 2) and
 * are drawn in the same card. An older card is hidden when the contract serves its lab, so a lab never shows twice:
 * Cloud Lab is the one cloud card, and the older "Cloud Sandbox" card (AWS Academy) shows only where the contract
 * does not serve Cloud Lab (owner's decision of 2026-12-14; AI Notebook and Cloud plan D3, §5.1).
 */
import { type ComponentType, useCallback, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Cloud, Clock, Container, Lock, NotebookPen, Play, ShieldAlert, Terminal } from "lucide-react";
import { Badge } from "@/components/ui";
import { fill, labError, labsCopy } from "@/components/labs/copy";
import { ICONS, type LabCard as OtherLab, type LabsData } from "@/components/labs/LegacyVirtualLabs";
import { fetchApi } from "@/lib/api";
import { useLanguage } from "@/lib/LanguageContext";
import { cn } from "@/lib/cn";
import { LabsApiError, newIdempotencyKey } from "../../api/client";
import { useStartPractice } from "../../api/mutations";
import { useActiveSessions, useLabUsage, usePracticeEnvs } from "../../api/queries";
import type { LabKind, PracticeEnv } from "../../api/schemas";
import { dayDiff, fmtAgoDays, fmtGbPair } from "../../lib/format";
import { labRoutes } from "../../lib/routes";
import { useNow } from "../../lib/useNow";
import { labButton } from "../common/buttons";
import LabDialog from "../common/LabDialog";
import LabToast from "../common/LabToast";
import { useMaintenance } from "../common/MaintenanceStrip";
import { PracticeRunningDialog, WeeklyLimitDialog } from "./LaunchDialogs";

const c = labsCopy.home;
/** Older `/student/labs` ids of the labs the contract serves. Linux and Docker & K8s are always the contract's. */
const ALWAYS_V15_IDS = ["lab_linux", "lab_docker_k8s"];
const LEGACY_ID: Partial<Record<LabKind, string>> = { ai_notebook: "lab_ai_notebook", cloud: "lab_cloud" };
const KIND_ICON: Record<LabKind, ComponentType<{ className?: string }>> = { linux: Terminal, docker_k8s: Container, ai_notebook: NotebookPen, cloud: Cloud };
const OTHER_TONE: Record<string, "success" | "warning" | "violet" | "danger" | "info"> = { green: "success", amber: "warning", purple: "violet", red: "danger", blue: "info" };

type Dialog = { type: "weekly" } | { type: "running"; env: PracticeEnv; runningId?: string } | null;
type Toast = { text: string; tone: "info" | "error" } | null;

export default function PracticeSection() {
  const envs = usePracticeEnvs();
  const others = useQuery({
    queryKey: ["legacy-student-labs"],
    queryFn: () => fetchApi<LabsData>("/student/labs"),
    retry: false,
  });
  const otherLabs = useMemo(() => {
    const hidden = new Set([...ALWAYS_V15_IDS, ...(envs.data ?? []).flatMap((e) => (LEGACY_ID[e.kind] ? [LEGACY_ID[e.kind]!] : []))]);
    return (others.data?.labs ?? []).filter((l) => !hidden.has(l.id));
  }, [others.data, envs.data]);
  const [filter, setFilter] = useState<string | null>(null);
  const [toast, setToast] = useState<Toast>(null);
  const clearToast = useCallback(() => setToast(null), []);

  const tracks = useMemo(() => {
    const all = [...(envs.data ?? []).flatMap((e) => e.tracks), ...otherLabs.map((l) => l.category)];
    return [...new Set(all)];
  }, [envs.data, otherLabs]);

  const shownEnvs = (envs.data ?? []).filter((e) => !filter || e.tracks.includes(filter));
  const shownOthers = otherLabs.filter((l) => !filter || l.category === filter);

  return (
    <section aria-labelledby="practise-title" data-testid="practise-section">
      <h2 id="practise-title" className="text-heading font-semibold text-ink">{c.practise_title}</h2>
      <p className="mt-1 max-w-3xl text-body text-muted">{c.practise_intro}</p>

      <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label={c.filter_label}>
        {[null, ...tracks].map((t) => (
          <button key={t ?? "all"} type="button" aria-pressed={filter === t} onClick={() => setFilter(t)}
            className={cn("rounded-full px-3 py-1.5 text-label font-medium transition-colors",
              filter === t ? "bg-brand text-white" : "border border-line bg-surface text-muted hover:bg-surface-2")}>
            {t ?? c.all_labs}
          </button>
        ))}
      </div>

      {envs.isPending && <div className="mt-4 grid gap-4 md:grid-cols-2 lg:grid-cols-3" aria-busy="true">{[0, 1].map((i) => <div key={i} className="h-56 animate-pulse rounded-card border border-line bg-surface" />)}</div>}
      {envs.isError && (
        <p className="mt-4 rounded-card border border-line bg-surface p-4 text-body text-muted">
          {c.practice_error} <button type="button" onClick={() => envs.refetch()} className="text-brand underline">{labsCopy.common.retry}</button>
        </p>
      )}
      {envs.data && (
        shownEnvs.length + shownOthers.length === 0
          ? <p className="mt-4 text-body text-muted">{c.no_labs_for_filter}</p>
          : (
            <div className="mt-4 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
              {shownEnvs.map((e) => <PracticeCard key={e.kind} env={e} onToast={setToast} />)}
              {shownOthers.map((l) => (
                <OtherLabCard key={l.id} lab={l}
                  openUrl={others.data?.active_sessions.find((s) => s.lab_id === l.id)?.open_url} onToast={setToast} />
              ))}
            </div>
          )
      )}
      {toast && <LabToast text={toast.text} tone={toast.tone} onDone={clearToast} />}
    </section>
  );
}

function CardShell({ testId, icon: Icon, title, summary, chips, footer, action }: {
  testId: string; icon: ComponentType<{ className?: string }>; title: string; summary: string;
  chips: React.ReactNode; footer: React.ReactNode; action: React.ReactNode;
}) {
  return (
    <article data-testid={testId} className="flex flex-col rounded-card border border-line bg-surface p-5 shadow-card">
      <div className="flex items-center gap-3">
        <span className="rounded-tile bg-brand-soft p-2.5 text-brand"><Icon className="h-5 w-5" aria-hidden /></span>
        <h3 className="text-heading font-semibold text-ink">{title}</h3>
      </div>
      <p className="mt-3 text-body text-muted">{summary}</p>
      <div className="mt-3 flex flex-wrap gap-1.5">{chips}</div>
      <div className="mt-auto pt-4">
        <div className="flex items-center justify-between gap-2 border-t border-line pt-3">
          <span className="text-label text-muted">{footer}</span>
          {action}
        </div>
      </div>
    </article>
  );
}

export function PracticeCard({ env, onToast }: { env: PracticeEnv; onToast: (t: Toast) => void }) {
  const now = useNow();
  const router = useRouter();
  const start = useStartPractice();
  const usage = useLabUsage().data;
  const active = useActiveSessions().data;
  const maintenance = useMaintenance();
  const [dialog, setDialog] = useState<Dialog>(null);
  const running = !!env.activeSessionId;

  const launch = (stopActive = false) => {
    if (!stopActive && usage && usage.weekly.usedMin >= usage.weekly.limitMin) { setDialog({ type: "weekly" }); return; }
    start.mutate({ kind: env.kind, idempotencyKey: newIdempotencyKey(), stopActive }, {
      onSuccess: (s) => router.push(labRoutes.session(s.sessionId)),
      onError: (err) => {
        const code = err instanceof LabsApiError ? err.code : undefined;
        if (code === "QUOTA_EXHAUSTED") setDialog({ type: "weekly" });
        else if (code === "PRACTICE_RUNNING") setDialog({ type: "running", env, runningId: (err as LabsApiError).activeSessionId });
        else if (code === "RATE_LIMITED") onToast({ text: fill(labsCopy.states.rate_limited, { sec: (err as LabsApiError).retryAfterSec ?? 30 }), tone: "error" });
        else if (code) onToast({ text: labError(code), tone: "error" });
        else onToast({ text: labsCopy.states.launch_failed, tone: "error" });
      },
    });
  };

  const footer = running ? c.running_now
    : env.lastUsedAt && dayDiff(env.lastUsedAt, now) === 0 ? fill(c.last_used, { when: fmtAgoDays(env.lastUsedAt, now) })
    : fill(c.home_folder, { size: fmtGbPair(env.homeUsedMb, env.homeLimitMb) });

  const runningDialog = dialog?.type === "running" ? dialog : null;
  const runningKind = runningDialog && active?.find((s) => s.sessionId === runningDialog.runningId)?.kind;

  return (
    <>
      <CardShell testId={`practice-${env.kind}`} icon={KIND_ICON[env.kind]} title={env.title} summary={env.summary}
        chips={
          <>
            <Badge tone="info">{fill(c.sem_chip, { n: env.minSemester })}</Badge>
            {env.locked ? <Badge tone="warning">{c.locked}</Badge> : running ? <Badge tone="success">{c.running}</Badge> : <Badge tone="success">{c.ready}</Badge>}
            {env.availableHours && <Badge tone="neutral">{fill(c.hours_only, env.availableHours)}</Badge>}
          </>
        }
        footer={env.locked && env.lockMessage ? <span className="flex items-start gap-1 text-warning"><Lock className="mt-0.5 h-3 w-3 flex-shrink-0" aria-hidden />{env.lockMessage}</span> : footer}
        action={
          running ? <Link href={labRoutes.session(env.activeSessionId!)} className={labButton.outline} data-testid={`open-${env.kind}`}>{c.open}</Link>
          : env.locked ? <span className={labButton.muted} aria-disabled="true"><Lock className="h-3.5 w-3.5" aria-hidden />{c.locked}</span>
          : (
            <button type="button" className={labButton.action} disabled={start.isPending || !!maintenance} onClick={() => launch()} data-testid={`launch-${env.kind}`}>
              <Play className="h-3.5 w-3.5" aria-hidden />{start.isPending ? c.launching : c.launch}
            </button>
          )
        } />
      {dialog?.type === "weekly" && <WeeklyLimitDialog onClose={() => setDialog(null)} />}
      {runningDialog && (
        <PracticeRunningDialog runningId={runningDialog.runningId} runningKind={runningKind ?? undefined} title={env.title} busy={start.isPending}
          onClose={() => setDialog(null)} onStopAndLaunch={() => { setDialog(null); launch(true); }} />
      )}
    </>
  );
}

/** A lab from the existing `/student/labs` API in the new card (decision 2). Its text is the server's, its dialogs the portal's. */
function OtherLabCard({ lab, openUrl, onToast }: { lab: OtherLab; openUrl?: string; onToast: (t: Toast) => void }) {
  const { t } = useLanguage();
  const qc = useQueryClient();
  const [aup, setAup] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const refresh = () => qc.invalidateQueries({ queryKey: ["legacy-student-labs"] });
  const message = (err: unknown) => (err as { detail?: string })?.detail || t("labs.action_failed");
  const launch = useMutation({
    mutationFn: () => fetchApi(`/student/labs/${encodeURIComponent(lab.id)}/launch`, { method: "POST" }),
    onSuccess: () => { onToast({ text: fill(t("labs.launched"), { n: lab.name }), tone: "info" }); refresh(); },
    onError: (err) => onToast({ text: message(err), tone: "error" }),
  });
  const request = useMutation({
    mutationFn: () => fetchApi(`/student/labs/${encodeURIComponent(lab.id)}/request-access`, { method: "POST", body: JSON.stringify({ accept_aup: true }) }),
    onSuccess: () => { setAup(false); onToast({ text: t("labs.request_sent"), tone: "info" }); refresh(); },
    onError: (err) => onToast({ text: message(err), tone: "error" }),
  });

  const action = {
    launch: (
      <button type="button" className={labButton.action} disabled={launch.isPending} onClick={() => launch.mutate()} data-testid={`launch-${lab.id}`}>
        <Play className="h-3.5 w-3.5" aria-hidden />{launch.isPending ? c.launching : c.launch}
      </button>
    ),
    open: <Link href={openUrl || "#"} className={labButton.outline}>{c.open}</Link>,
    request: (
      <button type="button" className={labButton.outline} onClick={() => { setAccepted(false); setAup(true); }} data-testid={`launch-${lab.id}`}>
        <Lock className="h-3.5 w-3.5" aria-hidden />{c.request}
      </button>
    ),
    pending: <span className={cn(labButton.muted, "text-warning")} data-testid={`pending-${lab.id}`}><Clock className="h-3.5 w-3.5" aria-hidden />{c.requested}</span>,
    locked: <span className={labButton.muted} aria-disabled="true"><Lock className="h-3.5 w-3.5" aria-hidden />{c.locked}</span>,
  }[lab.action];

  return (
    <>
      <CardShell testId={`lab-${lab.id}`} icon={ICONS[lab.icon] || Terminal} title={lab.name} summary={lab.description}
        chips={<>{lab.chips.map((ch) => <Badge key={ch.label} tone={OTHER_TONE[ch.type] ?? "info"}>{ch.label}</Badge>)}</>}
        footer={lab.locked && lab.action === "locked" ? <span className="text-warning">{lab.locked.message}</span> : lab.footer}
        action={action} />
      {aup && (
        <LabDialog title={t("labs.aup_title")} onClose={() => setAup(false)} testId="aup-dialog" lang={null}
          actions={
            <>
              <button type="button" className={labButton.secondary} onClick={() => setAup(false)}>{t("labs.cancel")}</button>
              <button type="button" className={labButton.action} disabled={!accepted || request.isPending} onClick={() => request.mutate()} data-testid="aup-submit">{t("labs.aup_submit")}</button>
            </>
          }>
          <p className="flex gap-2 rounded-tile border border-line bg-surface-2 p-3 text-body text-ink-soft">
            <ShieldAlert className="h-4 w-4 flex-shrink-0 text-danger" aria-hidden />{t("labs.aup_body")}
          </p>
          <label className="mt-3 flex cursor-pointer items-start gap-2 text-body text-ink">
            <input type="checkbox" checked={accepted} onChange={(e) => setAccepted(e.target.checked)} className="mt-1" data-testid="aup-accept" />
            <span>{t("labs.aup_accept")}</span>
          </label>
        </LabDialog>
      )}
    </>
  );
}
