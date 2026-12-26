import { useEffect, useState } from "react";
import Link from "next/link";
import { BadgeCheck, FileUp } from "lucide-react";
import { Dialog } from "@/components/portfolio/Showcase";
import { ApiError, fetchApi } from "@/lib/api";

export interface Cert {
  id: string; title: string; issuer: string; type: string; status: string; verification: string;
  issued_on: string | null; expires_on: string | null; expired: boolean; exam_date: string | null;
  past_exam: boolean; verify_code: string | null; credential_id: string | null; has_proof: boolean;
  image_proof: boolean; decision_note: string | null; voucher_code: string | null; can_delete: boolean;
}

type Review = {status: string; at: string | null; note?: string};
type Verified = Cert & {history: Review[]};
export const root = "/student/certificates";
export const primary = "inline-flex justify-center items-center gap-2 rounded-tile bg-brand px-4 py-2 text-label font-semibold text-white hover:bg-brand-hover disabled:opacity-50";
export const format = (date: string | null) => date ? new Date(date + "T00:00:00").toLocaleDateString("en-GB", {day:"numeric", month:"short", year:"numeric"}) : "Not provided";
export const failure = (e: unknown) => e instanceof ApiError ? e.detail : "Something went wrong. Please try again.";
export const endpoint = (c: Cert) => root + "/" + encodeURIComponent(c.id);
const input = "mt-1 block w-full rounded-tile border border-line-strong bg-white px-3 py-2 text-body font-normal focus:outline-brand";

export function Upload({cert, close, saved}: {cert?: Cert; close: () => void; saved: () => void}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const exam = cert?.type === "exam";
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const file = form.get("file");
    if ((!cert && (String(form.get("title")).trim().length < 3 || String(form.get("issuer")).trim().length < 2 || !form.get("issued_on"))) ||
        !(file instanceof File) || !file.size) return setError("Complete the required fields and choose the proof file.");
    if (file.size > 5 * 1024 * 1024) return setError("The file is larger than 5 MB.");
    if (!form.get("issued_on")) form.delete("issued_on");
    if (!form.get("expires_on")) form.delete("expires_on");
    setBusy(true);
    setError("");
    try {
      await fetchApi(cert ? endpoint(cert) + "/proof" : root, {method: "POST", body: form});
      saved();
    } catch (e) { setError(failure(e)); setBusy(false); }
  }
  return <Dialog title={exam ? "Upload exam result" : cert ? "Resubmit certificate" : "Add Certificate"} close={close} busy={busy}>
    <form data-testid="cert-form" onSubmit={submit} noValidate className="space-y-4 text-label font-medium">
      {cert && <p className="font-semibold text-heading">{cert.title} · {cert.issuer}</p>}
      <p className="font-normal text-ink-soft">Your assigned trainer will review the file. Only approved credentials appear in Portfolio.</p>
      {cert?.decision_note && <p className="text-danger">{cert.decision_note}</p>}
      {!cert && <>
        <label className="block">Certificate name<input className={input} name="title" required minLength={3} maxLength={255} data-testid="cert-title"/></label>
        <label className="block">Issuing organization<input className={input} name="issuer" required minLength={2} maxLength={128} data-testid="cert-issuer"/></label>
      </>}
      {(!cert || exam) && <div className="grid gap-3 sm:grid-cols-2">
        <label>Issue date{exam && " (if awarded)"}<input className={input} type="date" name="issued_on" defaultValue={cert?.issued_on || ""} required={!exam} data-testid="cert-date"/></label>
        <label>Expiry date (optional)<input className={input} type="date" name="expires_on" defaultValue={cert?.expires_on || ""}/></label>
      </div>}
      <label className="block">Credential ID or verification URL (optional)
        <input className={input} name="credential_id" maxLength={128} defaultValue={cert?.credential_id || ""}/>
      </label>
      <label className="block rounded-tile bg-brand-soft border border-dashed border-brand-line p-4">
        <span className="flex gap-2 items-center text-brand"><FileUp size={17}/>{exam ? "Exam result" : "Certificate proof"}</span>
        <input type="file" name="file" required accept="application/pdf,image/png,image/jpeg" data-testid={cert ? "cert-proof-input" : "cert-file"}
          className="block my-2 w-full file:mr-3 file:rounded-tile file:bg-white file:border file:border-line file:px-3 file:py-1.5"/>
        <span className="text-caption text-ink-soft">PDF, PNG or JPEG · Maximum 5 MB</span>
      </label>
      {error && <p role="alert" data-testid="certs-error" className="text-danger">{error}</p>}
      <div className="flex justify-end gap-4">
        <button type="button" disabled={busy} onClick={close}>Cancel</button>
        <button className={primary} disabled={busy} data-testid="cert-submit">{busy ? "Sending…" : "Submit for review"}</button>
      </div>
    </form>
  </Dialog>;
}

export function Verification({id, close}: {id: string; close: () => void}) {
  const [record, setRecord] = useState<Verified>();
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    fetchApi<Verified>(root + "/" + encodeURIComponent(id) + "/verify").then(data => {
      if (active) setRecord(data);
    }).catch(e => { if (active) setError(failure(e)); });
    return () => { active = false; };
  }, [id]);
  return <Dialog title="Credential verification" close={close}>
    {error ? <p role="alert">{error}</p> : !record ? <p>Checking the IREP record…</p> : <>
      <div className="p-4 bg-brand-soft rounded-tile">
        <h3 className="font-semibold text-heading">{record.title}</h3>
        <p>{record.issuer}</p>
        <p className="flex gap-2 items-center font-semibold mt-3" data-testid="verification-status">
          {record.status === "earned" && !record.expired && <BadgeCheck className="text-success" size={18}/>}
          {record.verification}{record.expired && " · Expired"}
        </p>
      </div>
      <p>Credential ID or URL · {record.credential_id || "Not provided"}</p>
      {record.verify_code && <p>IREP verification code · {record.verify_code}</p>}
      <p>Issued · {format(record.issued_on)}{record.expires_on && " · Expires " + format(record.expires_on)}</p>
      {record.type !== "course" && <p className="text-ink-soft">IREP records the trainer’s evidence review. Independent verification by the issuer has not been recorded.</p>}
      {record.history.length > 0 && <div>
        <h3 className="font-semibold mb-2">Review history</h3>
        {record.history.map((item,i) => <div key={i} className="border-l-2 border-brand-line pl-3 py-1">
          <span className="capitalize">{item.status === "earned" ? "Approved" : item.status}</span>
          {item.at && <span className="text-muted"> · {new Date(item.at+"Z").toLocaleString("en-GB")}</span>}
          {item.note && <p>{item.note}</p>}
        </div>)}
      </div>}
    </>}
  </Dialog>;
}

export function Share({token, close}: {token: string | null; close: () => void}) {
  const [message, setMessage] = useState("");
  const link = token ? window.location.origin + "/portfolio/" + encodeURIComponent(token) + "#certificates" : "";
  return <Dialog title="Share via Portfolio" close={close}>
    <p>Anyone with your Portfolio link can see all earned credentials, your public profile and selected projects. Proof files and review notes stay private.</p>
    {link && <>
      <input aria-label="Portfolio link" className={input} value={link} readOnly onFocus={e => e.target.select()}/>
      <button className={primary} onClick={async () => {
        try { await navigator.clipboard.writeText(link); setMessage("Portfolio link copied."); }
        catch { setMessage("Select the link above to copy it manually."); }
      }}>Copy Portfolio link</button>
      <p role="status">{message}</p>
    </>}
    <Link className="block text-brand font-semibold" href="/student/portfolio">{link ? "Manage sharing" : "Set up sharing in Portfolio"}</Link>
  </Dialog>;
}
