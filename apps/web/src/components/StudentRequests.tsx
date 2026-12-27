import { ApiError } from "@/lib/api";
import { Award, CalendarClock, CalendarDays, FileClock, MonitorCheck, Video } from "lucide-react";

export const types = {
  leave: ["Leave request", CalendarDays],
  lab_access: ["Virtual lab access", MonitorCheck],
  certificate: ["Certificate verification", Award],
  project_extension: ["Project task extension", FileClock],
  assessment_extension: ["Assessment extension", CalendarClock],
  interview_reschedule: ["Mock interview rescheduling", Video],
} as const;
export type Kind = keyof typeof types;
export const states = { pending: "Pending", approved: "Approved", denied: "Rejected" };
export type State = keyof typeof states;
export interface Item {
  id: string;
  type: Kind;
  status: State;
  requested_at: string;
  decided_at: string | null;
  decision_note: string | null;
  decided_by: string | null;
  student_name: string;
  avatar: string;
  student_id: string;
  batch: string;
  batch_id: string;
  program?: string;
  detail: {
    reason?: string;
    start_date?: string;
    end_date?: string;
    session?: string;
    requested_by?: string;
    lab_name?: string;
    profile?: string;
    aup_accepted?: boolean;
    access_block?: string;
    title?: string;
    issuer?: string;
    issued_on?: string;
    exam_date?: string;
    expires_on?: string;
    credential_id?: string;
    filename?: string;
    rejections?: string[];
    target_id?: string;
    original_at?: string;
    requested_for?: string;
  };
}
export function statusError(e: unknown) {
  if (!(e instanceof ApiError)) return "Connection failed. Please try again.";
  try {
    return JSON.parse(e.detail)[0].msg as string;
  } catch {
    return e.detail;
  }
}
export function Status({ value }: { value: State }) {
  const colors = {
    pending: "bg-warning-soft text-warning ring-warning-line",
    approved: "bg-success-soft text-success ring-success-line",
    denied: "bg-danger-soft text-danger ring-danger-line",
  };
  return (
    <span
      className={
        "inline-flex whitespace-nowrap items-center gap-1.5 rounded-full ring-1 ring-inset font-semibold text-xs px-2.5 py-1 " +
        colors[value]
      }
    >
      <span className="rounded-full h-1.5 w-1.5 bg-current" />
      {states[value]}
    </span>
  );
}
export function stamp(s: string) {
  if (!s) return "Unavailable";
  return new Date(s.endsWith("Z") ? s : s + "Z").toLocaleString("en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
  });
}
export function local(s?: string, dateOnly = false) {
  return s ? s.slice(0, dateOnly ? 10 : 16).replace("T", " ") : "—";
}
export function summary(it: Item) {
  const d = it.detail;
  if (it.type === "leave")
    return [d.session, d.start_date === d.end_date ? d.start_date : d.start_date + " – " + d.end_date]
      .filter(Boolean)
      .join(" · ");
  return d.title || d.lab_name;
}
export function Category({ kind }: { kind: Kind }) {
  const [label, Icon] = types[kind];
  return (
    <span className="flex items-center gap-1.5 font-semibold">
      <Icon size={15} className="text-brand shrink-0" />
      {label}
    </span>
  );
}
export function Person({ item }: { item: Item }) {
  return (
    <div className="flex gap-2.5 items-center font-semibold lg:min-w-24">
      <span
        aria-hidden
        className="flex size-9 shrink-0 items-center justify-center rounded-full ring-2 ring-white bg-canvas text-brand text-xs"
      >
        {item.avatar || item.student_name[0]}
      </span>
      {item.student_name}
    </div>
  );
}
export function Details({ item }: { item: Item }) {
  const d = item.detail,
    day = item.type === "project_extension";
  const fields =
    item.type === "leave"
      ? { "Leave dates": summary(item), "Requested by": d.requested_by }
      : item.type === "lab_access"
        ? {
            Lab: d.lab_name,
            Profile: d.profile,
            "Acceptable use": d.aup_accepted ? "Accepted" : "No acceptance recorded",
          }
        : item.type === "certificate"
          ? {
              Certificate: d.title,
              Issuer: d.issuer,
              "Credential ID": d.credential_id,
              Issued: d.issued_on,
              Expires: d.expires_on,
              Exam: d.exam_date,
            }
          : { Assignment: d.title, Original: local(d.original_at, day), Requested: local(d.requested_for, day) };
  return (
    <div className="space-y-3">
      <dl className="space-y-2">
        {Object.entries(fields).map(([key, v]) =>
          v ? (
            <div key={key} className="flex flex-wrap justify-between gap-2">
              <dt className="text-muted">{key}</dt>
              <dd className="font-medium">{v}</dd>
            </div>
          ) : null,
        )}
      </dl>
      {item.type === "lab_access" && (
        <p className="text-ink-soft">Access only. Launch checks resource availability and quota.</p>
      )}
      {d.access_block && <p className="text-danger">{d.access_block}</p>}
      {d.reason && (
        <div>
          <h4 className="font-semibold mb-1">Reason</h4>
          <p className="whitespace-pre-wrap">{d.reason}</p>
        </div>
      )}
      {d.rejections?.length && item.status !== "denied" ? (
        <div>
          <h4 className="font-semibold">Previous proof feedback</h4>
          {d.rejections.map((n, i) => (
            <p key={i}>{n}</p>
          ))}
        </div>
      ) : null}
      {item.decided_at && (
        <div className="border-t border-line pt-3">
          <p className="text-ink-soft">
            {item.decided_by} · {stamp(item.decided_at)}
          </p>
          <strong>{item.status === "denied" ? "Rejection reason" : "Trainer remarks"}</strong>
          <p className="whitespace-pre-wrap">{item.decision_note || "No remarks"}</p>
        </div>
      )}
    </div>
  );
}
