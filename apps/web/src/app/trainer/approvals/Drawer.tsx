"use client";
import { useEffect, useRef, useState } from "react";
import { Check, FileText, X } from "lucide-react";
import { CertificatePreview } from "@/components/CertificatePreview";
import { Dialog } from "@/components/portfolio/Showcase";
import {
  Category,
  Details,
  Person,
  Status,
  stamp,
  statusError,
  summary,
  types,
  type Item,
} from "@/components/StudentRequests";
import { field, primary, secondary } from "@/components/workspaceStyles";
import { fetchApi } from "@/lib/api";

type Decision = "approve" | "deny";
export function Drawer({
  item,
  items,
  close,
  done,
}: {
  item: Item;
  items: Item[];
  close: () => void;
  done: (status: string) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [note, setNote] = useState("");
  const [decision, setDecision] = useState<Decision>();
  const [error, setError] = useState("");
  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  const previous = items
    .filter((i) => i.student_id === item.student_id && i.id !== item.id && i.requested_at <= item.requested_at)
    .sort((a, b) => b.requested_at.localeCompare(a.requested_at));
  const pending = item.status === "pending";
  const reject = decision === "deny";
  const cert = item.type === "certificate";
  const stale = !items.some(
    (i) => i.id === item.id && i.status === item.status && i.requested_at === item.requested_at,
  );
  useEffect(() => {
    const node = ref.current!;
    node.showModal();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      node.close();
      document.body.style.overflow = overflow;
    };
  }, []);
  function ask(value: Decision) {
    if (value === "deny" && !note.trim()) {
      setError("Enter a rejection reason.");
      ref.current?.querySelector("textarea")?.focus();
      return;
    }
    setError("");
    setDecision(value);
  }
  async function submit() {
    if (busy || !decision || stale) return;
    setBusy(true);
    const route =
      item.type === "lab_access" ? "labs" : cert ? "certificates" : item.type === "leave" ? "leave" : "changes";
    try {
      await fetchApi("/trainer/approvals/" + route + "/" + encodeURIComponent(item.id), {
        method: "POST",
        body: JSON.stringify({
          decision,
          [route === "labs" ? "reason" : "note"]: note.trim() || null,
          ...(cert ? { submission: item.requested_at } : {}),
        }),
      });
      done(reject ? "rejected" : "approved");
    } catch (e) {
      setError(statusError(e));
      setBusy(false);
      setDecision(undefined);
    }
  }
  return (
    <>
      <dialog
        ref={ref}
        aria-labelledby="request-heading"
        onCancel={(e) => {
          e.preventDefault();
          if (!busy) close();
        }}
        className="ml-auto mr-0 inset-y-0 h-dvh max-h-dvh w-full max-w-[min(100vw,32rem)] bg-white text-ink shadow-pop backdrop:bg-slate-950/40 overscroll-contain text-[13px] [overflow-wrap:anywhere] [--color-brand:#1E6FD9]"
      >
        <header className="sticky top-0 z-10 bg-white flex items-center justify-between gap-2 border-b border-line px-5 py-4">
          <div>
            <h2 id="request-heading" className="font-semibold text-lg">
              {pending ? "Review request" : "Request details"}
            </h2>
            <p className="text-xs text-slate-500 font-mono">{item.id}</p>
          </div>
          <button className={secondary} aria-label="Close drawer" disabled={busy} onClick={close}>
            <X size={16} />
          </button>
        </header>
        <div className="p-5 space-y-5">
          <div className="bg-canvas p-4 rounded-card space-y-2">
            <div className="flex items-center gap-2 justify-between">
              <Person item={item} />
              <Status value={item.status} />
            </div>
            <p>{item.batch}</p>
            <p className="text-slate-600">Training program · {item.program || "Not recorded"}</p>
          </div>
          <div className="flex justify-between gap-3 flex-wrap">
            <Category kind={item.type} />
            <span className="text-slate-500">Submitted {stamp(item.requested_at)}</span>
          </div>
          <Details item={item} />
          <div className="border-t border-line pt-4">
            <h3 className="font-semibold mb-2">Supporting documents</h3>
            {cert ? (
              <button className={secondary} data-testid="view-proof" onClick={() => setPreview(true)}>
                <FileText size={16} />
                {item.detail.filename || "View proof"}
              </button>
            ) : (
              <p className="text-slate-500">None attached</p>
            )}
          </div>
          {previous.length > 0 && (
            <details className="border-y border-line py-3">
              <summary className="cursor-pointer font-semibold">Previous requests ({previous.length})</summary>
              {previous.map((i) => (
                <div key={i.id} className="py-2 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <Category kind={i.type} />
                    <Status value={i.status} />
                  </div>
                  <p>{summary(i)}</p>
                  <p className="text-slate-500">
                    {stamp(i.requested_at)} · {i.id}
                  </p>
                  <p>{i.decision_note}</p>
                </div>
              ))}
            </details>
          )}
          {pending && (
            <label className="block font-semibold">
              Trainer remarks <span className="text-xs font-normal text-slate-500">(required to reject)</span>
              <textarea
                rows={3}
                data-testid="deny-note"
                className={field + " mt-2"}
                value={note}
                maxLength={cert ? 500 : 1000}
                onChange={(e) => {
                  setError("");
                  setNote(e.target.value);
                }}
              />
            </label>
          )}
          {cert && pending && <p className="text-slate-600">Review the current proof before approving.</p>}
          {stale && <p role="alert">This request has changed. Close and reopen it to see the latest details.</p>}
          {error && (
            <p role="alert" className="text-danger">
              {error}
            </p>
          )}
        </div>
        {pending && (
          <footer className="sticky bottom-0 bg-white border-t border-line p-4 flex gap-3">
            <button
              disabled={busy || stale}
              data-testid="deny"
              className={secondary + " flex-1 text-red-700! border-red-200!"}
              onClick={() => ask("deny")}
            >
              <X size={16} /> Reject
            </button>
            <button
              disabled={busy || stale || !!item.detail.access_block}
              data-testid="approve"
              className={primary + " flex-1"}
              onClick={() => ask("approve")}
            >
              <Check size={16} /> Approve
            </button>
          </footer>
        )}
      </dialog>
      {preview && (
        <CertificatePreview
          path={"/trainer/certificates/" + item.id + "/proof"}
          title={item.detail.title || "Certificate evidence"}
          close={() => setPreview(false)}
        />
      )}
      {decision && (
        <Dialog
          title={reject ? "Reject request?" : "Approve request?"}
          close={() => setDecision(undefined)}
          busy={busy}
        >
          <strong>
            {item.student_name} · {types[item.type][0]}
          </strong>
          <p>{summary(item)}</p>
          {note.trim() && <p className="whitespace-pre-wrap">{note}</p>}
          {stale && <p role="alert">Request changed. Reopen the request.</p>}
          <div className="flex justify-end gap-3">
            <button className={secondary} disabled={busy} onClick={() => setDecision(undefined)}>
              Cancel
            </button>
            <button
              className={primary + (reject ? " bg-red-700!" : "")}
              disabled={busy || stale}
              data-testid={decision + "-confirm"}
              onClick={submit}
            >
              {busy ? "Saving…" : reject ? "Confirm rejection" : "Confirm approval"}
            </button>
          </div>
        </Dialog>
      )}
    </>
  );
}
