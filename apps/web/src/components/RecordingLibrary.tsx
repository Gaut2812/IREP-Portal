"use client";

import { useEffect, useRef, useState } from "react";
import { PlayCircle, Search, Video, X } from "lucide-react";
import { Badge, Button, Card, CardHeader, Input, ProgressBar, Select } from "@/components/ui";
import { fetchApi, mediaSrc } from "@/lib/api";
import { recordingDuration, type ClassRecording, type Syllabus } from "@/lib/syllabus";

type Replay = ClassRecording & { id: string; trainer?: string | null; topic?: string; module?: string; session?: string };
type Progress = { completed: boolean; position_seconds: number };
export interface RecordingData { syllabus: Syllabus | null; recordings: Replay[] }

function replayDate(rec: Replay) {
  const value = rec.published_at || rec.recorded_on;
  if (!value) return "Publication date unavailable";
  const date = new Date(rec.published_at || value + "T00:00:00");
  return (rec.published_at ? "Published " : "Recorded ") + date.toLocaleDateString("en-IN", { dateStyle: "medium" });
}

function Player({ rec, url, close, saved }: {
  rec: Replay; url: string; close: () => void; saved: (value: Progress) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const lastSave = useRef(0);
  const lastRequest = useRef("");
  const [error, setError] = useState("");

  async function save(element: HTMLVideoElement) {
    const position = element.ended ? Math.ceil(element.currentTime) : Math.floor(element.currentTime);
    if (!position || rec.completed) return;
    const body = JSON.stringify({ position_seconds: position, ended: element.ended });
    if (lastRequest.current === body) return;
    lastRequest.current = body;
    lastSave.current = position;
    try {
      const result = await fetchApi<Progress>(`/student/recordings/${encodeURIComponent(rec.id)}/progress`, {
        method: "PATCH", keepalive: true,
        body,
      });
      saved(result);
      setError("");
    } catch {
      lastRequest.current = "";
      setError("Could not save playback progress. Pause again to retry.");
    }
  }

  useEffect(() => {
    const element = video.current!;
    dialog.current!.showModal();
    const pause = () => element.pause();
    window.addEventListener("pagehide", pause);
    return () => window.removeEventListener("pagehide", pause);
  }, []);

  return <dialog ref={dialog} aria-label={rec.title} onClose={() => {
    video.current?.pause();
    if (video.current) void save(video.current);
    close();
  }} className="m-auto w-[94vw] max-w-4xl rounded-card bg-surface shadow-pop backdrop:bg-black/55">
    <div className="flex gap-3 items-center justify-between p-4">
      <h3 className="text-heading font-semibold">{rec.title}</h3>
      <Button variant="ghost" aria-label="Close recording" onClick={() => dialog.current?.close()}><X size={20} /></Button>
    </div>
    <video ref={video} controls autoPlay playsInline src={url} aria-label={rec.title}
      className="w-full max-h-[70vh] bg-ink" onLoadedMetadata={e => {
        const position = rec.position_seconds ?? 0;
        if (!rec.completed && position && position < e.currentTarget.duration) {
          e.currentTarget.currentTime = position;
          lastSave.current = position;
        }
      }}
      onTimeUpdate={e => { if (e.currentTarget.currentTime >= lastSave.current + 10) void save(e.currentTarget); }}
      onPause={e => { if (!e.currentTarget.ended) void save(e.currentTarget); }}
      onEnded={e => void save(e.currentTarget)}
      onError={() => setError("The recording could not be played. Close it and try again.")} />
    {error && <p role="alert" className="text-danger text-label p-3">{error}</p>}
  </dialog>;
}

export function RecordingLibrary({ data }: { data: RecordingData }) {
  const [player, setPlayer] = useState<{ rec: Replay; url: string } | null>(null);
  const [progress, setProgress] = useState<Record<string, Progress>>({});
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("");
  const [moduleId, setModuleId] = useState("");
  const [limit, setLimit] = useState(3);
  const modules = data.syllabus?.modules ?? [];
  const classes: Replay[] = modules.flatMap(m => m.topics.flatMap(t => t.sessions.flatMap(s =>
    s.recordings.flatMap(r => r.id && r.published ? [{
      ...r, id: r.id, trainer: s.trainer, topic: t.title, session: s.title, module: m.id,
    }] : []))));
  const all = [...classes, ...data.recordings].map(r => ({ ...r, ...progress[r.id] }))
    .sort((a, b) => (b.published_at || b.recorded_on || "").localeCompare(a.published_at || a.recorded_on || ""));
  const visible = all.filter(r => (!moduleId || r.module === moduleId)
    && (!status || (status === "watched" ? r.completed : status === "started" ? !r.completed && r.position_seconds : !r.completed && !r.position_seconds))
    && [r.title, r.topic, r.trainer, r.session, r.description].join(" ").toLowerCase().includes(query.trim().toLowerCase()));

  async function play(rec: Replay) {
    setBusy(rec.id);
    setError("");
    try {
      const { url } = await fetchApi<{ url: string }>(`/student/recordings/${encodeURIComponent(rec.id)}/url`);
      setPlayer({ rec, url: mediaSrc(url) });
    } catch {
      setError("Could not open this recording. Refresh to check its availability.");
    } finally { setBusy(""); }
  }

  return <Card className="min-w-0">
    <CardHeader title={<span className="flex items-center gap-2"><Video size={19} className="text-brand" />Recent class recordings</span>}
      subtitle={all.length ? `${all.filter(r => r.completed).length} of ${all.length} watched · Newest first` : undefined} />
    {!all.length ? <p className="text-label text-muted">Recordings will appear here when your trainer publishes a class for your group.</p> : <>
      <div className={classes.length ? "space-y-2 mb-3" : "flex flex-wrap gap-2 mb-3"}>
        <div className="relative flex-1 min-w-48">
          <Search size={16} className="absolute top-2.5 left-3 text-muted" />
          <Input type="search" value={query} aria-label="Search recordings" placeholder="Search by class, topic or trainer"
            className="pl-9" onChange={e => { setQuery(e.target.value); setLimit(3); }} />
        </div>
        <div className="flex gap-2 flex-wrap">
          <Select aria-label="Watch status" value={status} className="max-w-full" onChange={e => { setStatus(e.target.value); setLimit(3); }}>
            <option value="">All statuses</option><option value="started">In progress</option>
            <option value="unwatched">Unwatched</option><option value="watched">Watched</option>
          </Select>
          {classes.length > 0 && <Select aria-label="Filter by module" value={moduleId} className="flex-1 min-w-32 max-w-full"
            onChange={e => { setModuleId(e.target.value); setLimit(3); }}>
            <option value="">All modules</option>
            {modules.filter(m => classes.some(c => c.module === m.id)).map(m => <option key={m.id} value={m.id}>{m.title}</option>)}
          </Select>}
          {(query || status || moduleId) && <Button variant="ghost" onClick={() => {
            setQuery(""); setStatus(""); setModuleId(""); setLimit(3);
          }}>Clear filters</Button>}
        </div>
      </div>
      {error && <p role="alert" className="text-label text-danger">{error}</p>}
      {!visible.length && <p className="text-label text-muted py-3" role="status">No recordings match your search and filters.</p>}
      <ul className="divide-y divide-line">
        {visible.slice(0, limit).map(rec => {
          const position = rec.completed ? 0 : rec.position_seconds || 0;
          return <li className="py-3 space-y-1.5" key={rec.id}>
            <div className="flex items-start justify-between gap-2 flex-wrap">
              <h3 className="text-sm font-semibold">{rec.title}</h3>
              <Badge tone={rec.completed ? "success" : position ? "brand" : "neutral"}>
                {rec.completed ? "Watched" : position ? "In progress" : "Unwatched"}
              </Badge>
            </div>
            {(rec.topic || rec.trainer) && <p className="text-label text-ink-soft">{[rec.topic, rec.trainer].filter(Boolean).join(" · ")}</p>}
            {rec.description && <p className="text-label text-muted">{rec.description}</p>}
            {position > 0 && !!rec.duration_seconds && <ProgressBar value={position * 100 / rec.duration_seconds} label={rec.title} />}
            <div className="flex gap-3 items-center flex-wrap justify-between">
              <p className="text-caption text-muted">{rec.duration_seconds ? recordingDuration(rec.duration_seconds) : "Duration unavailable"} · {replayDate(rec)}</p>
              <Button variant={position ? "primary" : "secondary"} size="sm" disabled={!!busy} onClick={() => void play(rec)}>
                <PlayCircle size={16} />{busy === rec.id ? "Opening…" : rec.completed ? "Watch again" : position ? `Continue watching · ${recordingDuration(position)}` : "Watch Recording"}
              </Button>
            </div>
          </li>;
        })}
      </ul>
      {visible.length > limit && <Button variant="secondary" className="w-full" onClick={() => setLimit(limit + 5)}>Show more recordings</Button>}
    </>}
    {player && <Player {...player} close={() => setPlayer(null)} saved={value => {
      const id = player.rec.id;
      setProgress(prev => ({ ...prev, [id]: {
        completed: value.completed || !!prev[id]?.completed,
        position_seconds: Math.max(value.position_seconds, prev[id]?.position_seconds || 0),
      } }));
    }} />}
  </Card>;
}
