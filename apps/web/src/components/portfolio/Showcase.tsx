"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, Award, BadgeCheck, BookOpen, Boxes, BrainCircuit, CodeXml, Cpu, ExternalLink, FolderGit2, UserRound, UsersRound, X } from "lucide-react";
import { Button, Card } from "@/components/ui";
import { API_BASE, fetchBlob } from "@/lib/api";
import { label, type Project, type ProjectSummary, type Showcase } from "./types";

type Source = { token?: string; trainer?: boolean };
export function Dialog({ title, close, children, busy, wide }: {
  title: string; close: () => void; children: React.ReactNode; busy?: boolean; wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return <dialog ref={ref} aria-labelledby="portfolio-title" onCancel={event => { event.preventDefault(); if (!busy) close(); }}
    className={`m-auto rounded-card shadow-pop bg-white text-body text-ink w-[95vw] max-h-[92dvh] overscroll-contain backdrop:bg-slate-950/45 ${wide ? "max-w-5xl" : "max-w-2xl"}`}>
    <div className="sticky top-0 z-10 bg-white flex items-center justify-between gap-2 border-b border-line px-5 py-3">
      <h2 className="text-lg font-semibold break-words min-w-0" id="portfolio-title">{title}</h2>
      <Button variant="ghost" aria-label="Close" disabled={busy} onClick={close}><X size={18}/></Button>
    </div>
    <div className="p-4 sm:p-5 space-y-4 [overflow-wrap:anywhere]">{children}</div>
  </dialog>;
}

export function ImageAsset({ id, alt, trainer, token, className }: Source & { id: string; alt: string; className: string }) {
  const [image, setImage] = useState<{id: string; src: string}>();
  useEffect(() => {
    if (token) return;
    let active = true;
    let url = "";
    fetchBlob(`/${trainer ? "trainer" : "student"}/portfolio/images/${id}`).then(blob => {
      if (active) {
        url = URL.createObjectURL(blob);
        setImage({id, src: url});
      }
    }).catch(() => { if (active) setImage({id, src:""}); });
    return () => { active = false; if (url) URL.revokeObjectURL(url); };
  }, [id, trainer, token]);
  const src = token ? `${API_BASE}/public/portfolios/${encodeURIComponent(token)}/images/${id}` : image?.id === id ? image.src : undefined;
  if (!src) return <div className={className}>{src === "" && "Image unavailable"}</div>;
  // Protected object URLs must bypass the shared Next image cache.
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt={alt} referrerPolicy="no-referrer" className={className}/>;
}

export function WebLink({ url, children }: {url?: string | null; children: React.ReactNode}) {
  if (!url || !/^https?:\/\//i.test(url)) return null;
  return <a href={url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-label font-semibold text-brand hover:underline">{children}<ArrowUpRight size={13}/></a>;
}

function Stack({ items }: {items: string[]}) {
  return <div className="flex flex-wrap gap-1.5">{items.map((item,i) => <span key={i} className="rounded-tile bg-surface-2 border border-line-soft px-2 py-0.5 text-xs font-medium text-ink-soft">{item}</span>)}</div>;
}

function Resources({ project: p }: { project: ProjectSummary }) {
  return <>
    <WebLink url={p.github_url}><FolderGit2 size={15}/>GitHub Repo</WebLink>
    <WebLink url={p.live_demo_url}><ExternalLink size={14}/>Live Demo</WebLink>
  </>;
}

export function ProjectCard({ project: p, open, token }: { project: ProjectSummary | Project; open?: () => void; token?: string }) {
  const privateData = "id" in p ? p : undefined;
  const team = p.team_size > 1;
  const Icon = ({machine_learning: BrainCircuit, fullstack: CodeXml, iot: Cpu, cloud: Boxes} as Record<string, typeof CodeXml>)[p.category] || FolderGit2;
  return <Card as="article" padded={false} className="flex flex-col overflow-hidden min-w-0 [overflow-wrap:anywhere]">
    {p.thumbnail ? <ImageAsset token={token} id={p.thumbnail} alt={p.title + " thumbnail"} className="w-full h-40 bg-surface-2 object-cover"/> : null}
    <div className="flex flex-col flex-1 gap-3 p-4 sm:p-5">
      <div className="flex items-start gap-3">
        {!p.thumbnail && <span className="rounded-card shrink-0 bg-blue-50 text-brand p-3"><Icon size={25} strokeWidth={1.65}/></span>}
        <div className="flex-1 min-w-0">
          <div className="flex items-center justify-between gap-2 flex-wrap text-xs font-medium text-brand">
            {label(p.category)}<span className="rounded-full bg-blue-50 px-2.5 py-1">{label(p.status)}</span>
          </div>
          <h3 className="text-base font-semibold leading-snug mt-1">{p.title}</h3>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-medium text-muted">
        <span className="inline-flex gap-1.5 items-center">{team ? <UsersRound size={15}/> : <UserRound size={15}/>}{team ? `Team of ${p.team_size}` : "Individual"}</span>
        {p.trainer_verified ? <span className="inline-flex gap-1 items-center text-success"><BadgeCheck size={16}/>Trainer verified</span> :
          <span>{p.assigned && (!privateData || privateData.review_state === "draft") ? "Assigned" : label(privateData?.review_state ?? "draft")}</span>}
        {privateData?.score_percent != null && <span className="ml-auto font-semibold text-ink">Score {privateData.score_percent}%</span>}
      </div>
      <p className={`text-body text-ink-soft leading-relaxed whitespace-pre-line ${open ? "line-clamp-2" : ""}`}>{p.description || privateData?.tagline || "No description provided yet."}</p>
      {p.tech_stack.length > 0 && <Stack items={open && p.tech_stack.length > 5 ? [...p.tech_stack.slice(0,4), "+" + (p.tech_stack.length-4)] : p.tech_stack}/>}
      <div className="flex flex-wrap gap-3 items-center mt-auto border-t border-line-soft pt-3">
        <Resources project={p}/>
        {open && <Button className="ml-auto" size="sm" variant="secondary" onClick={open}>View Project</Button>}
      </div>
    </div>
  </Card>;
}

export function Credentials({ data, own }: {data: Showcase; own?: boolean}) {
  return <div className="grid gap-4 lg:grid-cols-2 [overflow-wrap:anywhere]">
    <Card className="space-y-3">
      <h2 className="font-semibold text-base">Verified Technical Skills</h2>
      <div className="flex flex-wrap gap-2">{data.verified_skills.map((s,i) => <span key={i} className="flex items-center gap-1.5 rounded-tile bg-teal-50 px-2 py-1 text-xs text-teal-800"><BadgeCheck size={15}/>{s.skill_name} · <strong>{s.level}</strong></span>)}
        {!data.verified_skills.length && <p className="text-muted">No verified skills yet.</p>}</div>
      <h3 className="text-label font-semibold">Self-reported skills</h3>
      {data.student.skills.length ? <Stack items={data.student.skills}/> : <p className="text-muted text-label">{own ? "Use Edit Profile to add skills." : "None listed."}</p>}
    </Card>
    <Card className="space-y-3">
      <div className="flex justify-between items-center gap-2"><h2 id="certificates" className="scroll-mt-20 font-semibold text-base">Certificates &amp; badges</h2>
        {own && <Link className="text-brand text-label font-semibold" href="/student/certificates">View certificates</Link>}</div>
      {data.certifications.map((c,i) => <div key={i} className="flex items-center gap-2"><BookOpen className="text-brand flex-none" size={18}/><div className="text-body font-medium"><h3>{c.title}</h3><p className="text-label font-normal text-muted">{[c.issuer,c.issued_on,c.verification,c.expires_on && `${c.expired ? 'Expired' : 'Expires'} ${c.expires_on}`].filter(Boolean).join(" · ")}</p></div></div>)}
      {!data.certifications.length && <p className="text-muted text-label">No certificates earned yet.</p>}
      <div className="flex flex-wrap gap-2">{data.badges.map((b,i) => <span key={i} title={b.earned_on} className="rounded-tile text-xs font-medium bg-blue-50 text-brand px-2 py-1 inline-flex gap-1.5 items-center"><Award size={15}/>{b.name}</span>)}</div>
    </Card>
  </div>;
}

export function PublicView({ data, token }: {data: Showcase; token?: string}) {
  const { student: s } = data;
  return <div className="space-y-4 text-body [overflow-wrap:anywhere]">
    <Card className="space-y-2 border-t-4 border-t-brand">
      <h1 className="text-2xl font-semibold">{s.name}</h1>
      <p className="font-medium text-brand">{s.program}</p>
      <p className="text-ink-soft whitespace-pre-wrap">{s.bio}</p>
      <div className="flex gap-3"><WebLink url={s.github}>GitHub</WebLink><WebLink url={s.linkedin}>LinkedIn</WebLink></div>
    </Card>
    <div className="grid md:grid-cols-2 gap-4">{data.projects.map((p,i) => <ProjectCard project={p} key={i} token={token}/>)}</div>
    <Credentials data={data}/>
  </div>;
}

export function ProjectDetails({ project: p, trainer }: {project: Project; trainer?: boolean}) {
  return <>
    <div className="flex gap-3 flex-wrap items-center text-label font-medium text-muted">
      {label(p.category)} · {label(p.status)} · {p.team_size > 1 ? `${p.team_name || "Team"} (${p.team_size})` : "Individual"}
      {p.team_size === 1 && p.team_name && p.assigned && <span>{p.team_name}</span>}
      {p.team_id && <Link className="text-brand" href={`/student/projects/${p.team_id}/board`}>Sprint Board</Link>}
    </div>
    {p.thumbnail && <ImageAsset id={p.thumbnail} trainer={trainer} alt="Project thumbnail" className="w-full max-h-60 object-contain rounded-tile bg-surface-2"/>}
    {p.tagline && p.tagline !== p.title && p.tagline !== p.description && <p className="font-medium text-brand">{p.tagline}</p>}
    <p className="whitespace-pre-wrap leading-relaxed">{p.description || "No description provided yet."}</p>
    <Stack items={p.tech_stack}/>
    <div className="flex flex-wrap gap-4"><Resources project={p}/><WebLink url={p.documentation_url}>Documentation</WebLink></div>
    {[["Problem statement",p.problem],["Solution",p.solution],["Architecture",p.architecture],["Team members",p.members.join(", ")],["Individual contribution",p.role_description]].map(([key,text]) => text && <section key={key}><h3 className="font-semibold mb-1">{key}</h3><p className="text-ink-soft whitespace-pre-wrap">{text}</p></section>)}
    {!!p.screenshots.length && <section className="space-y-2"><h3 className="font-semibold">Screenshots</h3>
      {p.screenshots.map((id,i) => <ImageAsset key={id} id={id} alt={`Screenshot ${i+1}`} trainer={trainer} className="max-w-full mx-auto rounded-tile border border-line"/>)}</section>}
    {!!p.tasks.length && <section className="space-y-2"><h3 className="font-semibold">Sprint Board evidence</h3>
      {p.tasks.map((task,i) => <div key={i} className="text-label"><strong>{task.title}</strong> · {task.done ? "Done" : "Open"}
        {task.submissions.map((sub,j) => <p key={j} className="whitespace-pre-wrap">{[sub.note,sub.feedback].filter(Boolean).join(" · ")}</p>)}</div>)}</section>}
    <section className="bg-blue-50 p-4 rounded-tile space-y-1">
      <h3 className="font-semibold">Trainer evaluation {p.score_percent != null && `· ${p.score_percent}%`}</h3>
      <p>{p.assigned && p.review_state === "draft" ? "Awaiting evidence" : label(p.review_state)}{p.trainer_name && ` · ${p.trainer_name}`}</p>
      <p className="whitespace-pre-wrap">{p.trainer_feedback}</p>
    </section>
    <section className="space-y-2"><h3 className="font-semibold">Verification history</h3>
      {!p.history.length && <p className="text-muted">No submissions yet.</p>}
      {p.history.slice().reverse().map((h,i) => <div key={i} className="border-l-2 border-blue-200 pl-3 text-label space-y-1">
        <p><strong>{label(h.action)}{h.score != null && ` · ${h.score}%`}</strong> · {h.actor} {h.at && ` · ${new Date(h.at).toLocaleString("en-IN")}`}</p>
        <p className="text-ink-soft whitespace-pre-wrap">{h.feedback || h.evidence}</p>
      </div>)}
    </section>
  </>;
}
