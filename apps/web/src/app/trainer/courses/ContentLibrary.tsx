import { useEffect, useState } from "react";
import { BookOpen, Download, Eye, Pencil, Plus, Trash2 } from "lucide-react";
import { Button, Badge, Field, Input, Select, EmptyState } from "@/components/ui";
import { Dialog } from "@/components/portfolio/Showcase";
import { fetchApi } from "@/lib/api";
import { area, card, message, type PanelProps } from "./model";

type Course = {id:string; title:string; description:string; created_at:string; topic_id:string|null; batch_id:string; status:string; skill_key:string; lessons:number};
type Lesson = {id:string; title:string; body:string; duration_min:number; position:number};
type Detail = Course & {items:Lesson[]; progress:{id:string;name:string;completed:number}[]};
type Library = {courses:Course[]; skills:{key:string;label:string}[]};
type Action = "Create course"|"Edit course"|"Add lesson"|"Edit lesson"|"Delete lesson"|"Delete draft"|"Publish course"|"Preview";
type Modal = {action:Action; course?:Course; lesson?:Lesson};
const base = "/trainer/courses";
const path = (course:Course) => base+"/"+encodeURIComponent(course.id);

function download(detail:Detail) {
  const lines = [detail.title,detail.description,...detail.items.map(l=>`${l.position}. ${l.title} (${l.duration_min} min)\n${l.body}`)];
  const url = URL.createObjectURL(new Blob([lines.join("\n\n")],{type:"text/plain;charset=utf-8"}));
  const a=document.createElement("a");
  a.href=url; a.download=detail.title.replace(/[^a-z0-9 -]/gi,"_")+".txt"; a.click();
  setTimeout(()=>URL.revokeObjectURL(url),2000);
}

export function ContentLibrary({group,data}:PanelProps) {
  const [library,setLibrary]=useState<Library>();
  const [detail,setDetail]=useState<Detail>();
  const [dialog,setDialog]=useState<Modal>();
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [busy,setBusy]=useState(false);
  const topics=data.modules.flatMap(m=>m.topics.map(t=>({id:t.id,name:m.title+" · "+t.title})));
  const courses=library?.courses.filter(c=>c.batch_id===group);
  useEffect(()=>{
    let active=true;
    fetchApi<Library>(base).then(d=>{if(active)setLibrary(d);}).catch(e=>{if(active)setError(message(e));});
    return ()=>{active=false;};
  },[]);
  function open(next?:Modal){setDialog(next);setError("");setNotice("");}
  async function inspect(course:Course, mode:"preview"|"download") {
    setBusy(true);open();
    try {
      const resource=await fetchApi<Detail>(path(course));
      if (mode==="download") download(resource);
      else {setDetail(resource);open({action:"Preview",course:resource});}
    } catch(e){setError(message(e));} finally{setBusy(false);}
  }
  async function submit(form:FormData) {
    if(!dialog || busy)return;
    const {course,action,lesson}=dialog;
    setBusy(true);setError("");
    try {
      const field=(key:string)=>String(form.get(key)||"").trim();
      let id=course?.id;
      let result="";
      const method=action.startsWith("Edit")?"PATCH":action.startsWith("Delete")?"DELETE":"POST";
      if(action==="Create course" || action==="Edit course"){
        const row=await fetchApi<Course>(course?path(course):base,{method,body:JSON.stringify({
          title:field("title"),description:field("description"),batch_id:group,skill_key:field("skill_key"),topic_id:field("topic_id")||null,
        })});
        id=row.id;result=course?"Course updated.":"Draft created.";
      } else if(course && action.endsWith("lesson")) {
        await fetchApi(path(course)+"/lessons"+(lesson?"/"+encodeURIComponent(lesson.id):""),{method,
          body:method==="DELETE"?undefined:JSON.stringify({title:field("title"),body:field("body"),duration_min:Number(field("duration_min"))})});
        result=method==="DELETE"?"Lesson deleted.":lesson?"Lesson updated.":"Lesson added.";
      } else if(course && action==="Publish course") {
        await fetchApi(path(course)+"/publish",{method}); result="Course published.";
      } else if(course && action==="Delete draft") {
        await fetchApi(path(course),{method}); id=undefined; result="Draft deleted.";
      }
      setDialog(undefined);setNotice(result);
      setLibrary(await fetchApi<Library>(base));
      if (id) {
        const updated=await fetchApi<Detail>(base+"/"+encodeURIComponent(id));
        setDetail(updated); setDialog({action:"Preview",course:updated});
      }
    } catch(e){setError(message(e));} finally{setBusy(false);}
  }
  const {action,course,lesson}=dialog||{};
  const draft=detail?.status==="draft";
  const feedback=<>{error && <p role="alert" className="text-danger">{error}</p>}{notice && <p role="status" className="text-success">{notice}</p>}</>;
  return <section className="space-y-3">
    <div className={card+" p-4 flex flex-wrap items-center justify-between gap-3"}>
      <div><h2 className="font-semibold text-heading">Content Library</h2>
        <p className="text-label text-muted">Your courses for {data.group}. Published lessons appear in My Courses.</p></div>
      <Button disabled={!library||busy} onClick={()=>open({action:"Create course"})}><Plus size={16}/>Create course</Button>
    </div>
    {!dialog && feedback}
    {!courses && !error && <p role="status">Loading resources…</p>}
    {courses?.length===0 && <div className={card}><EmptyState title="No resources in this group" hint="Create a draft course to add lessons and link a syllabus topic."/></div>}
    <div className="grid gap-3 xl:grid-cols-2">
      {courses?.map(c=><article key={c.id} className={card+" p-4 space-y-3"}>
        <div className="flex flex-wrap gap-2 items-center justify-between">
          <span className="flex gap-2 text-caption text-muted items-center"><BookOpen size={16} className="text-brand"/>Course · {c.lessons} lessons · Added {new Date(c.created_at+"Z").toLocaleDateString("en-GB")}</span>
          <Badge tone={c.status==="published"?"success":"neutral"}>{c.status==="published"?"Published to group":"Private draft"}</Badge>
        </div>
        <div><h3 className="text-heading font-semibold">{c.title}</h3>
          <p className="text-label text-brand">{topics.find(t=>t.id===c.topic_id)?.name||"General course"}</p></div>
        <p className="text-ink-soft line-clamp-3">{c.description}</p>
        <div className="flex gap-2 flex-wrap">
          <Button size="sm" variant="secondary" disabled={busy} onClick={()=>inspect(c,"preview")}><Eye size={15}/>Preview</Button>
          <Button size="sm" variant="secondary" disabled={busy} onClick={()=>inspect(c,"download")}><Download size={15}/>Download</Button>
          {c.status==="draft" && <>
            <Button size="sm" variant="ghost" disabled={busy} onClick={()=>open({action:"Edit course",course:c})}><Pencil size={15}/>Edit</Button>
            <Button size="sm" variant="ghost" className="text-danger" disabled={busy} onClick={()=>open({action:"Delete draft",course:c})}><Trash2 size={15}/>Delete</Button>
          </>}
        </div>
      </article>)}
    </div>
    {dialog && <Dialog title={action==="Preview"?detail!.title:dialog.action} busy={busy} close={()=>open()}>
      {feedback}
      {action==="Preview" && detail ? <>
        <p className="whitespace-pre-wrap">{detail.description}</p>
        <div className="flex flex-wrap items-center gap-2">
          {draft && <><Button onClick={()=>open({action:"Add lesson",course:detail})}>Add lesson</Button>
            <Button variant="secondary" disabled={!detail.items.length} onClick={()=>open({action:"Publish course",course:detail})}>Publish course</Button></>}
          <Button variant="secondary" onClick={()=>download(detail)}>Download text</Button>
        </div>
        {detail.items.map(l=><article key={l.id} className="space-y-2 py-3 border-t border-line">
          <h3 className="font-semibold">{l.position}. {l.title} · {l.duration_min} min</h3>
          <p className="whitespace-pre-wrap">{l.body}</p>
          {draft && <div className="flex gap-2">
            <Button size="sm" variant="secondary" onClick={()=>open({action:"Edit lesson",course:detail,lesson:l})}>Edit lesson</Button>
            <Button size="sm" variant="ghost" className="text-danger" onClick={()=>open({action:"Delete lesson",course:detail,lesson:l})}>Delete lesson</Button>
          </div>}
        </article>)}
        {!draft && <section className="space-y-2 border-t border-line py-3"><h3 className="font-semibold">Student progress</h3>
          {detail.progress.map(s=><p key={s.id} className="flex justify-between"><span>{s.name}</span>{s.completed} / {detail.lessons} lessons</p>)}
          {!detail.progress.length && <p>No active students in this group.</p>}
        </section>}
      </> : <form className="space-y-4" onSubmit={e=>{e.preventDefault(); void submit(new FormData(e.currentTarget));}}>
        <p className="text-muted">{data.group}</p>
        {action==="Create course" || action==="Edit course" ? <>
          <Field label="Course title"><Input name="title" required minLength={2} maxLength={255} defaultValue={course?.title}/></Field>
          <Field label="Description"><textarea className={area} name="description" rows={3} required maxLength={5000} defaultValue={course?.description}/></Field>
          <Field label="Skill"><Select name="skill_key" className="w-full" required defaultValue={course?.skill_key||""}>
            <option value="">Select skill</option>{library?.skills.map(s=><option key={s.key} value={s.key}>{s.label}</option>)}
          </Select></Field>
          {topics.length>0 && <Field label="Syllabus topic (optional)"><Select name="topic_id" className="w-full" defaultValue={course?.topic_id||""}>
            <option value="">General course</option>{topics.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}
          </Select></Field>}
        </> : action==="Add lesson" || action==="Edit lesson" ? <>
          <Field label="Lesson title"><Input name="title" required minLength={2} maxLength={255} defaultValue={lesson?.title}/></Field>
          <Field label="Lesson content"><textarea className={area} name="body" required maxLength={20000} rows={6} defaultValue={lesson?.body}/></Field>
          <Field label="Duration (minutes)"><Input name="duration_min" type="number" min={1} max={180} required defaultValue={lesson?.duration_min||20}/></Field>
        </> : <p>{action==="Publish course" ? "Publishing locks this course and makes it visible to students in this group." :
          `Permanently delete “${lesson?.title || course?.title}”${lesson?"":" and all its draft lessons"}?`}</p>}
        <div className="flex gap-2 justify-end">
          <Button variant="secondary" disabled={busy} onClick={()=>open()}>Cancel</Button>
          <Button type="submit" disabled={busy} variant={action?.startsWith("Delete")?"danger":"primary"}>{action==="Create course"?"Create draft":action?.startsWith("Edit")?"Save changes":action}</Button>
        </div>
      </form>}
    </Dialog>}
  </section>;
}
