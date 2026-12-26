"use client";

import React from "react";
import { Button, Field, Input, Select } from "@/components/ui";
import { fetchApi } from "@/lib/api";
import { ImageAsset } from "./Showcase";
import { base, label, type Project } from "./types";

export const textArea = "w-full rounded-tile border border-line p-2 text-body text-ink focus:outline-brand";
export const imageTypes = "image/jpeg,image/png,image/webp";
export function list(value: FormDataEntryValue | null) {
  return [...new Set(String(value || "").split(",").map(word => word.trim()).filter(Boolean))];
}
export async function upload(url: string, file: File, method = "POST") {
  const body = new FormData();
  body.append("file", file);
  return fetchApi(url, {method, body});
}
export async function saveProject(form: FormData, project?: Project) {
  const files = ["thumbnail","screenshot"].flatMap(kind => form.getAll(kind)
    .filter((file): file is File => file instanceof File && file.size > 0).map(file => ({kind,file})));
  if (files.some(({file}) => file.size > 2 * 1024 * 1024)) throw Error("Choose images up to 2 MB each.");
  const remove = form.getAll("remove");
  if ((project?.screenshots.filter(id => !remove.includes(id)).length ?? 0) + files.filter(f => f.kind === "screenshot").length > 6)
    throw Error("You can add up to six screenshots.");
  const payload: Record<string,unknown> = {};
  for (const [key, value] of form.entries()) {
    if (key === "remove" || value instanceof File) continue;
    const next = ["members","tech_stack"].includes(key) ? list(value) : key === "team_size" ? Number(value) : value || null;
    const previous = project?.[key as keyof Project];
    if (!project || JSON.stringify(previous || null) !== JSON.stringify(next)) payload[key] = next;
  }
  if (Boolean(project?.is_featured) !== form.has("is_featured")) payload.is_featured = form.has("is_featured");
  let id = project?.id;
  if (id) {
    if (Object.keys(payload).length) await fetchApi(base + "/projects/" + id, {method:"PUT", body:JSON.stringify(payload)});
  } else {
    const result = await fetchApi<{project: Project}>(base + "/projects", {method:"POST", body:JSON.stringify(payload)});
    id = result.project.id;
  }
  try {
    for (const key of remove) await fetchApi(base + "/images/" + key, {method:"DELETE"});
    for (const {kind,file} of files) await upload(`${base}/projects/${id}/images?kind=${kind}`, file);
    return {id};
  } catch (error) {
    // Keep the saved project open so retrying an upload cannot create another project.
    return {id, error};
  }
}

export function Editor({ project: p, busy, submit }: {project?: Project; busy: boolean; submit: (data: FormData) => void}) {
  const statuses = ["planned","in_progress","review","completed","deployed"];
  const categories = ["fullstack","machine_learning","iot","cloud","mobile","data_science","cybersecurity","capstone","other"];
  return <form onSubmit={e => {e.preventDefault(); submit(new FormData(e.currentTarget));}} className="space-y-4">
    {p && p.review_state !== "draft" && <p className="text-amber-900 rounded-tile bg-amber-50 p-3">Changes to project content or images require a new review. Earlier decisions stay in the history.</p>}
    {p?.assigned ? <p className="font-medium">{p.title} · Sprint Board</p> :
      <Field label="Project title"><Input name="title" required maxLength={128} placeholder="e.g. Smart City Traffic Optimizer" defaultValue={p?.title}/></Field>}
    <div className="grid sm:grid-cols-2 gap-3">
      <Field label="Category"><Select className="w-full" name="category" defaultValue={p?.category || "other"}>
        {[...new Set([...categories,p?.category || "other"])].map(key => <option key={key} value={key}>{label(key)}</option>)}
      </Select></Field>
      {!p?.assigned && <Field label="Project status"><Select className="w-full" name="status" defaultValue={p?.status || "in_progress"}>
        {statuses.map(key => <option key={key} value={key}>{label(key)}</option>)}
      </Select></Field>}
    </div>
    <Field label="Description"><textarea required className={textArea} name="description" rows={3} maxLength={10000} defaultValue={p?.description}/></Field>
    <Field label="Technology stack" hint="Separate technologies with commas"><Input name="tech_stack" defaultValue={p?.tech_stack.join(", ")}/></Field>
    {!p?.assigned && <>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Team size, including you"><Input type="number" min={1} max={100} required name="team_size" defaultValue={p?.team_size || 1}/></Field>
        <Field label="Team name"><Input name="team_name" maxLength={64} defaultValue={p?.team_name}/></Field>
      </div>
      <Field label="Team members" hint="Separate names with commas"><Input name="members" defaultValue={p?.members.join(", ")}/></Field>
    </>}
    <Field label="Your contribution"><textarea className={textArea} name="role_description" maxLength={4000} defaultValue={p?.role_description || ""}/></Field>
    <div className="grid gap-3 sm:grid-cols-2">
      {(["github_url","live_demo_url","documentation_url"] as const).map((key,i) => <Field key={key} label={["GitHub repository","Live demo","Documentation"][i]}>
        <Input name={key} type="url" placeholder="https://" maxLength={255} defaultValue={p?.[key] ?? ""}/>
      </Field>)}
    </div>
    <details className="rounded-tile border border-line p-3 space-y-3" open={!!(p?.problem || p?.solution || p?.architecture)}>
      <summary className="cursor-pointer font-semibold text-brand">Problem, solution &amp; architecture</summary>
      {(["problem","solution","architecture"] as const).map(key => <Field label={key === "problem" ? "Problem statement" : label(key)} key={key}>
        <textarea name={key} className={textArea} maxLength={4000} defaultValue={p?.[key] || ""}/>
      </Field>)}
    </details>
    <div className="space-y-3 p-3 bg-surface-2 rounded-tile">
      <p className="font-medium">Project images</p>
      <p className="text-xs text-muted">PNG, JPEG or WebP up to 2 MB each. Choose a new thumbnail to replace the current one.</p>
      {p && <div className="flex gap-3 flex-wrap">{[p.thumbnail,...p.screenshots].map(id => id && <label key={id} className="text-xs">
        <ImageAsset id={id} alt={id === p.thumbnail ? "Thumbnail" : "Screenshot"} className="h-16 w-24 object-cover rounded mb-1"/>
        <input type="checkbox" name="remove" value={id}/> Remove {id === p.thumbnail ? "thumbnail" : "screenshot"}
      </label>)}</div>}
      <div className="grid sm:grid-cols-2 gap-3">
        <Field label="Project thumbnail"><input name="thumbnail" type="file" accept={imageTypes} className="w-full text-xs"/></Field>
        <Field label="Screenshots (up to six)"><input name="screenshot" type="file" multiple accept={imageTypes} className="w-full text-xs"/></Field>
      </div>
    </div>
    <details className="space-y-2"><summary className="text-brand font-medium cursor-pointer">Tagline &amp; family summary</summary>
      <Field label="Tagline"><Input name="tagline" defaultValue={p?.tagline ?? ""} maxLength={255}/></Field>
      <Field label="Family summary"><textarea className={textArea} name="parent_summary" defaultValue={p?.parent_summary ?? ""}/></Field>
    </details>
    <label className="flex items-center gap-2"><input type="checkbox" name="is_featured" defaultChecked={p?.is_featured}/>Feature this project in my family portfolio</label>
    <Button type="submit" disabled={busy}>{busy ? "Saving…" : "Save Project"}</Button>
  </form>;
}
