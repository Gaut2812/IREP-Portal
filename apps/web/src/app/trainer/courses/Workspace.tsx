"use client";

import { useEffect, useState } from "react";
import { BookOpen, BookOpenCheck, CheckCircle2, Layers, Library, ListChecks, RefreshCw, Users, Video } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { RoleGuard } from "@/components/RoleGuard";
import { Button, EmptyState, ProgressBar, Select } from "@/components/ui";
import { fetchApi } from "@/lib/api";
import { SyllabusPanel } from "./SyllabusPanel";
import { Recordings } from "./Recordings";
import { ContentLibrary } from "./ContentLibrary";
import { card, endpoint, message, type Curriculum, type Tab } from "./model";

type Group = {id: string; name: string; program_id: string | null};
const tabs = [["syllabus","Program Syllabus",BookOpen], ["recordings","Class Recordings",Video], ["library","Content Library",Library]] as const;

function Overview({data}: {data: Curriculum}) {
  const {summary} = data;
  const metrics = [
    ["Modules",summary.modules,Layers], ["Total topics",summary.topics,ListChecks],
    ["Completed topics",summary.completed,CheckCircle2], ["Published recordings",summary.published,Video],
  ] as const;
  return <section className={card} aria-label="Program overview">
    <div className="grid items-center gap-4 px-4 py-4 sm:px-5 md:grid-cols-[1fr_minmax(14rem,32%)]">
      <div className="min-w-0">
        <p className="text-caption text-brand font-semibold">Training program</p>
        <h2 className="text-lg font-semibold mt-0.5">{data.program || "No program linked"}</h2>
        <p className="flex items-center gap-2 text-label text-ink-soft mt-1"><Users size={16} className="shrink-0 text-muted"/>
          {data.trainers.length > 1 ? "Trainers" : "Trainer"} · {data.trainers.join(", ") || "Assignment unavailable"}</p>
      </div>
      <div className="space-y-2">
        <div className="flex items-center justify-between font-medium"><span>Teaching completion</span><strong className="text-brand text-heading">{summary.percent}%</strong></div>
        <ProgressBar value={summary.percent} label="Teaching completion"/>
      </div>
    </div>
    <dl className="grid grid-cols-2 lg:grid-cols-4 gap-3 border-t border-line p-4 sm:px-5">
      {metrics.map(([label,value,Icon]) => <div key={label} className="flex items-center gap-2.5">
        <span className="hidden sm:block bg-brand-soft text-brand rounded-tile p-2"><Icon size={19}/></span>
        <div className="flex flex-col-reverse"><dt className="text-caption text-muted">{label}</dt><dd className="text-lg font-semibold tabular-nums">{value}</dd></div>
      </div>)}
    </dl>
  </section>;
}

function GroupWorkspace({group,tab,select}: {group:string; tab:Tab; select:(t:Tab)=>void}) {
  const [data, setData] = useState<Curriculum>();
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState("");
  const refresh = () => setRevision(n => n + 1);
  useEffect(() => {
    let active = true;
    fetchApi<Curriculum>(endpoint(group)).then(result => {
      if (active) { setData(result); setError(""); }
    }).catch(e => { if (active) setError(message(e)); });
    return () => { active = false; };
  }, [group,revision]);

  if (error) return <div role="alert" className={card+" p-4 text-danger"}>{error} <Button variant="secondary" onClick={refresh}>Retry</Button></div>;
  if (!data) return <p role="status" className="text-muted">Loading curriculum…</p>;
  const props = {group,data,refresh};
  return <>
    <Overview data={data}/>
    <div className={card+" flex items-center p-1 gap-1"}>
      <div role="tablist" aria-label="Course tools" className="grid grid-cols-3 min-w-0 flex-1 sm:flex gap-1">
        {tabs.map(([id,label,Icon]) => <button key={id} role="tab" aria-selected={tab===id} aria-controls="course-panel"
          className={"flex items-center justify-center gap-2 text-caption sm:text-label px-1 sm:px-4 py-2 rounded-tile font-semibold "+(tab===id ? "bg-brand text-white":"text-ink-soft hover:bg-brand-soft")}
          onClick={() => select(id)}><Icon size={16} className="hidden md:block"/>{label}</button>)}
      </div>
      <Button variant="ghost" size="sm" aria-label="Refresh courses" title="Refresh courses" onClick={refresh}><RefreshCw size={16}/></Button>
    </div>
    <div role="tabpanel" id="course-panel" aria-label={tabs.find(t=>t[0]===tab)?.[1]}>
      {tab==="syllabus" && (data.program_id ? <SyllabusPanel {...props}/> :
        <div className={card}><EmptyState icon={<BookOpenCheck/>} title="No program linked to this group" hint="An IREP admin can link a training program. You can still manage group resources and recordings."/></div>)}
      {tab==="recordings" && <Recordings {...props}/>}
      {tab==="library" && <ContentLibrary key={revision} {...props}/>}
    </div>
  </>;
}

export function CoursesWorkspace({initialTab="syllabus"}:{initialTab?:Tab}) {
  const [tab,setTab] = useState<Tab>(initialTab);
  const [groups,setGroups] = useState<Group[]>();
  const [group,setGroup] = useState("");
  const [error,setError] = useState("");
  useEffect(() => {
    let active = true;
    const query = new URLSearchParams(window.location.search);
    fetchApi<{batches: Group[]}>("/trainer/batches").then(({batches}) => {
      if (!active) return;
      setGroups(batches);
      setGroup((batches.find(b=>b.id===query.get("batch")) || batches.find(b=>b.program_id) || batches[0])?.id || "");
      setTab(tabs.find(([id])=>id===query.get("tab"))?.[0] || initialTab);
    }).catch(e => { if (active) setError(message(e)); });
    return () => { active = false; };
  }, [initialTab]);
  function choose(batch:string, next:Tab) {
    setTab(next);
    setGroup(batch);
    window.history.replaceState(null, "", "?"+new URLSearchParams({batch,tab:next}));
  }
  return <RoleGuard allowedRoles={["trainer"]}><AppShell pageTitle="Courses">
    <div className="space-y-3 text-body text-ink">
      {error ? <p role="alert" className="text-danger">{error}</p> : !groups ? <p role="status">Loading learning groups…</p> :
        !group ? <div className={card}><EmptyState title="No assigned learning groups" hint="Your courses will appear here when an IREP admin assigns you to a group."/></div> :
        <>
          <div className="flex flex-wrap gap-2 justify-between items-center">
            <h2 className="text-heading font-semibold flex items-center gap-2"><BookOpenCheck className="text-brand" size={20}/>Curriculum</h2>
            <label className="flex flex-wrap gap-2 items-center min-w-0 text-label font-medium">Learning group
              <Select aria-label="Learning group" className="min-w-0 max-w-full sm:max-w-sm" value={group} onChange={e=>choose(e.target.value,tab)}>
                {groups.map(g=><option key={g.id} value={g.id}>{g.name}</option>)}
              </Select>
            </label>
          </div>
          <GroupWorkspace key={group} group={group} tab={tab} select={next=>choose(group,next)}/>
        </>}
    </div>
  </AppShell></RoleGuard>;
}
