"use client";

/**
 * What the student sees about the trainer's live view (risk 3): a banner while the trainer watches, and for practice
 * labs the "asks to view" dialog with Allow and Decline and the 60 s countdown (decision 4).
 */
import { useEffect, useState } from "react";
import { Eye } from "lucide-react";
import { fill, labsCopy } from "@/components/labs/copy";
import { labsApi } from "../../api/endpoints";
import { fmtTime } from "../../lib/format";
import { labButton } from "../common/buttons";
import LabDialog from "../common/LabDialog";
import { mmss } from "./IdleDialog";

const c = labsCopy.viewing;

export function ViewingBanner({ trainerName, startedAt }: { trainerName: string; startedAt: string }) {
  return (
    <p role="status" className="flex items-center gap-2 bg-info-soft px-4 py-2 text-label text-info" data-testid="viewing-banner">
      <Eye className="h-4 w-4 flex-shrink-0" aria-hidden />{fill(c.banner, { name: trainerName, time: fmtTime(startedAt) })}
    </p>
  );
}

export function ViewRequestDialog({ requestId, trainerName, expiresAt, skewMs, onDone }: {
  requestId: string; trainerName: string; expiresAt: string; skewMs: number; onDone: () => void;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const left = Date.parse(expiresAt) - (now + skewMs);
  useEffect(() => { if (left <= 0) onDone(); }, [left, onDone]);

  const answer = (accept: boolean) => {
    labsApi.respondToViewRequest(requestId, accept).catch(() => { /* expired: nothing to do */ });
    onDone();
  };
  return (
    <LabDialog title={fill(c.ask_title, { name: trainerName })} onClose={() => answer(false)} testId="view-request-dialog"
      actions={<>
        <button type="button" className={labButton.secondary} onClick={() => answer(false)} data-testid="view-decline">{c.decline}</button>
        <button type="button" className={labButton.action} onClick={() => answer(true)} data-testid="view-allow">{c.allow}</button>
      </>}>
      <p>{fill(c.ask_body, { left: mmss(left) })}</p>
    </LabDialog>
  );
}
