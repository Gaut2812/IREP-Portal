import { ApiError, fetchApi } from "@/lib/api";

export type Kind = "problem" | "test";
export type Tab = "problems" | "tests" | "bank";
export interface Group { id: string; name: string }
export interface Assignment { batch_ids: string[] | null; starts_at: string | null; due_at: string | null }
export interface Item extends Assignment {
  id: string; kind: Kind; title: string; status: string; availability: string; shared: boolean;
  batches: string[] | "all"; eligible: number; done: number;
  difficulty?: string; topic?: string; trainer_notes?: string | null;
  category?: string; questions?: number; duration_min?: number; total_marks?: number;
  marks_per_question?: number; single_attempt?: boolean;
}
export interface Data { batches: Group[]; problems: Item[]; tests: Item[] }
export interface Question {
  id?: string; topic: string; section_name: string; difficulty: string | null;
  question_text: string; option_a: string; option_b: string; option_c: string; option_d: string;
  correct_option: string; explanation: string | null;
}
export interface Case {
  name: string; input_data: string; expected_output: string; is_hidden: boolean; explanation?: string | null;
}
export interface Content {
  used?: boolean; statement?: string; constraints?: string; io_mode?: string; cases?: Case[];
  time_limit_ms?: number; memory_limit_mb?: number; starter_codes?: Record<string, string>;
  supported_languages?: string[]; questions?: Question[];
}
export interface BankItem extends Item {
  imported: boolean; library?: Question[]; statement?: string; constraints?: string;
  example_input?: string; example_output?: string;
}
export interface Bank { problems: BankItem[]; tests: BankItem[] }
export const levels = ["Easy", "Medium", "Hard"];
export const options = ["a", "b", "c", "d"] as const;
export const languages: Record<string, string> = { python: "Python", java: "Java", cpp: "C++", javascript: "JavaScript" };
export const base = "/trainer/assessments";
export const endpoint = (item: Item) => base + "/" + item.kind + "/" + item.id;
export const send = <T = Item>(path: string, body?: unknown, method = "POST") =>
  fetchApi<T>(path, { method, body: JSON.stringify(body) });
export function failure(error: unknown) {
  if (error instanceof ApiError && error.detail.startsWith("[")) {
    try {
      const first = JSON.parse(error.detail)[0];
      return first.loc.slice(1).join(" ").replaceAll("_", " ") + " – " + first.msg;
    } catch { return "Check the assessment fields and try again."; }
  }
  return error instanceof ApiError ? error.detail : error instanceof Error ? error.message : "Could not load the assessment.";
}
export function toggle<T>(list: T[], item: T) {
  return list.includes(item) ? list.filter(v => v !== item) : [...list, item];
}
export function date(value?: string | null) {
  return value ? new Date(value).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "—";
}
export function label(item: Item) {
  return item.kind === "test" ? item.availability : item.status;
}
export const button = "inline-flex items-center justify-center gap-2 rounded-lg px-3.5 py-2 text-[13px] font-semibold transition-colors disabled:opacity-50 disabled:cursor-not-allowed";
export const primary = button + " bg-side text-white hover:bg-brand-hover";
export const secondary = button + " bg-white text-ink-soft border border-line hover:bg-surface-2";
export const field = "min-w-0 w-full rounded-lg border border-line-strong bg-white px-3 py-2 text-[13px] font-normal text-ink focus:border-side focus:ring-2 focus:ring-brand-line outline-none";
export const card = "bg-white border border-line rounded-xl shadow-sm";
export const link = "inline-flex items-center gap-1.5 font-semibold text-side hover:underline";
