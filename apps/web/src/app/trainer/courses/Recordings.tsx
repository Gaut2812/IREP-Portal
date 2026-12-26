import { useState } from "react";
import { Eye, Pencil, Video } from "lucide-react";
import { Badge, Button, EmptyState, Field, Input } from "@/components/ui";
import { Dialog } from "@/components/portfolio/Showcase";
import { fetchApi, mediaSrc } from "@/lib/api";
import { recordingDuration, recordingStatus, sessionDate } from "@/lib/syllabus";
import { area, card, message, type PanelProps, type Replay } from "./model";

const base = (rec:Replay) => "/trainer/class-recordings/"+encodeURIComponent(rec.id);

export function Recordings({group,data,refresh}:PanelProps) {
  const [dialog,setDialog] = useState<{action:"edit"|"publish"|"preview"; rec:Replay; url?:string}>();
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const [notice,setNotice] = useState("");
  const [query,setQuery] = useState("");
  const [limit,setLimit] = useState(10);
  const rows = data.recordings.filter(r=>[r.title,r.module,r.topic].join(" ").toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a,b)=>(b.session_date||"").localeCompare(a.session_date||""));
  const provider = data.provider==="openvidu" ? "OpenVidu" : data.provider==="livekit" ? "LiveKit" : data.provider==="teams" ? "Microsoft Teams" : "The class provider";
  function close() { setDialog(undefined); setError(""); }
  async function preview(rec:Replay) {
    setBusy(true); setError(""); setNotice("");
    try {
      const {url} = await fetchApi<{url:string}>(base(rec)+"/preview");
      setDialog({action:"preview",rec,url:mediaSrc(url)});
    } catch(e) { setError(message(e)); } finally {setBusy(false);}
  }
  async function save(form:FormData) {
    if (!dialog || busy) return;
    const {rec,action} = dialog;
    const edit = action==="edit";
    const title = edit ? String(form.get("title")).trim() : rec.title;
    if (!title) return setError("Enter a recording title.");
    setBusy(true); setError(""); setNotice("");
    try {
      await fetchApi(base(rec),{method:"PATCH",body:JSON.stringify({
        batch_id:group,title,description:edit ? form.get("description") : rec.description || "",
        ...(edit ? {} : {publish:!rec.published}),
      })});
      setNotice(edit?"Recording details saved.":rec.published?"Recording unpublished.":"Recording published to My Courses.");
      close(); refresh();
    } catch(e) {setError(message(e));} finally {setBusy(false);}
  }
  return <section className={card}>
    <div className="flex flex-wrap justify-between gap-3 items-center p-4">
      <div className="max-w-xl">
        <h2 className="font-semibold text-heading">Class Recordings</h2>
        <p className="text-muted text-label">{data.automatic_recording ?
          "OpenVidu processes recordings after class. Preview a ready recording before publishing it to My Courses." :
          data.program_id ? provider+" · Automatic recording is off for this group." : "Class replays for "+data.group}</p>
      </div>
      {data.recordings.length>0 && <Input type="search" className="sm:max-w-64" aria-label="Search recordings" placeholder="Search recordings or topics" value={query} onChange={e=>{setQuery(e.target.value);setLimit(10);}}/>}
    </div>
    {notice && <p className="px-4 pb-3 text-success" role="status">{notice}</p>}
    {!dialog && error && <p role="alert" className="px-4 text-danger">{error}</p>}
    {rows.length===0 && <EmptyState icon={<Video size={26}/>} title={query?"No matching recordings":"No class recordings yet"}
      hint={query?"Try another topic or title.":"Recordings from your learning group will appear here when available."}/>}
    {rows.slice(0,limit).map(r=><article key={r.id} className="p-4 border-t border-line flex flex-wrap gap-4 items-center justify-between">
      <div className="flex items-start gap-3 min-w-0">
        <span className="rounded-tile p-3 bg-brand-soft text-brand hidden sm:block"><Video size={22}/></span>
        <div className="space-y-1 min-w-0">
          <h3 className="font-semibold text-heading">{r.title}</h3>
          <p className="text-label text-ink-soft">{[data.group,r.module,r.topic].filter(Boolean).join(" · ")}</p>
          {r.description && <p className="text-label text-muted whitespace-pre-wrap">{r.description}</p>}
          <div className="flex flex-wrap gap-2 items-center text-caption text-muted">
            <span>{r.session_date ? (r.session_date.includes("T") ? sessionDate(r.session_date) : r.session_date) : "Date unavailable"} · {r.duration_seconds ? recordingDuration(r.duration_seconds):"Duration unavailable"}</span>
            <Badge tone={r.status==="failed"?"danger":"neutral"}>{r.status==="ready"?"Ready":recordingStatus[r.status]||r.status}</Badge>
            <Badge tone={r.published?"success":"warning"}>{r.published?"Published":"Draft"}</Badge>
          </div>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        {r.status==="ready" && <Button size="sm" variant="secondary" disabled={busy} onClick={()=>preview(r)}><Eye size={15}/>Preview</Button>}
        <Button size="sm" variant="secondary" disabled={busy} onClick={()=>{close();setDialog({action:"edit",rec:r});}}><Pencil size={15}/>Edit details</Button>
        {r.status==="ready" && <Button size="sm" variant={r.published?"secondary":"primary"} disabled={busy} onClick={()=>{close();setDialog({action:"publish",rec:r});}}>{r.published?"Unpublish":"Publish"}</Button>}
      </div>
    </article>)}
    {rows.length>limit && <div className="p-3 border-t border-line"><Button variant="secondary" className="w-full" onClick={()=>setLimit(n=>n+10)}>Show more recordings</Button></div>}
    {dialog && <Dialog close={close} busy={busy} wide={dialog.action==="preview"}
      title={dialog.action==="preview"?dialog.rec.title:dialog.action==="edit"?"Edit recording":dialog.rec.published?"Unpublish recording":"Publish recording"}>
      {dialog.action==="preview" ? <>
        <video className="w-full max-h-[66dvh] bg-ink" src={dialog.url} controls playsInline onError={()=>setError("The provider could not play this recording. Please try again.")}/>
        {error && <p role="alert" className="text-danger">{error}</p>}
      </> : <form className="space-y-4" onSubmit={e=>{e.preventDefault();void save(new FormData(e.currentTarget));}}>
        {dialog.action==="edit" ? <>
          <Field label="Recording title"><Input name="title" required maxLength={255} defaultValue={dialog.rec.title}/></Field>
          <Field label="Description"><textarea className={area} name="description" maxLength={3000} rows={4} defaultValue={dialog.rec.description||""}/></Field>
        </> : <p>{dialog.rec.published?"Hide":"Show"} <strong>{dialog.rec.title}</strong> in My Courses for {data.group}?</p>}
        {error && <p role="alert" className="text-danger">{error}</p>}
        <div className="flex justify-end gap-2"><Button variant="secondary" disabled={busy} onClick={close}>Cancel</Button>
          <Button disabled={busy} type="submit">{dialog.action==="edit"?"Save details":dialog.rec.published?"Unpublish":"Publish"}</Button></div>
      </form>}
    </Dialog>}
  </section>;
}
