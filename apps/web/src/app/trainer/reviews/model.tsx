import { ApiError } from "@/lib/api";

export const labels = { pending: "Pending Review", approved: "Approved", changes_requested: "Changes Requested" };
export type Status = keyof typeof labels;
export const origins = {
  irep: "IREP submission",
  demo: "Demo",
  legacy: "Imported · unverified",
  github: "GitHub",
};
export interface Review {
  id: string;
  pr_number: string;
  title: string;
  author_name: string;
  author_initials: string;
  project_name: string;
  team_name: string;
  group: string | null;
  source_branch: string;
  target_branch: string;
  submitted_at: string;
  status: Status;
  story_points: number | null;
  revision: number;
  origin: keyof typeof origins;
  head_sha: string | null;
  automated_checks_passed: boolean | null;
  automated_checks_summary: string | null;
}
export interface Queue {
  counts: Record<Status | "total", number>;
  matched: number;
  page: number;
  page_size: number;
  prs: Review[];
  options: { groups: Record<string, string>; teams: string[]; projects: string[] };
}
export interface FileChange {
  id: string;
  filename: string;
  additions: number;
  deletions: number;
  diff_content: string;
  source_text: string | null;
}
export type Side = "old" | "new";
export interface Note {
  id: string;
  file_id: string;
  line_number: number;
  revision: number;
  side: Side;
  author_name: string;
  comment_text: string;
  created_at: string;
}
export const criteria = {
  correctness: "Code correctness",
  quality: "Code quality & readability",
  efficiency: "Efficiency",
  error_handling: "Error handling",
  testing: "Testing & edge cases",
  documentation: "Documentation",
  modularity: "Modularity",
};
export type Ratings = Partial<Record<keyof typeof criteria, number>>;
export interface Feedback {
  review_feedback: string;
  suggestions: string;
  ratings: Ratings;
  score_percent: number | null;
}
export const events = {
  submitted: "Submitted",
  approve: "Approved",
  request_changes: "Changes requested",
  comment: "Comment",
  inline: "Line comment",
  merged: "Merged on GitHub",
};
export interface HistoryEntry {
  action: keyof typeof events;
  actor: string;
  at: string;
  revision: number;
  feedback?: string;
  suggestions?: string;
  ratings?: Ratings;
  score?: number | null;
  filename?: string;
  line?: number;
  side?: Side;
  head_sha?: string;
}
export interface Results {
  tests_run?: number;
  tests_passed?: number;
  tests_failed?: number;
  lint_errors?: number;
  security_alerts?: number;
  cyclomatic_complexity?: number;
  maintainability_rating?: string;
  runs?: Record<string, string>;
}
export interface Detail {
  pr: Review;
  files: FileChange[];
  comments: Note[];
  history: HistoryEntry[];
  draft: Feedback | null;
  revision: number;
  automated_checks: Results;
  task: { id: string; team_id: string; title: string; column_name: string } | null;
}
export const base = "/trainer/reviews";
export * from "@/components/trainer/workspaceStyles";
export function errorText(e: unknown) {
  if (!(e instanceof ApiError)) return "Unable to reach the review service. Please retry.";
  try {
    return JSON.parse(e.detail)[0].msg;
  } catch {
    return e.detail;
  }
}
export function time(iso: string) {
  return iso
    ? new Date(iso).toLocaleString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        timeZone: "UTC",
      }) + " UTC"
    : "Unavailable";
}
export function Badge({ state }: { state: Status }) {
  const colors = {
    pending: "bg-warning-soft text-warning",
    approved: "bg-[var(--tr-soft)] text-[var(--tr-text)]",
    changes_requested: "bg-warning-faint text-warning",
  };
  return (
    <span
      className={
        "inline-flex gap-1.5 items-center rounded-full py-1 px-2.5 text-xs font-semibold " + colors[state]
      }
    >
      <span
        className={"rounded-full size-1.5 shrink-0 " + (state === "approved" ? "bg-teal-vivid" : "bg-current")}
      />
      {labels[state]}
    </span>
  );
}
export function CheckStatus({ pr }: { pr: Review }) {
  const state = pr.automated_checks_passed;
  return (
    <span
      className={
        "inline-flex items-center gap-1.5 font-medium text-xs " +
        (state == null ? "text-muted" : state ? "text-[var(--tr-text)]" : "text-danger")
      }
    >
      <span
        className={
          "rounded-full size-2 " + (state == null ? "bg-line-strong" : state ? "bg-teal-vivid" : "bg-danger-fill")
        }
      />
      {state == null ? (pr.origin === "irep" ? "Not Run" : "Unavailable") : state ? "Passed" : "Failed"}
    </span>
  );
}
