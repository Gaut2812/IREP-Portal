import type { ClassRecording, Syllabus } from "@/lib/syllabus";
import { ApiError } from "@/lib/api";

export type Tab = "syllabus" | "recordings" | "library";
export type Replay = ClassRecording & {id: string; module: string | null; topic: string | null; session_date: string | null};
export type Curriculum = Omit<Syllabus, "program"> & {
  program: string | null; program_id: string | null; group_count: number; trainers: string[];
  provider: string; automatic_recording: boolean; recordings: Replay[];
  summary: {modules: number; topics: number; completed: number; published: number; percent: number};
};
export type PanelProps = {group: string; data: Curriculum; refresh: () => void};
export const endpoint = (group: string) => `/trainer/learning-groups/${encodeURIComponent(group)}/syllabus`;
export const card = "min-w-0 rounded-card border border-line bg-white shadow-card [overflow-wrap:anywhere]";
export const area = "w-full p-3 rounded-tile border border-line-strong text-body";
export function message(e: unknown) {
  if (e instanceof ApiError && !e.detail.startsWith("[")) return e.detail;
  return e instanceof ApiError && e.status === 422 ? "Check the required fields and try again." : "Could not complete the request. Please try again.";
}
