import { ApiError } from "@/lib/api";

export interface Student {
  student_id: string;
  name: string;
  batch_id: string;
  batch: string;
  team_id: string | null;
}
export interface Member extends Omit<Student, "team_id"> {
  initials: string;
  role: string;
  assigned: number;
  completed: number;
  pending: number;
  reviews: number;
  overdue: number;
  progress: number;
  score: number | null;
  feedback: string | null;
  evaluation: string | null;
}
interface Sprint {
  id: string;
  name: string | null;
  goal: string | null;
  milestones: string | null;
  starts_on: string | null;
  ends_on: string | null;
  number: number;
  total: number;
  status: string;
  progress: number;
  tasks: number;
  completed: number;
}
export const statuses = { active: "In Progress", review: "Under Review", completed: "Completed" };
export interface Project {
  id: string;
  name: string;
  project_title: string;
  client: string;
  repo: string | null;
  domain: string | null;
  description: string | null;
  goals: string | null;
  tech_stack: string | null;
  starts_on: string | null;
  deadline: string | null;
  project_type: string | null;
  groups: string[];
  batch_ids: string[];
  members: Member[];
  sprints: Sprint[];
  sprint: Sprint | null;
  progress_pct: number;
  project_progress: number;
  tasks: number;
  completed: number;
  total_tasks: number;
  task_reviews: number;
  pending_reviews: number;
  status: keyof typeof statuses;
  has_history: boolean;
  can_approve: boolean;
}
export interface InitialTask {
  title: string;
  assignee_student_id: string;
  priority: string;
  due_on: string;
}
export interface Plan {
  name: string;
  goal: string;
  milestones: string;
  starts_on: string;
  ends_on: string;
  tasks: InitialTask[];
}
export interface Form {
  name: string;
  project_title: string;
  client_name: string;
  description: string;
  goals: string;
  tech_stack: string;
  domain: string;
  starts_on: string;
  deadline: string;
  repo_full_name: string;
  sprint_goal: string;
  project_type: string;
  batch_id: string;
  lead_id: string;
  member_ids: string[];
  roles: Record<string, string>;
  sprints: Plan[];
}
export interface Draft {
  id: string;
  plan: Form;
}
export interface Listing {
  projects: Project[];
  students: Student[];
  groups: Record<string, string>;
  drafts: Draft[];
}
export const base = "/trainer/projects";
export function date(value: string | null) {
  return value
    ? new Date(value + "T00:00:00").toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : "Not scheduled";
}
export function errorText(e: unknown) {
  const detail = e instanceof ApiError ? e.detail : "Unable to load or save the project. Please retry.";
  try {
    const first = JSON.parse(detail)[0];
    if (first?.msg) return first.loc.slice(1).join(" / ") + " — " + first.msg;
  } catch {
    /* plain text */
  }
  return detail;
}
export const panel = "rounded-2xl border border-[#d9e6f4] bg-white shadow-[0_2px_5px_#19477306]";
export const control =
  "min-w-0 w-full rounded-lg bg-white border border-slate-300 px-3 py-2 text-[13px] text-ink font-normal focus:border-brand focus:outline-2 focus:outline-blue-100";
export const action =
  "inline-flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-[13px] font-semibold transition-colors disabled:opacity-50";
export const primary = action + " bg-[#1E6FD9] hover:bg-blue-800 text-white";
export const secondary =
  action + " border border-slate-200 text-ink-soft bg-white hover:bg-blue-50 hover:text-brand";
