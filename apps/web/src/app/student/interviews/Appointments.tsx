import { useEffect, useRef, useState, type ReactNode } from "react";
import { CalendarDays, CalendarPlus, Clock, UserRound, Video, X } from "lucide-react";
import { Badge, Button, Card, Select } from "@/components/ui";
import { SlotCalendar, type CalSlot } from "@/components/interviews/SlotCalendar";
import { useLanguage } from "@/lib/LanguageContext";
import { ApiError, fetchApi } from "@/lib/api";
import { useRouter } from "next/navigation";
import { clock, dateLabel, type Booking, type Interview, type Overview } from "./model";

export function Dialog({ title, close, children, wide, drawer, busy }: {
  title: string; close: () => void; children: ReactNode; wide?: boolean; drawer?: boolean; busy?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return <dialog ref={ref} aria-label={title} onCancel={event => { event.preventDefault(); if (!busy) close(); }}
    className={`overflow-y-auto overscroll-contain bg-surface text-ink shadow-pop backdrop:bg-navy/40 ${drawer
      ? "ml-auto mr-0 h-dvh max-h-dvh w-full max-w-xl"
      : "m-auto max-h-[90dvh] w-[94vw] rounded-card " + (wide ? "max-w-3xl" : "max-w-md")}`}>
    <header className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-line bg-white px-5 py-3">
      <h2 className="text-base font-semibold">{title}</h2>
      <button aria-label="Close" disabled={busy} onClick={close} className="rounded-tile p-1.5 text-muted hover:bg-line-soft"><X size={18} /></button>
    </header>
    <div className="space-y-4 p-4 text-sm sm:p-5">{children}</div>
  </dialog>;
}

export function Status({ status }: { status: Interview["status"] }) {
  const tones = { "Evaluation Pending": "warning", "No-show": "danger", "In Progress": "success",
    Evaluated: "success", Booked: "brand", Cancelled: "neutral", Scheduled: "info" } as const;
  return <Badge tone={tones[status]}>{status === "No-show" ? "Missed" : status}</Badge>;
}

function Schedule({ item }: { item: CalSlot }) {
  return <div className="flex flex-wrap gap-x-4 gap-y-2 text-label text-ink-soft [&>span]:inline-flex [&>span]:items-center [&>span]:gap-1.5 [&_svg]:text-brand">
    <span><UserRound size={15} />{item.trainer}</span>
    <span><CalendarDays size={15} />{dateLabel(item.starts_at)} · {item.time}</span>
    <span><Clock size={15} />{item.duration_min} min</span>
  </div>;
}

function joining(item: Booking) {
  if (!item.confirmed) return "Your interviewer will confirm meeting access.";
  if (item.can_join) return "The interviewer has started the meeting.";
  return `Join after your interviewer starts the meeting. Access opens at ${clock(item.join_opens_at)}.`;
}

type Action = { kind: "calendar" } | { kind: "confirm"; slot: CalSlot }
  | { kind: "details" | "cancel"; appointment: Booking };

export function Appointments({ data, refresh, notify }: {
  data: Overview; refresh: () => Promise<void>; notify: (message: string) => void;
}) {
  const { t } = useLanguage();
  const router = useRouter();
  const [action, setAction] = useState<Action>();
  const [requestedType, setFilter] = useState("");
  const [busy, setBusy] = useState<string>();
  const [error, fail] = useState("");
  const slots = data.available_slots;
  const filter = slots.some(s => s.round_type === requestedType) ? requestedType : "";
  const open = slots.filter(slot => !slot.blocked_reason);
  const invitations = slots.filter(slot => slot.invited);
  const appointments = data.my_bookings;
  const preview = !appointments.length && !invitations.length ? open[0] : undefined;
  const selected = action && "appointment" in action ? appointments.find(i => i.id === action.appointment.id) : undefined;
  const chosen = action?.kind === "confirm" ? slots.find(s => s.id === action.slot.id && s.starts_at === action.slot.starts_at) : undefined;

  function display(next?: Action) { setAction(next); fail(""); }
  async function request(kind: "join" | "cancel" | "book", id: string) {
    if (busy) return;
    setBusy(id); fail("");
    try {
      if (kind === "join") {
        const room = await fetchApi<{ session_id: string }>(`/interviews/${id}/room`, { method: "POST" });
        router.push(`/live/${room.session_id}`);
        return;
      }
      if (kind === "cancel") await fetchApi(`/student/bookings/${id}`, { method: "DELETE" });
      else await fetchApi(`/student/interview-slots/${id}/book`, { method: "POST" });
      display();
      notify(kind === "book" ? "Slot booked. Your interview is confirmed." : "Booking cancelled.");
      await refresh();
    } catch (e) {
      fail(e instanceof ApiError ? e.detail : "Unable to update the interview. Please try again.");
      await refresh();
    } finally { setBusy(undefined); }
  }

  return <Card padded={false} className="overflow-hidden border-brand-line" data-testid="upcoming">
    <div className="flex flex-wrap items-center justify-between gap-3 bg-brand-soft px-4 py-3 sm:px-5">
      <h2 className="flex items-center gap-2 text-base font-semibold text-ink"><Video size={19} className="text-brand" />Upcoming interviews</h2>
      <Button onClick={() => { setFilter(""); display({ kind: "calendar" }); }} className="max-sm:w-full" data-testid="open-booking"><CalendarPlus size={16} />Book Interview</Button>
    </div>
    <div className="divide-y divide-line">
      {appointments.map(item => <article className="flex flex-wrap items-center justify-between gap-4 p-4 sm:px-5" data-testid={`booking-${item.slot_id}`} key={item.id}>
        <div className="min-w-0 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-base font-semibold text-ink">{item.title} · {item.type_label}</h3>
            <Status status={item.status} />
          </div>
          <Schedule item={item} />
          <p className="text-xs text-muted">{joining(item)}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button className="bg-teal border-teal hover:bg-teal-hover" disabled={!item.can_join || !!busy}
            data-testid={`join-${item.interview_id}`} onClick={() => request("join", item.interview_id)}><Video size={16} />Join Interview</Button>
          <Button variant="secondary" onClick={() => display({ kind: "details", appointment: item })}>Interview Details</Button>
          {item.can_cancel && <Button variant="ghost" className="text-danger" data-testid={`cancel-${item.slot_id}`} onClick={() => display({ kind: "cancel", appointment: item })}>Cancel</Button>}
        </div>
      </article>)}
      {[...invitations, ...(preview ? [preview] : [])].map(slot => <div key={slot.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
        <div className="space-y-2">
          <h3 className="flex flex-wrap items-center gap-2 font-semibold text-ink">{slot.type_label}
            <Badge tone={slot.invited ? "info" : "success"}>{slot.invited ? "Trainer invitation" : "Next available slot"}</Badge>
          </h3>
          <Schedule item={slot} />
          <p className="text-xs text-muted">{slot.blocked_reason || (slot.invited ? "Confirm this time to book your interview." : "No interview booked yet. Review this slot or choose another time.")}</p>
        </div>
        {!slot.blocked_reason && <Button variant="secondary" data-testid={`review-${slot.id}`} onClick={() => display({ kind: "confirm", slot })}>Review slot</Button>}
      </div>)}
      {!appointments.length && !preview && !invitations.length && <p className="px-5 py-4 text-sm text-muted">No interviews booked. Available times will appear when your trainer opens a slot.</p>}
    </div>
    {error && !action && <p role="alert" className="px-5 pb-4 text-sm text-danger">{error}</p>}
    {action && <Dialog key={action.kind} title={({ calendar: "Book Interview", confirm: "Confirm booking", details: "Interview Details", cancel: "Cancel interview?" })[action.kind]}
      close={() => display()} wide={action.kind === "calendar"} busy={!!busy}>
      {action.kind === "calendar" && <div data-testid="book-slots" className="space-y-4">
        <label className="flex flex-wrap items-center gap-3 font-medium">Interview type
          <Select className="w-auto max-w-full" value={filter} onChange={e => setFilter(e.target.value)}>
            <option value="">All types</option>
            {Array.from(new Map(slots.map(s => [s.round_type, s.type_label]))).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </Select>
        </label>
        {slots.length ? <SlotCalendar key={filter} slots={slots.filter(s => !filter || s.round_type === filter)} busyId={busy || null}
          onBook={slot => display({ kind: "confirm", slot })} t={t} locale="en-IN" />
          : <p className="text-muted">No trainer slots are available in the next {data.window_days} days.</p>}
      </div>}
      {action.kind === "confirm" && <>
        <h3 className="font-semibold">{action.slot.type_label}</h3>
        <Schedule item={action.slot} />
        <p className="text-muted">{!chosen ? "This slot has changed or is unavailable. Choose another time." : chosen.blocked_reason || `You can cancel more than ${data.cancel_cutoff_hours} hours before the start.`}</p>
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" disabled={!!busy} onClick={() => display({ kind: "calendar" })}>Other times</Button>
          <Button data-testid="confirm-booking" disabled={!chosen || !!chosen.blocked_reason || !!busy} onClick={() => request("book", action.slot.id)}>Confirm booking</Button>
        </div>
      </>}
      {"appointment" in action && (selected ? <>
        <div className="flex flex-wrap items-center gap-2 font-semibold">{selected.title} · {selected.type_label}<Status status={selected.status} /></div>
        <Schedule item={selected} />
        {action.kind === "details" ? <>
          <p>{joining(selected)}</p>
          <p className="text-muted">Meeting access closes at {clock(selected.join_closes_at)}. Cancellations close {data.cancel_cutoff_hours} hours before the scheduled start.</p>
          {selected.can_cancel && <Button variant="secondary" onClick={() => display({ kind: "cancel", appointment: selected })}>Cancel booking</Button>}
        </> : <>
          <p>{!selected.can_cancel ? "This booking can no longer be cancelled." : selected.starts_at !== action.appointment.starts_at
            ? "The time changed. Check the new appointment before cancelling." : "Cancelling releases this time for another booking."}</p>
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="secondary" disabled={!!busy} onClick={() => display()}>Keep booking</Button>
            <Button variant="danger" data-testid="confirm-cancel" disabled={!!busy || !selected.can_cancel || selected.starts_at !== action.appointment.starts_at}
              onClick={() => request("cancel", selected.id)}>Cancel booking</Button>
          </div>
        </>}
      </> : <p>This appointment is no longer upcoming.</p>)}
      {error && <p role="alert" className="text-danger">{error}</p>}
    </Dialog>}
  </Card>;
}
