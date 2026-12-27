"use client";

import { useState, type FormEvent } from "react";
import { Check, Plus, Trash2 } from "lucide-react";
import { Dialog } from "@/components/portfolio/Showcase";
import { fetchApi } from "@/lib/api";
import {
  base,
  control,
  date,
  errorText,
  primary,
  secondary,
  type Draft,
  type Form,
  type Listing,
  type Plan,
  type Project,
} from "./model";

const steps = ["Project Information", "Team Allocation", "Sprint Planning", "Review and Assign"];
const blankSprint = (number: number, start = "", end = ""): Plan => ({
  name: "Sprint " + number,
  goal: "",
  milestones: "",
  starts_on: start,
  ends_on: end,
  tasks: [],
});
const grid = "grid sm:grid-cols-2 gap-4";
const label = "flex flex-col gap-1.5 text-[13px] font-semibold min-w-0";

function initial(p?: Project, d?: Draft): Form {
  if (d)
    return {
      ...d.plan,
      repo_full_name: d.plan.repo_full_name || "",
      lead_id: d.plan.lead_id || "",
      sprints: d.plan.sprints.map((s) => ({
        ...s,
        tasks: s.tasks.map((t) => ({
          ...t,
          due_on: t.due_on || "",
          assignee_student_id: t.assignee_student_id || "",
        })),
      })),
    };
  return {
    name: p?.name || "",
    project_title: p?.project_title || "",
    description: p?.description || "",
    goals: p?.goals || "",
    client_name: p?.client || "Trainer",
    repo_full_name: p?.repo || "",
    tech_stack: p?.tech_stack || "",
    domain: p?.domain || "",
    starts_on: p?.starts_on || "",
    deadline: p?.deadline || "",
    project_type: p?.project_type || "team",
    batch_id: p?.batch_ids[0] || "",
    member_ids: p?.members.map((m) => m.student_id) || [],
    lead_id: p?.members.find((m) => m.role === "lead")?.student_id || "",
    roles: Object.fromEntries(
      (p?.members || []).map((m) => [m.student_id, m.role === "lead" ? "developer" : m.role]),
    ),
    sprint_goal: p?.sprint?.goal || "",
    sprints: [blankSprint(1)],
  };
}

export default function Editor({
  data,
  project,
  draft,
  close,
  saved,
}: {
  data: Listing;
  project?: Project;
  draft?: Draft;
  close: () => void;
  saved: (message: string) => void;
}) {
  const [step, setStep] = useState(0);
  const [form, setForm] = useState(() => initial(project, draft));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const update = (changes: Partial<Form>) => setForm({ ...form, ...changes });
  const member = (sid: string) => data.students.find((s) => s.student_id === sid);
  const names = (sid: string) => member(sid)?.name || "Unavailable student";
  const choices = data.students.filter((s) => s.batch_id === form.batch_id);
  const individual = form.project_type === "individual";
  const changeSprint = (index: number, changes: Partial<Plan>) =>
    update({ sprints: form.sprints.map((s, i) => (i === index ? { ...s, ...changes } : s)) });
  function choose(ids: string[]) {
    update({
      member_ids: ids,
      lead_id: ids.includes(form.lead_id) ? form.lead_id : "",
      sprints: form.sprints.map((s) => ({
        ...s,
        tasks: s.tasks.map((t) => (ids.includes(t.assignee_student_id) ? t : { ...t, assignee_student_id: "" })),
      })),
    });
  }
  function go(index: number) {
    setError("");
    setStep(index);
  }
  async function save(asDraft: boolean) {
    setBusy(true);
    setError("");
    const info = {
      ...form,
      lead_id: form.lead_id || null,
      starts_on: form.starts_on || null,
      deadline: form.deadline || null,
      roles: Object.fromEntries(form.member_ids.map((id) => [id, form.roles[id] || "developer"])),
    };
    const body = project
      ? info
      : {
          ...info,
          draft_id: draft?.id,
          repo_full_name: form.repo_full_name || null,
          sprints: form.sprints.map((s) => ({
            ...s,
            tasks: s.tasks.map((t) => ({
              ...t,
              due_on: t.due_on || null,
              assignee_student_id: t.assignee_student_id || null,
            })),
          })),
        };
    try {
      await fetchApi(project ? base + "/" + project.id : asDraft ? base + "/drafts" : base, {
        method: project ? "PUT" : "POST",
        body: JSON.stringify(body),
      });
      saved(project ? "Project updated." : asDraft ? "Draft saved." : "Project created and students notified.");
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  function next(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (step === 0 && !project && !draft && !form.sprints[0].starts_on)
      changeSprint(0, { starts_on: form.starts_on, ends_on: form.deadline });
    if (step === 1) {
      if (
        !form.member_ids.length ||
        form.member_ids.some((id) => !member(id) || (member(id)?.team_id && member(id)?.team_id !== project?.id))
      )
        return setError("Select eligible students from your learning group.");
      if (individual && form.member_ids.length !== 1) return setError("Choose one student for this project.");
    }
    if (step === 3) return void save(false);
    go(step + 1);
  }
  function input(
    key:
      | "project_title"
      | "name"
      | "domain"
      | "tech_stack"
      | "client_name"
      | "repo_full_name"
      | "starts_on"
      | "deadline"
      | "sprint_goal",
    title: string,
    required = false,
    max = 255,
    testId?: string,
  ) {
    return (
      <label className={label}>
        {title}
        <input
          className={control}
          required={required}
          maxLength={max}
          data-testid={testId}
          minLength={key === "project_title" ? 3 : key === "name" || key === "client_name" ? 2 : 1}
          type={key === "starts_on" || key === "deadline" ? "date" : "text"}
          min={key === "deadline" ? form.starts_on : undefined}
          pattern={key === "repo_full_name" ? "[a-zA-Z0-9_.\\-]+/[a-zA-Z0-9_.\\-]+" : undefined}
          value={form[key]}
          onChange={(e) => update({ [key]: e.target.value })}
        />
      </label>
    );
  }
  return (
    <Dialog
      title={project ? "Edit project" : draft ? "Resume draft" : "Create Project"}
      close={close}
      busy={busy}
      wide
    >
      <ol className="grid grid-cols-4 gap-2">
        {steps.map((s, i) => (
          <li
            key={s}
            aria-current={step === i ? "step" : undefined}
            className={
              "flex items-center gap-2 border-b-2 pb-3 text-xs font-semibold " +
              (i <= step ? "text-brand border-brand" : "text-muted border-line")
            }
          >
            <span
              className={
                "grid place-items-center size-6 rounded-full shrink-0 " +
                (i <= step ? "bg-side text-white" : "bg-surface-2")
              }
            >
              {i < step ? <Check size={15} /> : i + 1}
            </span>
            <span className="hidden md:inline">{s}</span>
          </li>
        ))}
      </ol>
      <form className="space-y-4" data-testid="project-form" onSubmit={next}>
        <h3 className="font-semibold text-base">{steps[step]}</h3>
        {step === 0 && (
          <>
            <div className={grid}>
              {input("project_title", "Project title", true, 255, "project-title")}
              {input("domain", "Domain", !project, 100)}
            </div>
            <div className={grid}>
              {(["description", "goals"] as const).map((k) => (
                <label key={k} className={label}>
                  {k === "goals" ? "Objectives" : "Description"}
                  <textarea
                    rows={4}
                    maxLength={4000}
                    className={control}
                    data-testid={"project-" + k + "-input"}
                    value={form[k]}
                    onChange={(e) => update({ [k]: e.target.value })}
                  />
                </label>
              ))}
            </div>
            {input("tech_stack", "Technology stack (comma separated)", false, 500)}
            <div className={grid}>
              {input("starts_on", "Start date", !project)}
              {input("deadline", "Deadline", !project)}
              {input("client_name", "Client", true, 128)}
              {input("repo_full_name", "GitHub repository (owner/repo)")}
            </div>
          </>
        )}
        {step === 1 && (
          <>
            <div className={grid}>
              <label className={label}>
                Learning group
                <select
                  data-testid="project-group"
                  className={control}
                  required
                  disabled={!!project}
                  value={form.batch_id}
                  onChange={(e) =>
                    update({
                      batch_id: e.target.value,
                      member_ids: [],
                      lead_id: "",
                      roles: {},
                      sprints: form.sprints.map((s) => ({
                        ...s,
                        tasks: s.tasks.map((t) => ({ ...t, assignee_student_id: "" })),
                      })),
                    })
                  }
                >
                  <option value="">Choose a learning group</option>
                  {Object.entries(data.groups).map(([id, name]) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
              <label className={label}>
                Project type
                <select
                  className={control}
                  disabled={!!project}
                  value={form.project_type}
                  onChange={(e) => update({ project_type: e.target.value, lead_id: "" })}
                >
                  <option value="team">Team</option>
                  <option value="individual">Individual</option>
                </select>
              </label>
              {input("name", "Team name", true, 128, "project-name")}
              <label className={label}>
                Eligible students
                <select
                  className={control}
                  disabled={!form.batch_id}
                  value=""
                  data-testid="project-students"
                  onChange={(e) => {
                    if (e.target.value)
                      choose(individual ? [e.target.value] : [...form.member_ids, e.target.value]);
                  }}
                >
                  <option value="">{!choices.length ? "No students in this group" : "Select a student"}</option>
                  {choices.map((s) => {
                    const busy = s.team_id && s.team_id !== project?.id;
                    return (
                      <option
                        key={s.student_id}
                        value={s.student_id}
                        disabled={!!busy || form.member_ids.includes(s.student_id)}
                      >
                        {s.name}
                        {busy
                          ? " · Assigned to " +
                            (data.projects.find((p) => p.id === s.team_id)?.name || "another team")
                          : ""}
                      </option>
                    );
                  })}
                </select>
              </label>
            </div>
            <div className="space-y-2" data-testid="project-members">
              <p className="text-muted">
                {form.member_ids.length} selected · Students on another team are unavailable.
              </p>
              {form.member_ids.map((id) => (
                <div key={id} className="flex items-center gap-3 border-t border-line pt-2">
                  <strong className="flex-1">{names(id)}</strong>
                  {id === form.lead_id ? (
                    <span>Team lead</span>
                  ) : (
                    <input
                      className={control + " max-w-[45%]"}
                      aria-label={"Role for " + names(id)}
                      maxLength={32}
                      required
                      value={form.roles[id] ?? "developer"}
                      onChange={(e) => update({ roles: { ...form.roles, [id]: e.target.value } })}
                    />
                  )}
                  <button
                    type="button"
                    aria-label={"Remove " + names(id)}
                    onClick={() => choose(form.member_ids.filter((s) => s !== id))}
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              ))}
            </div>
            {!individual && (
              <label className={label}>
                Team leader
                <select
                  className={control}
                  data-testid="project-lead"
                  value={form.lead_id}
                  onChange={(e) => update({ lead_id: e.target.value })}
                >
                  <option value="">No lead selected</option>
                  {form.member_ids.map((id) => (
                    <option key={id} value={id}>
                      {names(id)}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </>
        )}
        {step === 2 &&
          (project ? (
            input("sprint_goal", "Current sprint objective", false, 1000)
          ) : (
            <>
              {form.sprints.map((s, i) => (
                <fieldset key={i} className="rounded-card bg-surface-2 border border-line p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <strong>Sprint {i + 1}</strong>
                    {form.sprints.length > 1 && (
                      <button
                        type="button"
                        onClick={() => update({ sprints: form.sprints.filter((_, j) => j !== i) })}
                      >
                        Remove sprint
                      </button>
                    )}
                  </div>
                  <div className={grid}>
                    <label className={label}>
                      Sprint name
                      <input
                        className={control}
                        required
                        maxLength={128}
                        value={s.name}
                        onChange={(e) => changeSprint(i, { name: e.target.value })}
                      />
                    </label>
                    <label className={label}>
                      Sprint objectives
                      <input
                        className={control}
                        maxLength={1000}
                        value={s.goal}
                        onChange={(e) => changeSprint(i, { goal: e.target.value })}
                      />
                    </label>
                    <label className={label}>
                      Start date
                      <input
                        className={control}
                        type="date"
                        required
                        min={i ? form.sprints[i - 1].ends_on : form.starts_on}
                        max={form.deadline}
                        value={s.starts_on}
                        onChange={(e) => changeSprint(i, { starts_on: e.target.value })}
                      />
                    </label>
                    <label className={label}>
                      End date
                      <input
                        className={control}
                        type="date"
                        required
                        min={s.starts_on}
                        max={form.deadline}
                        value={s.ends_on}
                        onChange={(e) => changeSprint(i, { ends_on: e.target.value })}
                      />
                    </label>
                  </div>
                  <label className={label}>
                    Milestones
                    <input
                      className={control}
                      maxLength={2000}
                      value={s.milestones}
                      onChange={(e) => changeSprint(i, { milestones: e.target.value })}
                    />
                  </label>
                  {s.tasks.map((task, j) => {
                    const set = (key: string, value: string) =>
                      changeSprint(i, { tasks: s.tasks.map((t, k) => (k === j ? { ...t, [key]: value } : t)) });
                    return (
                      <div
                        key={j}
                        className="grid gap-2 items-end sm:grid-cols-2 lg:grid-cols-[2fr_1.5fr_1fr_1.3fr_auto]"
                      >
                        <label className={label}>
                          Task title
                          <input
                            className={control}
                            minLength={3}
                            required
                            maxLength={255}
                            value={task.title}
                            onChange={(e) => set("title", e.target.value)}
                          />
                        </label>
                        <label className={label}>
                          Assigned student
                          <select
                            className={control}
                            value={task.assignee_student_id}
                            onChange={(e) => set("assignee_student_id", e.target.value)}
                          >
                            <option value="">Unassigned</option>
                            {form.member_ids.map((id) => (
                              <option key={id} value={id}>
                                {names(id)}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className={label}>
                          Priority
                          <select
                            className={control}
                            value={task.priority}
                            onChange={(e) => set("priority", e.target.value)}
                          >
                            {["low", "medium", "high", "urgent"].map((v) => (
                              <option key={v}>{v}</option>
                            ))}
                          </select>
                        </label>
                        <label className={label}>
                          Due date
                          <input
                            type="date"
                            className={control}
                            min={s.starts_on}
                            max={s.ends_on}
                            value={task.due_on}
                            onChange={(e) => set("due_on", e.target.value)}
                          />
                        </label>
                        <button
                          type="button"
                          className="p-2"
                          aria-label="Remove task"
                          onClick={() => changeSprint(i, { tasks: s.tasks.filter((_, k) => k !== j) })}
                        >
                          <Trash2 size={16} />
                        </button>
                      </div>
                    );
                  })}
                  <button
                    type="button"
                    className={secondary}
                    onClick={() =>
                      changeSprint(i, {
                        tasks: [
                          ...s.tasks,
                          { title: "", priority: "medium", assignee_student_id: "", due_on: s.ends_on },
                        ],
                      })
                    }
                  >
                    <Plus size={15} />
                    Add task
                  </button>
                </fieldset>
              ))}
              {form.sprints.length < 8 && (
                <button
                  type="button"
                  className={secondary}
                  onClick={() =>
                    update({
                      sprints: [
                        ...form.sprints,
                        blankSprint(form.sprints.length + 1, form.sprints.at(-1)?.ends_on, form.deadline),
                      ],
                    })
                  }
                >
                  <Plus size={15} />
                  Add sprint
                </button>
              )}
            </>
          ))}
        {step === 3 && (
          <div className="rounded-card p-4 space-y-3 bg-[var(--tr-soft)]">
            <strong className="text-base">
              {form.project_title} · {form.domain}
            </strong>
            <p>{form.description}</p>
            <p className="whitespace-pre-line">{form.goals}</p>
            <p>{form.tech_stack}</p>
            <p>
              {date(form.starts_on)} – {date(form.deadline)}
            </p>
            <strong>
              {form.name} · {data.groups[form.batch_id]}
            </strong>
            <p>
              {form.member_ids
                .map(
                  (id) => names(id) + " (" + (id === form.lead_id ? "lead" : form.roles[id] || "developer") + ")",
                )
                .join(", ")}
            </p>
            {project ? (
              <p>{form.sprint_goal}</p>
            ) : (
              form.sprints.map((s, i) => (
                <div key={i} className="pt-2 border-t border-brand-line">
                  <strong>{s.name}</strong> · {date(s.starts_on)} – {date(s.ends_on)}
                  <p>
                    {s.goal} {s.milestones}
                  </p>
                  {s.tasks.map((t, j) => (
                    <p key={j}>
                      {t.title} · {t.assignee_student_id ? names(t.assignee_student_id) : "Unassigned"} ·{" "}
                      {t.priority} · {date(t.due_on)}
                    </p>
                  ))}
                </div>
              ))
            )}
            {!project && <p className="text-brand">Assigning this project will notify all selected students.</p>}
          </div>
        )}
        {error && (
          <p role="alert" className="text-danger">
            {error}
          </p>
        )}
        <div className="flex gap-2 flex-wrap justify-end border-t border-line pt-3">
          <button
            type="button"
            disabled={busy}
            className={secondary + " mr-auto"}
            onClick={() => (step ? go(step - 1) : close())}
          >
            {step ? "Back" : "Cancel"}
          </button>
          {step === 3 && !project && (
            <button type="button" className={secondary} disabled={busy} onClick={() => save(true)}>
              Save as draft
            </button>
          )}
          <button
            type="submit"
            className={primary}
            disabled={busy}
            data-testid={step === 3 ? "project-save" : "project-continue"}
          >
            {step < 3 ? "Continue" : project ? "Save changes" : "Assign project"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
