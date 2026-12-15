"use client";

/**
 * "Still there?" (UI reference p6): shown on the `idle_warning` event with a live countdown to `stopsAt`.
 * "I'm here" posts a keepalive; "Stop now" stops the lab. Typing in the terminal also counts as being there.
 */
import { useEffect, useState } from "react";
import { fill, labsCopy } from "@/components/labs/copy";
import { labsApi } from "../../api/endpoints";
import { labButton } from "../common/buttons";
import LabDialog from "../common/LabDialog";

const c = labsCopy.idle;

export function mmss(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export default function IdleDialog({ sessionId, stopsAt, idleMin, skewMs, onHere, onStop }: {
  sessionId: string; stopsAt: string; idleMin: number; skewMs: number; onHere: () => void; onStop: () => void;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const left = Date.parse(stopsAt) - (now + skewMs);
  const [before, after] = fill(c.body, { min: idleMin, left: "\u0000" }).split("\u0000");

  const here = () => {
    labsApi.keepAlive(sessionId).catch(() => { /* the next event says if it stopped */ });
    onHere();
  };

  return (
    <LabDialog eyebrow={c.eyebrow} title={c.title} onClose={here} testId="idle-dialog"
      actions={<>
        <button type="button" className={labButton.secondary} onClick={onStop} data-testid="idle-stop">{c.stop_now}</button>
        <button type="button" className={labButton.action} onClick={here} data-autofocus data-testid="idle-here">{c.here}</button>
      </>}>
      <p>
        {before}
        <span className="font-semibold tabular-nums text-ink" aria-live="off" data-testid="idle-countdown">{mmss(left)}</span>
        {after}
      </p>
    </LabDialog>
  );
}
