"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Award, BadgeCheck, ChartNoAxesCombined, Eye, FolderKanban, GraduationCap, Pencil, Plus, Share2 } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { RoleGuard } from "@/components/RoleGuard";
import { Button, Card, Field, Input, StatTile } from "@/components/ui";
import { fetchApi } from "@/lib/api";
import { useAuth } from "@/lib/AuthContext";
import { refreshProfilePhoto, useProfilePhoto } from "@/lib/useProfilePhoto";
import { base, label, message, type Portfolio, type Showcase } from "@/components/portfolio/types";
import { Credentials, Dialog, ProjectCard, ProjectDetails, PublicView, WebLink } from "@/components/portfolio/Showcase";
import { Editor, imageTypes, list, saveProject, textArea, upload } from "@/components/portfolio/Editor";

type Panel = "profile" | "preview" | "share" | "new" | "edit" | "view" | "delete";

function Workspace() {
  const {user} = useAuth();
  const photo = useProfilePhoto(user?.id, true);
  const [data,setData] = useState<Portfolio>();
  const [category,setCategory] = useState("");
  const [panel,setPanel] = useState<Panel>();
  const [projectId,setProjectId] = useState("");
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const [selected,setSelected] = useState<string[]>([]);
  const [preview,setPreview] = useState<Showcase>();
  const [previewingSelection,setPreviewingSelection] = useState(false);
  const [copied,setCopied] = useState(false);
  const generation = useRef(0);
  const openedAssignment = useRef(false);
  const load = useCallback(async () => {
    const seq = ++generation.current;
    const result = await fetchApi<Portfolio>(base, {cache:"no-store"});
    if (seq !== generation.current) return;
    setData(result);
    if (!openedAssignment.current) {
      openedAssignment.current = true;
      const team = new URLSearchParams(window.location.search).get("team");
      const project = team && result.projects.find(p => p.team_id === team);
      if (project) { setProjectId(project.id); setPanel("view"); }
    }
  }, []);
  useEffect(() => {
    const refresh = () => { void load().catch(e => setError(message(e))); };
    refresh();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [load]);
  useEffect(() => {
    if (!data?.projects.some(p => p.review_state === "pending")) return;
    const timer = window.setInterval(() => { if (!document.hidden) void load().catch(e => setError(message(e))); }, 20000);
    return () => clearInterval(timer);
  }, [data,load]);
  function open(next?: Panel) {
    setPanel(next);
    setError("");
    setCopied(false);
  }
  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try { await action(); }
    catch (e) { setError(message(e)); }
    finally { setBusy(false); }
  }
  const warning = error && <p role="alert" className="sticky bottom-0 bg-red-50 rounded-tile p-3 text-danger text-label">{error}</p>;
  if (!data) return error ? <Card>{warning}<Button onClick={() => run(load)}>Retry</Button></Card> : <p role="status">Loading portfolio…</p>;
  const {student: s, stats, projects, sharing} = data;
  const project = projects.find(p => p.id === projectId);
  const categories = [...new Set(projects.map(p => p.category))];
  const activeCategory = categories.includes(category) ? category : "";
  const visible = projects.filter(p => !activeCategory || p.category === activeCategory);
  const shared = sharing.token ? sharing.projects.filter(key => projects.some(p => p.id === key)) : projects.map(p => p.id);
  const url = sharing.token ? window.location.origin + "/portfolio/" + sharing.token : "";
  const projectUrl = base + "/projects/" + projectId;
  const ready = project && (!project.assigned || (project.tasks.length > 0 && project.tasks.every(t => t.done)));
  const displayPreview = (keys: string[]) => run(async () => {
    setPreview(await fetchApi<Showcase>(base + "/preview", {method:"POST",body:JSON.stringify({projects:keys})}));
    setPreviewingSelection(panel === "share");
    open("preview");
  });
  const cards = [
    {icon:FolderKanban, title:"Total projects", value:stats.total_projects},
    {icon:BadgeCheck, title:"Trainer verified", value:stats.verified_projects},
    {icon:Award, title:"Skill badges", value:stats.skill_badges},
    {icon:ChartNoAxesCombined, title:"Average project score", value:stats.avg_project_score == null ? "—" : stats.avg_project_score + "%"},
  ];
  return <div className="space-y-4 text-body text-ink">
    {!panel && warning}
    <Card className="flex flex-wrap items-center gap-3 sm:gap-4 border-t-4 border-t-brand p-4 sm:p-5">
      <div className="w-12 h-12 self-start sm:self-center sm:w-20 sm:h-20 shrink-0 rounded-full overflow-hidden bg-blue-50 ring-4 ring-blue-50 grid place-items-center text-xl font-semibold text-brand">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {photo ? <img src={photo} className="w-full h-full object-cover" alt={s.name}/> : s.name.split(" ").slice(0,2).map(part => part[0]).join("")}
      </div>
      <div className="flex-1 min-w-[60%] sm:min-w-64 [overflow-wrap:anywhere]">
        <h2 className="font-semibold text-xl">{s.name}</h2>
        <div className="flex items-center gap-1.5 mt-1 font-medium text-brand"><GraduationCap size={17}/>{s.program || s.branch}</div>
        <p className="text-label text-muted mt-1">{[s.college,s.program && s.branch,s.semester && `Semester ${s.semester}`].filter(Boolean).join(" · ")}</p>
        <p className="mt-2 text-ink-soft whitespace-pre-wrap">{s.bio || "Add a bio and links in Edit Profile."}</p>
        {(s.github || s.linkedin) && <div className="flex gap-4 mt-2"><WebLink url={s.github}>GitHub</WebLink><WebLink url={s.linkedin}>LinkedIn</WebLink></div>}
      </div>
      <div className="flex flex-wrap gap-2 lg:flex-col max-sm:[&>button]:grow">
        <Button variant="secondary" size="sm" onClick={() => open("profile")}><Pencil size={14}/>Edit Profile</Button>
        <Button variant="secondary" size="sm" disabled={busy} onClick={() => displayPreview(shared)}><Eye size={15}/>Portfolio Preview</Button>
        <Button size="sm" onClick={() => {setSelected(sharing.token ? shared : []); open("share");}}><Share2 size={14}/>Share Portfolio</Button>
      </div>
    </Card>
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
      {cards.map(({icon:Icon,title,value}) => <StatTile key={title} tone="brand" className="p-3 sm:p-4" label={<span className="flex gap-2 items-center max-sm:min-h-8"><Icon className="text-brand shrink-0" size={16}/>{title}</span>} value={value}/>)}
    </div>
    <div className="flex flex-wrap gap-3 items-center justify-between pt-1">
      <h2 className="text-lg font-semibold">Projects</h2>
      {categories.length > 1 && <div className="flex flex-wrap gap-1.5 order-last w-full xl:w-auto xl:order-none xl:flex-1">{["",...categories].map(key =>
        <button key={key} aria-pressed={key === activeCategory} className="px-3 py-1.5 rounded-full text-label font-medium text-muted hover:bg-blue-50 aria-pressed:bg-blue-100 aria-pressed:text-brand" onClick={() => setCategory(key)}>{key ? label(key) : "All"}</button>)}</div>}
      <Button onClick={() => {setProjectId("");open("new");}}><Plus size={16}/>Add Project</Button>
    </div>
    <div className="grid md:grid-cols-2 gap-4">{visible.map(p => <ProjectCard key={p.id} project={p} open={() => {setProjectId(p.id); open("view");}}/>)}</div>
    {!projects.length && <Card>Start with a personal project. Your assigned Sprint Board projects will appear here automatically.</Card>}
    <Credentials data={data} own/>
    {panel && <Dialog key={panel} busy={busy} close={() => open(panel === "preview" && previewingSelection ? "share" : undefined)} wide={panel === "preview"} title={({
      profile:"Edit Profile", preview:"Portfolio Preview", share:"Share Portfolio", new:"Add Project", edit:"Edit Project",
      view:project?.title || "Project unavailable", delete:"Delete Project",
    })[panel]}>
      {panel === "profile" && <form className="space-y-4" onSubmit={event => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        void run(async () => {
          const photo = form.get("photo");
          const payload = {bio:form.get("bio"), github:form.get("github"), linkedin:form.get("linkedin"), skills:list(form.get("skills"))};
          await fetchApi(base + "/profile", {method:"PUT",body:JSON.stringify(payload)});
          if (photo instanceof File && photo.size) {
            await upload("/student/profile/photo",photo,"PUT");
            refreshProfilePhoto();
          }
          await load();
          open();
        });
      }}>
        <Field label="Profile photo" hint="PNG, JPEG or WebP up to 2 MB"><input name="photo" type="file" className="w-full" accept={imageTypes}/></Field>
        <Field label="Professional bio"><textarea className={textArea} rows={4} name="bio" defaultValue={s.bio || ""} maxLength={800}/></Field>
        <Field label="GitHub profile"><Input type="url" name="github" placeholder="https://github.com/…" defaultValue={s.github || ""}/></Field>
        <Field label="LinkedIn profile"><Input type="url" name="linkedin" placeholder="https://www.linkedin.com/in/…" defaultValue={s.linkedin || ""}/></Field>
        <Field label="Self-reported skills" hint="Separate skills with commas"><Input name="skills" defaultValue={s.skills.join(", ")}/></Field>
        <Button type="submit" disabled={busy}>Save Profile</Button>
      </form>}
      {(panel === "new" || (panel === "edit" && project)) && <Editor project={panel === "new" ? undefined : project} busy={busy} submit={form => run(async () => {
        const saved = await saveProject(form, panel === "new" ? undefined : project);
        setProjectId(saved.id);
        setCategory("");
        open("view");
        await load();
        if (saved.error) setError("Project saved. Check your images in Edit Project. " + message(saved.error));
      })}/>}
      {panel === "view" && project && <>
        <div className="flex flex-wrap gap-2">
          {(!project.assigned || project.team_id) && <Button variant="secondary" size="sm" onClick={() => open("edit")}><Pencil size={14}/>Edit Project</Button>}
          {!project.assigned && <Button variant="ghost" size="sm" className="text-danger" onClick={() => open("delete")}>Delete Project</Button>}
        </div>
        <ProjectDetails project={project}/>
        {!project.trainer_verified && project.review_state !== "pending" && (ready ?
          <form className="space-y-3" onSubmit={event => {
            event.preventDefault();
            const evidence = new FormData(event.currentTarget).get("evidence");
            void run(async () => {
              await fetchApi(projectUrl + "/submit", {method:"POST",body:JSON.stringify({evidence})});
              await load();
            });
          }}>
            <Field label="Evidence for your trainer" hint="Describe your work and include supporting links or commit references.">
              <textarea name="evidence" required minLength={3} maxLength={4000} className={textArea}/>
            </Field>
            <Button disabled={busy} type="submit">Submit for Verification</Button>
          </form> : <p>Complete your assigned Sprint Board tasks before submitting project evidence.</p>)}
      </>}
      {panel === "delete" && project && <>
        <p>Delete {project.title} and its images from your portfolio? This cannot be undone.</p>
        <div className="flex gap-2">
          <Button variant="secondary" disabled={busy} onClick={() => open("view")}>Cancel</Button>
          <Button variant="danger" disabled={busy} onClick={() => run(async () => {
            await fetchApi(projectUrl,{method:"DELETE"});
            await load();
            open();
          })}>Confirm Delete</Button>
        </div>
      </>}
      {panel === "preview" && preview && <>
        {previewingSelection && <Button variant="secondary" onClick={() => open("share")}>Back to sharing</Button>}
        <PublicView data={preview}/>
      </>}
      {panel === "share" && <>
        {!sharing.allowed ? <p>Public sharing is off. Manage public portfolio consent in <Link href="/student/settings#consent" className="text-brand underline">My Data &amp; Consent</Link>.</p> : <>
          <p>Anyone with the link can see your name, program, bio, professional links, skills, badges, earned certificates and selected projects, including thumbnails and links. Changes appear automatically.</p>
          <p className="text-label text-muted">Check your descriptions and images for private information. Scores, feedback, team names and screenshots stay private.</p>
          <fieldset className="space-y-2"><legend className="font-semibold mb-1">Public projects</legend>
            {projects.map(p => <label className="flex gap-2 items-center" key={p.id}>
              <input type="checkbox" checked={selected.includes(p.id)} onChange={event => setSelected(event.target.checked ? [...selected,p.id] : selected.filter(id => id !== p.id))}/>{p.title}
            </label>)}
            {!projects.length && <p>No projects yet.</p>}
          </fieldset>
          <div className="flex gap-2 flex-wrap">
            <Button variant="secondary" disabled={busy} onClick={() => displayPreview(selected)}>Preview selection</Button>
            <Button disabled={busy} onClick={() => run(async () => {
              await fetchApi(base + "/share",{method:"POST",body:JSON.stringify({projects:selected})});
              setCopied(false);
              await load();
            })}>{url ? "Replace public link" : "Create public link"}</Button>
          </div>
          {url && <div className="border-t border-line pt-3 space-y-3">
            <Field label="Current public link" hint="Replacing the link disables the previous one."><Input readOnly value={url} onFocus={e => e.target.select()}/></Field>
            <div className="flex gap-2 flex-wrap">
              <Button variant="secondary" disabled={busy} onClick={() => run(async () => {await navigator.clipboard.writeText(url);setCopied(true);})}>{copied ? "Copied" : "Copy link"}</Button>
              <Button variant="danger" disabled={busy} onClick={() => run(async () => {
                await fetchApi(base + "/share",{method:"DELETE"});
                await load();
                setSelected([]);
              })}>Revoke link</Button>
            </div>
          </div>}
        </>}
      </>}
      {warning}
    </Dialog>}
  </div>;
}

export default function PortfolioPage() {
  return <RoleGuard allowedRoles={["student"]}><AppShell pageTitle="Student Portfolio"><Workspace/></AppShell></RoleGuard>;
}
