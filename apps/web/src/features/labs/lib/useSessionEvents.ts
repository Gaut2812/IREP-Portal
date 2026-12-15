"use client";

/**
 * Listens to a session's events socket and keeps the cached session up to date (state, timer, resources,
 * trainer message). The one-off events a screen shows (idle warning, time warnings, submitted, deadline extended,
 * broadcast, notices) come back as state. `connected` false means: poll instead (labs.ws.md fallback).
 */
import { useCallback, useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { labsApi } from "../api/endpoints";
import { labsKeys } from "../api/queries";
import type { LabSession, SubmissionResult } from "../api/schemas";
import { connectSessionEvents, type SessionEventMsg } from "../transport/events";

export interface SessionEventState {
  connected: boolean;
  idle?: { stopsAt: string; idleMin: number };
  secondsLeftWarning?: number;
  submitted?: { result: SubmissionResult; auto: boolean };
  extended?: { addedMin: number; by: "trainer" | "outage"; trainerName?: string };
  broadcast?: { from: string; text?: string; addMinutes?: number };
  interrupted?: boolean;
  notice?: { level: "info" | "warn" | "error"; message: string };
  /** The trainer is watching (read-only); shown as a banner while it lasts. */
  viewing?: { trainerName: string; linkId: string; startedAt: string };
  /** The trainer asks to view a practice lab (decision 4). */
  viewRequest?: { requestId: string; trainerName: string; note?: string; expiresAt: string };
  /** AI Notebook: the lab killed a kernel (out of memory, or a crash). */
  kernelDied?: { kernelId: string; reason: "oom" | "crash" };
}

export function useSessionEvents(sessionId: string, enabled = true) {
  const qc = useQueryClient();
  const [st, setSt] = useState<SessionEventState>({ connected: false });

  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    let conn: Awaited<ReturnType<typeof connectSessionEvents>> | undefined;
    const key = labsKeys.session(sessionId);
    const patch = (p: Partial<LabSession>) => qc.setQueryData<LabSession>(key, (old) => (old ? { ...old, ...p } : old));
    const ticket = async () => (qc.getQueryData<LabSession>(key) ?? await labsApi.session(sessionId)).eventsTicket;

    const onEvent = (e: SessionEventMsg) => {
      switch (e.t) {
        case "state": qc.setQueryData(key, e.session); break;
        case "timer": patch({ expiresAt: e.expiresAt }); break;
        case "resources": {
          const old = qc.getQueryData<LabSession>(key)?.resources;
          if (old) {
            patch({ resources: {
              ...old, cpuPct: e.cpuPct, memMb: e.memMb, diskMb: e.diskMb,
              ...(e.kernelMemMb !== undefined ? { kernelMemMb: e.kernelMemMb } : {}),
              ...(e.cloudResourceCount !== undefined ? { cloudResourceCount: e.cloudResourceCount } : {}),
            } });
          }
          // a command changed the cloud: the Console, Cost and the bar's summary read it again now
          if (e.cloudChanged) qc.invalidateQueries({ queryKey: labsKeys.cloud(sessionId) });
          break;
        }
        case "trainer_message": patch({ trainerMessage: { from: e.from, text: e.text, at: new Date().toISOString() } }); break;
        case "idle_warning": setSt((s) => ({ ...s, idle: { stopsAt: e.stopsAt, idleMin: e.idleMin } })); break;
        case "auto_submit_warning": setSt((s) => ({ ...s, secondsLeftWarning: e.secondsLeft })); break;
        case "submitted":
          setSt((s) => ({ ...s, submitted: { result: e.result, auto: e.auto } }));
          qc.invalidateQueries({ queryKey: labsKeys.all });
          break;
        case "deadline_extended":
          patch({ deadlineAt: e.deadlineAt });
          setSt((s) => ({ ...s, extended: { addedMin: e.addedMin, by: e.by, trainerName: e.trainerName }, secondsLeftWarning: undefined }));
          break;
        case "attempt_interrupted": setSt((s) => ({ ...s, interrupted: true })); break;
        case "broadcast": setSt((s) => ({ ...s, broadcast: { from: e.from, text: e.text, addMinutes: e.addMinutes } })); break;
        case "notice": setSt((s) => ({ ...s, notice: { level: e.level, message: e.message } })); break;
        case "spectate_started": setSt((s) => ({ ...s, viewing: { trainerName: e.trainerName, linkId: e.linkId, startedAt: e.startedAt } })); break;
        case "spectate_ended": setSt((s) => (s.viewing?.linkId === e.linkId ? { ...s, viewing: undefined } : s)); break;
        case "kernel_died": setSt((s) => ({ ...s, kernelDied: { kernelId: e.kernelId, reason: e.reason } })); break;
        case "view_request": setSt((s) => ({ ...s, viewRequest: { requestId: e.requestId, trainerName: e.trainerName, note: e.note, expiresAt: e.expiresAt } })); break;
        default: break;
      }
    };

    connectSessionEvents(sessionId, ticket).then((c) => {
      if (!alive) { c.close(); return; }
      conn = c;
      c.onEvent(onEvent);
      c.onStatus((status) => setSt((s) => ({ ...s, connected: status === "open" })));
      c.start();
    }).catch(() => setSt((s) => ({ ...s, connected: false })));
    return () => { alive = false; conn?.close(); };
  }, [sessionId, enabled, qc]);

  const dismiss = useCallback((k: keyof Omit<SessionEventState, "connected">) => setSt((s) => ({ ...s, [k]: undefined })), []);
  return { ...st, dismiss };
}
