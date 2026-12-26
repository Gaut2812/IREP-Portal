import { useEffect, useRef, useState } from "react";
import { ChartNoAxesCombined, ListChecks, MessageSquareQuote, Play } from "lucide-react";
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, ReferenceLine, CartesianGrid } from "recharts";
import { Badge, Button, Card, ProgressBar } from "@/components/ui";
import { API_BASE, ApiError, fetchApi } from "@/lib/api";
import { Dialog } from "./Appointments";
import { clock, dateLabel, type Evaluation, type Overview } from "./model";

function Skills({ report }: { report: Evaluation | null }) {
  return <div data-testid="rubric">
    <h2 className="flex items-center gap-2 text-base font-semibold text-ink"><ListChecks size={18} className="text-brand" />Skill evaluation{report && <Badge tone="brand">Round {report.round_number}</Badge>}</h2>
    {report?.rubric.length ? <div className="mt-3 space-y-2.5">
      {report.rubric.map(skill => <div key={skill.key}>
        <div className="mb-1 flex justify-between gap-2 text-label text-ink-soft">
          {skill.label}<strong className="tabular-nums text-ink">{skill.score}/{skill.max}</strong>
        </div>
        <ProgressBar label={skill.label} value={100 * skill.score / skill.max} className="[&>div]:bg-teal" />
      </div>)}
    </div> : <p className="mt-3 text-sm text-muted">Skill scores will appear when your trainer submits a rubric.</p>}
  </div>;
}

function Trend({ data }: { data: Overview }) {
  const points = data.trend.map(item => ({ ...item, name: `#${item.round}` }));
  return <Card className="min-w-0" data-testid="trend">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="flex items-center gap-2 text-base font-semibold text-ink"><ChartNoAxesCombined size={18} className="text-brand" />Performance overview</h2>
      {data.target != null && <Badge tone="success">Target {data.target}</Badge>}
    </div>
    <p className="mt-1 text-xs text-muted">Overall scores out of {data.max_score} in evaluation order</p>
    {!points.length ? <p className="mt-4 text-sm text-muted">Your first evaluated score will appear here.</p> :
      <div className="mt-3 h-48 min-w-0" role="img" aria-label={points.map(p => `Round ${p.round}, ${p.score}`).join(". ")}>
        <ResponsiveContainer width="100%" height="100%" minWidth={0}>
          <LineChart data={points} margin={{ top: 16, right: 17, left: 0, bottom: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--color-line, #dbe5ef)" strokeDasharray="3 4" />
            <XAxis dataKey="name" fontSize={12} tickLine={false} axisLine={false} interval="preserveStartEnd" padding={{ left: 15, right: 15 }} />
            <YAxis width={26} domain={[0, data.max_score]} tickCount={data.max_score + 1} allowDecimals={false} fontSize={11} axisLine={false} tickLine={false} />
            <Tooltip labelFormatter={(_, payload) => {
              const point = payload[0]?.payload;
              return point ? `Round ${point.round} · ${dateLabel(point.starts_at)}` : "";
            }} contentStyle={{ borderRadius: 10, fontSize: 12 }} />
            {data.target != null && <ReferenceLine y={data.target} stroke="#0d9488" strokeDasharray="5 4" />}
            <Line type="linear" dataKey="score" name="Score" stroke="#245ad6" strokeWidth={2.5} dot={{ r: 4, fill: "white", strokeWidth: 2 }}
              activeDot={{ r: 5 }} isAnimationActive={false} label={points.length <= 8 ? { position: "top", fontSize: 12, fill: "#1945ac", stroke: "white", strokeWidth: 3, paintOrder: "stroke", offset: 7, formatter: (score: unknown) => Number(score).toFixed(1) } : false} />
          </LineChart>
        </ResponsiveContainer>
      </div>}
  </Card>;
}

function Notes({ report }: { report: Evaluation }) {
  const [url, setUrl] = useState("");
  const [seek, setSeek] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, fail] = useState("");
  const player = useRef<HTMLVideoElement>(null);

  async function watch(seconds: number) {
    setSeek(seconds);
    if (player.current) {
      player.current.currentTime = seconds;
      player.current.focus();
      return;
    }
    fail(""); setLoading(true);
    try {
      const recording = await fetchApi<{ url: string }>(`/student/interviews/${report.id}/recording`);
      setUrl(new URL(recording.url, new URL(API_BASE, window.location.origin)).href);
    } catch (e) { fail(e instanceof ApiError ? e.detail : "Unable to load the recording."); }
    finally { setLoading(false); }
  }

  if (!report.has_recording && !report.comments.length) return null;
  return <div className="space-y-3 border-t border-line pt-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-semibold text-ink">{report.comments.length ? "Interview notes" : "Interview recording"}</h3>
      {report.has_recording && !url && <Button variant="secondary" size="sm" disabled={loading} onClick={() => watch(0)}><Play size={14} />Watch recording</Button>}
    </div>
    {url && <div data-testid="recording">
      <video ref={player} controls playsInline preload="metadata" aria-label="Interview recording" src={url} data-seek={seek}
        className="max-h-72 w-full rounded-tile bg-navy" onLoadedMetadata={e => { e.currentTarget.currentTime = seek; }}
        onError={() => fail("The recording could not be played. Check your connection or request a fresh link.")} />
    </div>}
    {error && <div role="alert" className="text-xs text-danger">{error} {url && <button className="underline" onClick={() => { setUrl(""); fail(""); }}>Reset player</button>}</div>}
    <ul className="space-y-2 text-label text-ink-soft">
      {report.comments.map(comment => <li key={comment.id} className="flex items-start gap-2">
        {report.has_recording ? <button disabled={loading} onClick={() => watch(comment.at_seconds)}
          data-testid={`comment-${comment.at_seconds}`} className="shrink-0 rounded bg-brand-soft px-2 py-0.5 font-semibold text-brand hover:underline">{comment.label}</button>
          : <span className="text-muted">{comment.label}</span>}
        <span className="[overflow-wrap:anywhere]">{comment.text}</span>
      </li>)}
    </ul>
  </div>;
}

function Feedback({ report, compact = false }: { report: Evaluation; compact?: boolean }) {
  const scores = report.rubric.map(s => s.score);
  const highest = Math.max(...scores);
  const lowest = Math.min(...scores);
  const groups = [
    { title: "Strengths", note: "Highest-rated skills", score: highest },
    { title: "Areas for improvement", note: "Lowest-rated skills", score: lowest },
  ];
  return <div className="space-y-4 text-sm">
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div>
        <h2 className="flex items-center gap-2 text-base font-semibold text-ink"><MessageSquareQuote size={18} className="text-brand" />Trainer feedback</h2>
        <p className="mt-1 text-label text-muted">{report.title} · {dateLabel(report.starts_at)}</p>
        <p className="text-label text-muted">Interviewer: {report.interviewer}</p>
      </div>
      <div className="flex flex-wrap gap-2">{report.chips.map(c => <Badge key={c.label} tone={c.type === "green" ? "success" : "warning"}>{c.label}</Badge>)}</div>
    </div>
    {scores.length > 1 && highest > lowest && <div className={compact ? "grid gap-3" : "grid gap-3 md:grid-cols-2"}>
      {groups.map(({ title, note, score }) => <div key={title} className="rounded-tile bg-surface-2 px-3 py-2.5">
        <h3 className="font-semibold text-ink">{title}</h3>
        <p className="mb-1.5 text-xs text-muted">{note} · {score}/{report.max}</p>
        <p className="text-label text-ink-soft">{report.rubric.filter(s => s.score === score).map(s => s.label).join(" · ")}</p>
      </div>)}
    </div>}
    <div>
      <h3 className="mb-1 font-semibold text-ink">Trainer comments</h3>
      <p className="whitespace-pre-wrap text-sm leading-relaxed text-ink-soft [overflow-wrap:anywhere]">{report.feedback || "No written comments were submitted."}</p>
    </div>
    <Notes report={report} key={report.id} />
  </div>;
}

export function Performance({ data }: { data: Overview }) {
  return <>
    <div className="grid min-w-0 gap-4 md:grid-cols-[1.1fr_1fr]">
      <Trend data={data} />
      <Card><Skills report={data.latest_interview} /></Card>
    </div>
    <Card data-testid="latest-interview">
      {data.latest_interview ? <Feedback report={data.latest_interview} /> : <>
        <h2 className="font-semibold text-ink">Trainer feedback</h2>
        <p className="mt-2 text-sm text-muted">Your trainer’s feedback will appear after your first evaluation.</p>
      </>}
    </Card>
  </>;
}

export function ReportDrawer({ id, close }: { id: string; close: () => void }) {
  const [report, setReport] = useState<Evaluation>();
  const [error, fail] = useState("");
  useEffect(() => {
    const request = new AbortController();
    fetchApi<Evaluation>(`/student/interviews/${id}/report`, { signal: request.signal }).then(setReport)
      .catch(e => { if (!request.signal.aborted) fail(e instanceof ApiError ? e.detail : "Could not load this report."); });
    return () => request.abort();
  }, [id]);
  return <Dialog title="Interview report" close={close} drawer>
    {error ? <p role="alert">{error}</p> : !report ? <p role="status">Loading evaluation…</p> : <>
      <div className="rounded-card bg-brand-soft p-4">
        <div className="font-semibold text-ink">{report.title}</div>
        <div className="my-1 text-label text-muted">{dateLabel(report.starts_at)} · {clock(report.starts_at)} · {report.duration_min} min</div>
        <strong className="text-xl text-brand">{report.overall == null ? "Unscored" : `${report.overall.toFixed(1)} / ${report.max}`}</strong>
      </div>
      <Skills report={report} />
      <Feedback report={report} compact />
    </>}
  </Dialog>;
}
