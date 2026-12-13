"use client";

/**
 * Screen S2, launch progress (UI reference p3): five steps on the left, the machine's spec on the right.
 * Cancel stops the session; "Notify me when ready" asks the server to notify; Open lab waits for `running`.
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMutation } from "@tanstack/react-query";
import { ArrowLeft, Check } from "lucide-react";
import { fill, labsCopy } from "@/components/labs/copy";
import { cn } from "@/lib/cn";
import { labsApi } from "../../api/endpoints";
import { useStopSession } from "../../api/mutations";
import { useAssessment, useLabUsage, usePracticeEnvs } from "../../api/queries";
import type { LabSession, PracticeEnv } from "../../api/schemas";
import { labRoutes } from "../../lib/routes";
import { labButton } from "../common/buttons";

const c = labsCopy.launch;
type Mark = "done" | "current" | "next";

/** The step the session is on: 0 access, 1 queue, 2 machine, 3 home folder, 4 ready. */
export function currentStep(s: LabSession): number {
  switch (s.state) {
    case "requested": case "entitled": return 0;
    case "queued": return 1;
    case "spawning": return 2;
    case "running": case "idle": return 4;
    default: return 0;
  }
}

const eta = (sec?: number) => (sec === undefined ? "a minute" : sec < 60 ? `${sec} s` : `${Math.round(sec / 60)} min`);
const gb = (mb: number) => (Math.round((mb / 1024) * 10) / 10).toString();
const memText = (mb: number) => (mb >= 1024 ? `${gb(mb)} GB` : `${mb} MB`);

export function QueueStrip({ s }: { s: LabSession }) {
  if (s.state !== "queued" || !s.queuePosition || s.queuePosition <= 1) return null;
  return (
    <p role="status" className="rounded-card bg-info-soft px-4 py-3 text-body text-info" data-testid="queue-strip">
      {fill(c.queue_strip, { pos: s.queuePosition, eta: eta(s.queueEtaSec) })}
    </p>
  );
}

export default function LaunchProgress({ session: s }: { session: LabSession }) {
  const router = useRouter();
  const env = usePracticeEnvs().data?.find((e) => e.kind === s.kind);
  const assessment = useAssessment(s.mode === "assessment" ? s.assessmentId ?? "" : "").data;
  const usage = useLabUsage().data;
  const stop = useStopSession();
  const notify = useMutation({ mutationFn: () => labsApi.notifyWhenReady(s.sessionId) });
  const step = currentStep(s);
  const title = assessment?.title ?? env?.title ?? labsCopy.kinds[s.kind];
  const ready = s.state === "running" || s.state === "idle";

  const queueDetail = s.state === "queued"
    ? fill(c.queue_now, { pos: s.queuePosition ?? 1, eta: eta(s.queueEtaSec) })
    : s.queueWaitedSec !== undefined ? fill(c.queue_waited, { sec: s.queueWaitedSec }) : c.queue_none;
  const steps: { title: string; detail?: string }[] = [
    { title: c.step_access, detail: env && usage ? fill(c.access_ok, { sem: fill(labsCopy.home.sem_chip, { n: env.minSemester }), left: Math.max(0, usage.weekly.limitMin - usage.weekly.usedMin) }) : undefined },
    { title: c.step_queue, detail: step >= 1 ? queueDetail : undefined },
    { title: c.step_start, detail: env ? (s.server ? fill(c.machine_on, { os: env.spec.os, server: s.server }) : env.spec.os) : undefined },
    s.mode === "assessment"
      ? { title: c.step_setup, detail: c.setup_detail }
      : { title: c.step_home, detail: s.homeRestoreMb ? fill(c.home_restored, { size: gb(s.homeRestoreMb) }) : c.home_new },
    { title: c.step_ready, detail: ready ? c.ready_now : undefined },
  ];
  const mark = (i: number): Mark => (ready || i < step ? "done" : i === step ? "current" : "next");

  const cancel = () => stop.mutate(s.sessionId, { onSettled: () => router.push(labRoutes.home) });

  return (
    <div className="mx-auto max-w-6xl space-y-4" lang="en" data-testid="launch-progress">
      <Link href={labRoutes.home} className="inline-flex items-center gap-1.5 text-body text-brand hover:underline">
        <ArrowLeft className="h-4 w-4" aria-hidden />{c.back}
      </Link>
      <QueueStrip s={s} />
      <div className="grid items-start gap-4 lg:grid-cols-[1fr_340px]">
        <section className="rounded-card border border-line bg-surface p-6 shadow-card" aria-labelledby="launch-title">
          <h1 id="launch-title" className="text-title font-semibold text-ink">{fill(c.starting, { title })}</h1>
          <p className="mt-1 text-body text-muted">{c.sub}</p>
          <ol className="mt-6 space-y-5" aria-live="polite">
            {steps.map((st, i) => (
              <li key={st.title} className="flex gap-3" data-testid={`launch-step-${i}`} data-mark={mark(i)} aria-current={mark(i) === "current" ? "step" : undefined}>
                <StepMark mark={mark(i)} />
                <div>
                  <p className={cn("text-heading font-medium", mark(i) === "current" ? "text-brand" : "text-ink")}>{st.title}</p>
                  {st.detail && <p className="text-label text-muted">{st.detail}</p>}
                </div>
              </li>
            ))}
          </ol>
          <div className="mt-6 flex flex-wrap items-center gap-2 border-t border-line pt-4">
            <button type="button" className={cn(labButton.secondary, "mr-auto")} onClick={cancel} disabled={stop.isPending} data-testid="launch-cancel">{c.cancel}</button>
            {notify.isSuccess
              ? <span className={labButton.muted} role="status">{c.notified}</span>
              : <button type="button" className={labButton.outline} onClick={() => notify.mutate()} disabled={notify.isPending || ready} data-testid="launch-notify">{c.notify}</button>}
            {ready
              ? <Link href={labRoutes.session(s.sessionId)} className={labButton.action} data-testid="launch-open">{c.open_lab}</Link>
              : <button type="button" className={labButton.action} disabled>{c.open_when_ready}</button>}
          </div>
        </section>
        {env && s.mode === "practice" && <SpecCard env={env} title={title} />}
      </div>
    </div>
  );
}

function StepMark({ mark }: { mark: Mark }) {
  if (mark === "done") return <span className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full bg-success-soft text-success"><Check className="h-4 w-4" aria-hidden /></span>;
  if (mark === "current") return <span className="h-7 w-7 flex-shrink-0 animate-spin rounded-full border-2 border-brand-soft border-t-brand" aria-hidden />;
  return <span className="h-7 w-7 flex-shrink-0 rounded-full border-2 border-line" aria-hidden />;
}

function SpecCard({ env, title }: { env: PracticeEnv; title: string }) {
  const rows: [string, string][] = [
    [c.system, env.spec.os],
    [c.size, fill(c.size_value, { vcpu: env.spec.vcpu, mem: memText(env.spec.memMb) })],
    [c.home_folder, fill(c.home_value, { limit: gb(env.homeLimitMb) })],
    [c.session, fill(c.session_value, { h: Math.round(env.spec.sessionMaxMin / 60) })],
    [c.idle_stop, fill(c.idle_value, { min: env.spec.idleStopAfterMin })],
  ];
  return (
    <aside className="rounded-card border border-line bg-surface p-6 shadow-card" data-testid="launch-spec">
      <h2 className="text-heading font-semibold text-ink">{fill(c.your_lab, { title })}</h2>
      <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-10 gap-y-2 text-body">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-muted">{k}</dt><dd className="text-ink">{v}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-4 text-label text-muted">{c.reset_note}</p>
    </aside>
  );
}
