export interface Profile {
  name: string;
  program: string | null;
  bio: string | null;
  github: string | null;
  linkedin: string | null;
  skills: string[];
}
export interface ProjectSummary {
  title: string;
  category: string;
  description: string;
  tech_stack: string[];
  github_url: string;
  live_demo_url: string | null;
  status: string;
  team_size: number;
  assigned: boolean;
  trainer_verified: boolean;
  thumbnail: string | null;
}
export interface Project extends ProjectSummary {
  id: string;
  team_name: string;
  team_id: string | null;
  members: string[];
  tagline: string | null;
  parent_summary: string | null;
  role_description: string | null;
  problem: string | null;
  solution: string | null;
  architecture: string | null;
  documentation_url: string | null;
  is_featured: boolean;
  screenshots: string[];
  trainer_name: string;
  trainer_feedback: string | null;
  score_percent: number | null;
  review_state: "draft" | "pending" | "changes" | "approved";
  history: {action: string; actor: string; at: string | null; feedback?: string; evidence?: string; score?: number | null}[];
  tasks: {title: string; done: boolean; submissions: {note?: string; feedback?: string}[]}[];
}
export interface Showcase {
  student: Profile;
  projects: ProjectSummary[];
  verified_skills: {skill_name: string; level: string}[];
  badges: {name: string; earned_on: string}[];
  certifications: {title: string; issuer: string; issued_on: string | null; verification: string; expired: boolean; expires_on: string | null}[];
}
export interface Portfolio extends Showcase {
  student: Profile & {college: string | null; branch: string; semester: number};
  stats: {total_projects: number; verified_projects: number; skill_badges: number; avg_project_score: number | null};
  projects: Project[];
  sharing: {allowed: boolean; token: string | null; projects: string[]};
}
export const base = "/student/portfolio";
export const labels: Record<string,string> = {
  machine_learning: "Machine Learning", fullstack: "Full Stack", iot: "IoT", ai: "AI", ml: "ML",
  changes: "Changes requested", pending: "Awaiting review", draft: "Self-reported", approved: "Trainer verified",
};
export function label(key: string) {
  return labels[key] ?? key.split(/[_ -]+/).map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(" ");
}
export function message(error: unknown) {
  const text = error instanceof Error ? error.message : "Please try again.";
  try {
    const detail = JSON.parse(text)[0];
    if (detail?.msg) return label(detail.loc.at(-1)) + " — " + detail.msg;
  } catch { /* Plain API message */ }
  return text;
}
