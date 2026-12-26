"use client";

/** Trainer · Projects: create project teams from my batches (title, client, description, goals, repo, sprints),
 *  edit them, start the next sprint, and open each team's Sprint Board (screen 30). */
import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AppShell } from "@/components/AppShell";
import { RoleGuard } from "@/components/RoleGuard";
import { useLanguage } from "@/lib/LanguageContext";
import { ApiError, fetchApi } from "@/lib/api";
import { ConfirmDelete, DeleteButton } from "@/components/ui";
import { motion } from "motion/react";
import { CheckCircle2, ExternalLink, FolderKanban, Gauge, Pencil, Plus, SkipForward, Users } from "lucide-react";
import { cn } from "@/lib/cn";
import { AREA, Avatar, BTN, BTN_GHOST, BTN_SOFT, E_OUT, Empty, FIELD, FyCard, Kpi, Page, Pill, cardV } from "@/components/trainer/fernly";

interface Member { student_id: string; name: string; initials: string; role: string; batch: string | null }
interface Project {
  id: string; name: string; project_title: string; client: string; description: string | null; goals: string | null; repo: string | null;
  members: Member[]; sprint: { id: string; number: number; total: number; goal: string | null; status: string } | null; progress_pct: number; tasks: number; has_history: boolean;
}
interface StudentRow { student_id: string; name: string; batch: string | null; team_id: string | null }

const EMPTY = { name: "", project_title: "", client_name: "Trainer", description: "", goals: "", repo_full_name: "", total_sprints: 3, sprint_goal: "",
  member_ids: [] as string[], lead_id: "" };

export default function TrainerProjectsPage() {
  const { t } = useLanguage();
  const [projects, setProjects] = useState<Project[]>([]);
  const [students, setStudents] = useState<StudentRow[]>([]);
  const [form, setForm] = useState<typeof EMPTY | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [del, setDel] = useState<Project | null>(null);
  const [nextFor, setNextFor] = useState<Project | null>(null);
  const [nextGoal, setNextGoal] = useState("");

  const load = useCallback(async () => {
    try {
      const r = await fetchApi<{ projects: Project[]; students: StudentRow[] }>("/trainer/projects");
      setProjects(r.projects);
      setStudents(r.students);
    } catch (e) {
      setError(e instanceof ApiError ? e.detail : t("projects.load_failed"));
    }
  }, [t]);
  useEffect(() => {
    load();
    const timer = setInterval(load, 10000);
    const refresh = () => { if (document.visibilityState === "visible") load(); };
    window.addEventListener("focus", refresh);
    return () => { clearInterval(timer); window.removeEventListener("focus", refresh); };
  }, [load]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setError(""); setMsg("");
    try { await fn(); } catch (e) { setError(e instanceof ApiError ? e.detail : t("projects.save_failed")); } finally { setBusy(false); }
  };

  const openNew = () => { setEditing(null); setForm({ ...EMPTY }); };
  const openEdit = (p: Project) => {
    setEditing(p.id);
    setForm({ name: p.name, project_title: p.project_title, client_name: p.client, description: p.description || "", goals: p.goals || "",
      repo_full_name: p.repo || "", total_sprints: p.sprint?.total || 3, sprint_goal: p.sprint?.goal || "",
      member_ids: p.members.map((m) => m.student_id), lead_id: p.members.find((m) => m.role === "lead")?.student_id || "" });
  };

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form) return;
    if (form.name.trim().length < 2 || form.project_title.trim().length < 3) return setError(t("projects.err_title"));
    if (!form.member_ids.length) return setError(t("projects.err_members"));
    run(async () => {
      const details = { name: form.name, project_title: form.project_title, client_name: form.client_name || "Trainer", description: form.description,
        goals: form.goals, repo_full_name: form.repo_full_name, sprint_goal: form.sprint_goal };
      if (editing) {
        await fetchApi(`/trainer/projects/${editing}`, { method: "PUT", body: JSON.stringify({ ...details, member_ids: form.member_ids, lead_id: form.lead_id || null }) });
        setMsg(t("projects.saved"));
      } else {
        await fetchApi("/trainer/projects", { method: "POST", body: JSON.stringify({ ...details, repo_full_name: form.repo_full_name || null,
          total_sprints: form.total_sprints, member_ids: form.member_ids, lead_id: form.lead_id || null }) });
        setMsg(t("projects.created"));
      }
      setForm(null);
      setEditing(null);
      await load();
    });
  };

  const startNext = () => nextFor && run(async () => {
    await fetchApi(`/trainer/projects/${nextFor.id}/next-sprint`, { method: "POST", body: JSON.stringify({ goal: nextGoal }) });
    setMsg(nextFor.sprint?.number === nextFor.sprint?.total ? "Project completed." : t("projects.next_started"));
    setNextFor(null);
    setNextGoal("");
    await load();
  });

  // Show all students in assigned batches; existing memberships remain visible but unavailable.
  const pickable = useMemo(() => {
    const groups: Record<string, StudentRow[]> = {};
    for (const s of students) {
      (groups[s.batch || "—"] ||= []).push(s);
    }
    return groups;
  }, [students]);

  const toggleMember = (id: string) => form && setForm({
    ...form,
    member_ids: form.member_ids.includes(id) ? form.member_ids.filter((x) => x !== id) : [...form.member_ids, id],
    lead_id: form.lead_id === id && form.member_ids.includes(id) ? "" : form.lead_id,
  });

  const cls = FIELD;
  const LBL = "grid gap-1.5 text-label font-medium text-ink-soft";
  const nameOf = (id: string) => students.find((s) => s.student_id === id)?.name || id;

  return (
    <RoleGuard allowedRoles={["trainer"]}>
      <AppShell pageTitle={t("projects.title")} pageSubtitle={t("projects.subtitle")}
        pageActions={<button type="button" onClick={openNew} data-testid="project-new" className={BTN}><Plus className="h-4 w-4" />{t("projects.new")}</button>}>
        <Page>
          {projects.length > 0 && (
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Kpi icon={FolderKanban} label={t("projects.title")} value={projects.length} />
              <Kpi icon={Users} tone="info" label={t("projects.members")} value={projects.reduce((n, p) => n + p.members.length, 0)} />
              <Kpi icon={Gauge} tone="violet" label="Average progress" value={`${Math.round(projects.reduce((n, p) => n + p.progress_pct, 0) / projects.length)}%`} />
              <Kpi icon={CheckCircle2} tone="success" label="Completed" value={projects.filter((p) => p.sprint?.status === "closed").length} />
            </div>
          )}
          {msg && <p className="rounded-tile bg-success-soft px-4 py-2.5 text-label font-semibold text-success" role="status" data-testid="project-msg">{msg}</p>}
          {error && !form && <p className="rounded-tile bg-danger-soft px-4 py-2.5 text-label text-danger" role="alert" data-testid="project-error">{error}</p>}

          {projects.length === 0 && <FyCard><Empty icon={FolderKanban} title={t("projects.none")}><button type="button" onClick={openNew} className={cn(BTN, "mt-2")}><Plus className="h-4 w-4" />{t("projects.new")}</button></Empty></FyCard>}
          <ul className="grid grid-cols-1 gap-4 lg:grid-cols-2 2xl:grid-cols-3" data-testid="project-list">
            {projects.map((p) => {
              const done = p.sprint?.status === "closed";
              return (
                <motion.li key={p.id} variants={cardV} whileHover={{ y: -3, transition: { duration: 0.35, ease: E_OUT } }}
                  className="flex min-w-0 flex-col rounded-[20px] bg-surface p-5 shadow-card" data-testid="project-card">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-3">
                      <span aria-hidden className="grid h-11 w-11 flex-none place-items-center rounded-[14px] bg-[var(--tr-soft)] text-[var(--tr-text)]"><FolderKanban className="h-5 w-5" /></span>
                      <div className="min-w-0">
                        <div className="truncate text-[16px] font-semibold tracking-[-0.02em] text-ink">{p.project_title}</div>
                        <div className="truncate text-caption text-muted">{p.name} · {t("projects.client")}: {p.client}</div>
                      </div>
                    </div>
                    {done && <Pill tone="success">Completed</Pill>}
                    {p.sprint && !done && <Pill tone="violet">{t("projects.sprint_of").replace("{n}", String(p.sprint.number)).replace("{t}", String(p.sprint.total))}</Pill>}
                  </div>
                  {p.description && <p className="mt-3 line-clamp-2 text-label text-ink-soft">{p.description}</p>}
                  <div className="mt-3 flex items-center">
                    <div className="flex -space-x-2">
                      {p.members.slice(0, 5).map((m) => (
                        <span key={m.student_id} title={`${m.name}${m.role === "lead" ? " (lead)" : ""}`} className={cn("rounded-full shadow-[0_0_0_2px_var(--color-surface)]", m.role === "lead" && "shadow-[0_0_0_2px_var(--tr-600)]")}>
                          <Avatar name={m.name} size={30} />
                        </span>
                      ))}
                    </div>
                    {p.members.length > 5 && <span className="ml-2 text-caption text-muted">+{p.members.length - 5}</span>}
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-1">{p.members.map((m) => <Pill key={m.student_id} tone={m.role === "lead" ? "accent" : "muted"}>{m.name}</Pill>)}</div>
                  <div className="mt-4">
                    <div className="flex items-center justify-between text-caption text-muted"><span>{p.tasks} {t("projects.cards")}</span><span className="font-semibold text-ink">{p.progress_pct}%</span></div>
                    <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-surface-2" aria-label={`${p.progress_pct}%`}>
                      <motion.div className="h-full rounded-full bg-[var(--tr-600)]" initial={{ width: 0 }} animate={{ width: `${p.progress_pct}%` }} transition={{ duration: 1, ease: E_OUT, delay: 0.3 }} />
                    </div>
                  </div>
                  <div className="mt-4 flex flex-wrap gap-2 border-t border-line pt-4">
                    <Link href={`/student/projects/${p.id}/board`} className={BTN} data-testid="project-open-board">
                      <ExternalLink className="h-4 w-4" />{t("projects.open_board")}
                    </Link>
                    {!done && <button type="button" onClick={() => openEdit(p)} className={BTN_SOFT} data-testid="project-edit"><Pencil className="h-4 w-4" />{t("projects.edit")}</button>}
                    {p.sprint?.status === "active" && (p.sprint.number < p.sprint.total || (p.tasks > 0 && p.progress_pct === 100)) && (
                      <button type="button" onClick={() => setNextFor(p)} className={BTN_SOFT} data-testid="project-next-sprint"><SkipForward className="h-4 w-4" />{p.sprint.number === p.sprint.total ? "Complete project" : t("projects.next_sprint")}</button>
                    )}
                    {!p.has_history && <DeleteButton onClick={() => setDel(p)} testId="project-delete" className="ml-auto" />}
                  </div>
                </motion.li>
              );
            })}
          </ul>
        </Page>

        {form && (
          <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-labelledby="project-form-title">
            <button type="button" className="absolute inset-0 bg-[rgb(13_24_17/0.4)] backdrop-blur-[2px]" aria-label={t("projects.cancel")} onClick={() => setForm(null)} tabIndex={-1} />
            <form onSubmit={save} noValidate className="tr-scroll relative m-2.5 h-[calc(100%-20px)] w-full max-w-lg space-y-3.5 overflow-y-auto rounded-[26px] bg-surface p-6 text-ink shadow-pop" data-testid="project-form">
              <h2 id="project-form-title" className="text-[22px] font-semibold tracking-[-0.03em] text-ink">{editing ? t("projects.edit_title") : t("projects.new")}</h2>
              <div className="grid grid-cols-2 gap-2">
                <label className={LBL}>{t("projects.team_name")}<input className={cls} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} data-testid="project-name" /></label>
                <label className={LBL}>{t("projects.client")}<input className={cls} value={form.client_name} onChange={(e) => setForm({ ...form, client_name: e.target.value })} /></label>
              </div>
              <label className={LBL}>{t("projects.project_title")}<input className={cls} value={form.project_title} onChange={(e) => setForm({ ...form, project_title: e.target.value })} data-testid="project-title" /></label>
              <label className={LBL}>{t("projects.description")}<textarea className={AREA} rows={3} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} data-testid="project-description-input" /></label>
              <label className={LBL}>{t("projects.goals")}<textarea className={AREA} rows={3} value={form.goals} placeholder={t("projects.goals_hint")} onChange={(e) => setForm({ ...form, goals: e.target.value })} data-testid="project-goals-input" /></label>
              <div className="grid grid-cols-2 gap-2">
                <label className={LBL}>{t("projects.repo")}<input className={cls} value={form.repo_full_name} placeholder="org/repo" onChange={(e) => setForm({ ...form, repo_full_name: e.target.value })} /></label>
                {!editing && (
                  <label className={LBL}>{t("projects.sprints")}
                    <select className={cls} value={form.total_sprints} onChange={(e) => setForm({ ...form, total_sprints: Number(e.target.value) })}>{[1, 2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>{n}</option>)}</select>
                  </label>
                )}
              </div>
              <label className={LBL}>{t("projects.sprint_goal")}<input className={cls} value={form.sprint_goal} onChange={(e) => setForm({ ...form, sprint_goal: e.target.value })} /></label>

              <fieldset className="space-y-2">
                <legend className="text-label font-medium text-ink-soft">{t("projects.members")} ({form.member_ids.length})</legend>
                <p className="text-caption text-muted">Students already assigned to another project are shown but cannot be added to a second team.</p>
                <div className="tr-scroll max-h-56 space-y-2 overflow-y-auto rounded-[14px] bg-surface-2 p-3" data-testid="project-members">
                  {Object.entries(pickable).map(([batch, rows]) => (
                    <div key={batch}>
                      <div className="text-caption font-semibold text-muted">{batch}</div>
                      {rows.map((s) => {
                        const unavailable = !!s.team_id && s.team_id !== editing;
                        const existing = projects.find(p => p.id === s.team_id);
                        return (
                          <label key={s.student_id} className="flex items-center gap-2 py-1 text-label">
                            <input type="checkbox" disabled={unavailable} checked={form.member_ids.includes(s.student_id)} onChange={() => toggleMember(s.student_id)} data-testid={`member-${s.student_id}`} />
                            <span className="min-w-0">{s.name}{unavailable && <span className="block text-caption text-muted">Assigned to {existing?.name || "another project"}{existing ? ` · ${existing.project_title}` : ""}</span>}</span>
                          </label>
                        );
                      })}
                    </div>
                  ))}
                </div>
                <label className={LBL}>{t("projects.lead")}
                  <select className={cls} value={form.lead_id} onChange={(e) => setForm({ ...form, lead_id: e.target.value })} data-testid="project-lead">
                    <option value="">—</option>
                    {form.member_ids.map((id) => <option key={id} value={id}>{nameOf(id)}</option>)}
                  </select>
                </label>
              </fieldset>
              {error && <p className="rounded-tile bg-danger-soft px-3 py-2 text-label text-danger" role="alert" data-testid="project-form-error">{error}</p>}
              <div className="flex gap-2 pt-1">
                <button type="button" onClick={() => { setForm(null); setError(""); }} className={cn(BTN_GHOST, "flex-1")}>{t("projects.cancel")}</button>
                <button type="submit" disabled={busy} className={cn(BTN, "flex-1")} data-testid="project-save">{editing ? t("projects.save") : t("projects.create")}</button>
              </div>
            </form>
          </div>
        )}

        {nextFor && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-[rgb(13_24_17/0.45)] p-4 backdrop-blur-[2px]" role="dialog" aria-modal="true" aria-labelledby="next-sprint-title">
            <div className="w-full max-w-md space-y-3 rounded-[22px] bg-surface p-6 text-ink shadow-pop">
              <h2 id="next-sprint-title" className="text-[20px] font-semibold tracking-[-0.02em] text-ink">{nextFor.sprint?.number === nextFor.sprint?.total ? "Complete project" : t("projects.next_sprint")}: {nextFor.project_title}</h2>
              <p className="text-label text-ink-soft">{nextFor.sprint?.number === nextFor.sprint?.total ? "Close the final sprint and preserve the completed board as read-only." : t("projects.next_sprint_help")}</p>
              {nextFor.sprint?.number !== nextFor.sprint?.total && <label className={LBL}>{t("projects.sprint_goal")}<input className={cls} value={nextGoal} onChange={(e) => setNextGoal(e.target.value)} data-testid="next-sprint-goal" /></label>}
              <div className="flex gap-2">
                <button type="button" onClick={() => setNextFor(null)} className={cn(BTN_GHOST, "flex-1")}>{t("projects.cancel")}</button>
                <button type="button" onClick={startNext} disabled={busy} className={cn(BTN, "flex-1")} data-testid="next-sprint-start">{nextFor.sprint?.number === nextFor.sprint?.total ? "Complete project" : t("projects.start_sprint")}</button>
              </div>
            </div>
          </div>
        )}

        {del && (
          <ConfirmDelete itemName={del.project_title} note="Its cards and sprints will be deleted. Projects with completed work, pull requests or stand-ups cannot be deleted."
            onConfirm={async () => { await fetchApi(`/trainer/projects/${del.id}`, { method: "DELETE" }); setMsg(t("projects.deleted")); await load(); }}
            onClose={() => setDel(null)} />
        )}
      </AppShell>
    </RoleGuard>
  );
}
