/**
 * Mock session events (labs.ws.md §1): what the server would push over the events socket, worked out from the mock
 * database once a second. It sends `state` on any change, `resources` every 5 s, `trainer_message`, the
 * `idle_warning` of the idle-warning preset (and stops the lab if nobody answers), and for assessments the
 * `auto_submit_warning` at 5 and 1 minutes and the auto-submit at 0:00 (`submitted`). AI Notebook: `kernel_died`
 * when the mock lab kills a kernel, `resources.kernelMemMb`, and a running cell counts as activity (no idle warning).
 */
import type { EventsStatus, SessionEventMsg, SessionEvents } from "../transport/events";
import { MIN, mockNow } from "./clock";
import { attemptFor, db, findAssessment, machineFor, notebookBusy, sessionIsLive, sessionView, stopSession, gradeAndSubmit } from "./db";
import { TRAINER } from "./fixtures";
import { getPreset } from "./presets";

export const IDLE_WARNING_AFTER_MS = 2000;

class MockEvents implements SessionEvents {
  private eventCb: (e: SessionEventMsg) => void = () => {};
  private statusCb: (s: EventsStatus) => void = () => {};
  private timer?: ReturnType<typeof setInterval>;
  private lastKey = "";
  private lastCloud: string | undefined;
  private lastMessageAt?: string;
  private links = new Set<string>();
  private askedFor = new Set<string>();
  private ticks = 0;

  constructor(private sessionId: string) {}

  start(): void {
    this.statusCb("connecting");
    if (!db.sessions.has(this.sessionId)) { this.statusCb("failed"); return; }
    this.statusCb("open");
    this.tick();
    this.timer = setInterval(() => this.tick(), 1000);
  }

  private emit(e: SessionEventMsg): void { this.eventCb(e); }

  tick(): void {
    const s = db.sessions.get(this.sessionId);
    if (!s) return;
    this.ticks += 1;
    const now = mockNow();
    const live = sessionIsLive(s);

    // idle stop: warned 5 minutes before it happens; keepalive (I'm here) calls it off
    if (live && getPreset() === "idle-warning" && s.mode === "practice" && !s.idleWarned) {
      const view = sessionView(s);
      if (view.state === "running" && view.startedAt && now - Date.parse(view.startedAt) >= IDLE_WARNING_AFTER_MS && !notebookBusy(s.sessionId)) {
        s.idleWarned = true;
        s.idle = { stopsAt: now + 5 * MIN };
        this.emit({ t: "idle_warning", idleMin: 15, stopsAt: new Date(s.idle.stopsAt).toISOString() });
      }
    }
    if (live && s.idle && now >= s.idle.stopsAt) { stopSession(s, "idle"); s.idle = undefined; }

    // assessment clock: warnings at 5 and 1 minutes, auto-submit at 0:00
    if (s.mode === "assessment" && s.assessmentId && s.deadlineAt !== undefined) {
      const a = findAssessment(s.assessmentId);
      const att = attemptFor(s.assessmentId);
      if (a && att && !att.submission && att.sessionId === s.sessionId && live) {
        const left = Math.ceil((s.deadlineAt - now) / 1000);
        s.warned ??= [];
        // only the most urgent warning due (a late start under a minute gets "1 minute left", not both)
        const due = [300, 60].filter((mark) => left <= mark && left > 0 && !s.warned!.includes(mark));
        if (due.length) {
          s.warned.push(...due);
          this.emit({ t: "auto_submit_warning", secondsLeft: Math.min(...due) });
        }
        // graded as saved: AI Notebook checks run the saved notebook first, so the result comes a few seconds later
        if (left <= 0 && !s.autoSubmitted) {
          s.autoSubmitted = true;
          void gradeAndSubmit(a, att, true).then((result) => this.emit({ t: "submitted", result, auto: result.auto }));
        }
      }
    }

    const view = sessionView(s);
    const key = [view.state, view.endReason, view.expiresAt, view.deadlineAt, view.canExtend, view.terminals.length].join("|");
    if (key !== this.lastKey) { this.lastKey = key; this.emit({ t: "state", session: view }); }
    if (view.trainerMessage && view.trainerMessage.at !== this.lastMessageAt) {
      this.lastMessageAt = view.trainerMessage.at;
      if (this.ticks > 1) this.emit({ t: "trainer_message", from: view.trainerMessage.from, text: view.trainerMessage.text });
    }
    // the trainer's view: started and ended, and requests to view (decision 4)
    const links = new Set([...db.spectateLinks.entries()].filter(([, l]) => l.sessionId === s.sessionId).map(([id]) => id));
    for (const id of links) if (!this.links.has(id)) this.emit({ t: "spectate_started", trainerName: TRAINER.name, linkId: id, startedAt: new Date(now).toISOString() });
    for (const id of this.links) if (!links.has(id)) this.emit({ t: "spectate_ended", linkId: id });
    this.links = links;
    for (const [requestId, r] of db.viewRequests) {
      if (r.sessionId !== s.sessionId || r.status || this.askedFor.has(requestId) || now - r.createdAt > 60_000) continue;
      this.askedFor.add(requestId);
      this.emit({ t: "view_request", requestId, trainerName: TRAINER.name, expiresAt: new Date(r.createdAt + 60_000).toISOString() });
    }

    for (const d of db.kernelDeaths.get(s.sessionId)?.splice(0) ?? []) this.emit({ t: "kernel_died", kernelId: d.kernelId, reason: d.reason });
    // Cloud: a command that changed the cloud sends `resources` at once with `cloudChanged` (labs.ws.md), so the
    // Console and the cost line refresh without waiting for their 5 s poll
    const cloud = machineFor(s.sessionId)?.cloud;
    const cloudNow = cloud ? JSON.stringify(cloud.resources()) : undefined;
    const cloudChanged = this.lastCloud !== undefined && cloudNow !== this.lastCloud;
    this.lastCloud = cloudNow;
    if (view.resources && (this.ticks % 5 === 0 || cloudChanged)) {
      const r = view.resources;
      this.emit({
        t: "resources", cpuPct: r.cpuPct, memMb: r.memMb, diskMb: r.diskMb, ...(r.kernelMemMb !== undefined ? { kernelMemMb: r.kernelMemMb } : {}),
        ...(r.cloudResourceCount !== undefined ? { cloudResourceCount: r.cloudResourceCount } : {}), ...(cloudChanged ? { cloudChanged: true } : {}),
      });
    }
    if (!live) this.close();
  }

  onEvent(cb: (e: SessionEventMsg) => void): void { this.eventCb = cb; }
  onStatus(cb: (s: EventsStatus) => void): void { this.statusCb = cb; }
  close(): void { clearInterval(this.timer); this.timer = undefined; }
}

export function createMockEvents(sessionId: string): SessionEvents {
  return new MockEvents(sessionId);
}

