import type { CalSlot } from "@/components/interviews/SlotCalendar";

export interface Slot extends CalSlot {
  duration_min: number;
  invited: boolean;
}

export interface Interview extends CalSlot {
  interview_id: string;
  slot_id: string | null;
  title: string;
  duration_min: number;
  overall: number | null;
  status: "Scheduled" | "Booked" | "In Progress" | "Cancelled" | "No-show" | "Evaluated" | "Evaluation Pending";
  has_report: boolean;
}

export interface Booking extends Interview {
  confirmed: boolean;
  can_join: boolean;
  can_cancel: boolean;
  join_opens_at: string;
  join_closes_at: string;
}

export interface Evaluation {
  id: string; round_number: number; title: string; starts_at: string; duration_min: number; interviewer: string;
  overall: number | null; max: number;
  chips: { label: string; type: string }[];
  rubric: { key: string; label: string; score: number; max: number }[];
  feedback: string | null; has_recording: boolean;
  comments: { id: string; at_seconds: number; label: string; text: string; author: string }[];
}

export interface Overview {
  summary: { completed: number; latest: number | null; improvement: number | null; upcoming: number };
  latest_interview: Evaluation | null;
  trend: { round: number; score: number; starts_at: string }[];
  target: number | null;
  max_score: number;
  available_slots: Slot[];
  my_bookings: Booking[];
  history: Interview[];
  cancel_cutoff_hours: number;
  window_days: number;
}

export function dateLabel(iso: string) {
  return new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

export function clock(iso: string) {
  return new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
}
