"use client";

import { useCallback, useEffect, useState } from "react";
import { Award, BadgeCheck, Building2, CalendarDays, Clock3, Download, Eye, FileUp, Plus, Share2, ShieldCheck, Ticket } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { RoleGuard } from "@/components/RoleGuard";
import { ConfirmDelete, DeleteButton } from "@/components/ui";
import { CertificatePreview, usePrivateFile } from "@/components/CertificatePreview";
import { fetchApi, fetchBlob } from "@/lib/api";
import { type Cert, endpoint, failure, format, primary, root, Share, Upload, Verification } from "./CredentialDialogs";

const stats = [
  ["earned", "Earned certificates", BadgeCheck, "text-success bg-success-faint"],
  ["pending_proof", "Pending verification", Clock3, "text-warning bg-warning-faint"],
  ["upcoming", "Upcoming exams", CalendarDays, "text-brand bg-brand-soft"],
  ["external", "External certificates", Building2, "text-violet bg-violet-soft"],
] as const;
const filters = ["All certificates", "Earned certificates", "External certificates", "Certification exams"] as const;
type Filter = typeof filters[number];
type Data = {
  certificates: Cert[];
  counts: Record<typeof stats[number][0], number>;
  sharing: {allowed: boolean; token: string | null};
};
type Action = {kind:"upload"; cert?: Cert} | {kind:"preview" | "delete"; cert: Cert} | {kind:"verify"; id: string} | {kind:"share"};
const action = "inline-flex items-center justify-center gap-1.5 rounded-tile px-2 py-2 text-label font-semibold text-brand hover:bg-brand-soft";
const card = "min-w-0 rounded-card border border-line bg-white shadow-card [overflow-wrap:anywhere]";

function Thumbnail({cert}: {cert: Cert}) {
  const file = usePrivateFile(cert.image_proof ? endpoint(cert) + "/proof" : undefined);
  const [broken, setBroken] = useState(false);
  if (file?.url && !broken) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={file.url} alt="" onError={() => setBroken(true)} className="w-24 h-18 rounded-tile border border-line object-contain"/>;
  }
  return <div aria-hidden className="relative overflow-hidden w-24 h-18 rounded-tile border border-brand-line p-1 bg-linear-to-br from-white via-brand-soft to-info-soft text-brand">
    <div className="h-full border border-brand-line grid place-content-center justify-items-center gap-1">
      <Award size={24} strokeWidth={1.6}/>
      <span className="h-0.5 w-11 bg-brand/50"/><span className="h-0.5 w-7 bg-brand/25"/>
    </div>
    <span className="absolute -right-5 -top-5 w-10 h-10 rotate-45 bg-brand"/>
    <span className="absolute -bottom-5 -left-5 w-10 h-10 rotate-45 bg-brand"/>
  </div>;
}

function Status({cert}: {cert: Cert}) {
  const tone = cert.expired || ["rejected","revoked"].includes(cert.status) ? "text-danger bg-danger-faint" :
    cert.status === "earned" ? "text-success bg-success-faint" : "text-warning bg-warning-faint";
  return <span data-testid="cert-status" className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-caption font-semibold ${tone}`}>
    {cert.status === "earned" && !cert.expired && <BadgeCheck size={14}/>}{cert.expired ? "Expired" : cert.verification}
  </span>;
}

function Details({name, value}: {name:string; value: string}) {
  return <div className="min-w-0"><dt className="text-muted text-caption">{name}</dt><dd className="font-medium">{value}</dd></div>;
}

export default function StudentCertificatesPage() {
  const [data, setData] = useState<Data>();
  const [filter, setFilter] = useState<Filter>("All certificates");
  const [modal, open] = useState<Action>();
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const close = () => open(undefined);
  const load = useCallback(async () => {
    setError("");
    try { setData(await fetchApi<Data>(root)); }
    catch (e) { setError(failure(e)); }
  }, []);
  useEffect(() => {
    void load();
    const id = new URLSearchParams(window.location.search).get("verify");
    if (id) open({kind:"verify", id});
  }, [load]);

  async function download(cert: Cert) {
    setError("");
    try {
      const url = URL.createObjectURL(await fetchBlob(endpoint(cert) + "/download"));
      const a = document.createElement("a");
      a.href = url;
      a.download = (cert.title.replace(/[^a-z0-9]+/gi, "-") || "certificate") + ".pdf";
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch (e) { setError(failure(e)); }
  }

  function actions(c: Cert) {
    return <div className="flex flex-wrap items-center gap-x-1">
      {(c.has_proof || c.status === "earned") && <button className={action} onClick={() => open({kind:"preview", cert:c})}><Eye size={16}/>Preview</button>}
      {c.status === "earned" && <button className={action} data-testid={"cert-download-" + c.id} onClick={() => download(c)}><Download size={16}/>Download</button>}
      {c.status !== "scheduled" && <button className={action} onClick={() => open({kind:"verify", id:c.id})}><ShieldCheck size={16}/>Verify</button>}
      {c.status === "earned" && data?.sharing.allowed && <button className={action} onClick={() => open({kind:"share"})}><Share2 size={16}/>Share</button>}
      {["scheduled","rejected"].includes(c.status) && c.type !== "course" &&
        <button className={primary} onClick={() => open({kind:"upload", cert:c})}><FileUp size={16}/>{c.status === "scheduled" ? "Upload result" : "Resubmit"}</button>}
      {c.can_delete && <DeleteButton onClick={() => open({kind:"delete",cert:c})} className="ml-auto" testId={"cert-delete-" + c.id}/>}
    </div>;
  }

  const rows = data?.certificates || [];
  const certificates = rows.filter(c => {
    if (filter === "Certification exams") return false;
    if (filter === "External certificates") return c.type === "external";
    if (filter === "Earned certificates") return c.status === "earned";
    return c.type !== "exam" || c.status === "earned";
  });
  const exams = rows.filter(c => c.type === "exam" && (filter === "Certification exams" ||
    (filter === "All certificates" && c.status !== "earned"))).sort((a,b) => (a.exam_date || "").localeCompare(b.exam_date || ""));
  const add = <button className={primary} onClick={() => open({kind:"upload"})}><Plus size={17}/>Add Certificate</button>;
  return <RoleGuard allowedRoles={["student"]}>
    <AppShell pageTitle="Certificates" pageSubtitle="Manage credentials, track reviews and submit exam results." pageActions={add}>
      <div className="space-y-6 text-ink text-label">
        {message && <p role="status" data-testid="certs-msg" className="text-success font-medium">{message}</p>}
        {error && <p role="alert" className="text-danger">{error} <button className="underline" onClick={load}>Retry</button></p>}
        {!data && !error && <p role="status">Loading certificates…</p>}
        {data && <>
          <section aria-label="Certificate overview" className="grid grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-3">
            {stats.map(([key,label,Icon,tone]) => <div className={card+" flex items-center gap-2 sm:gap-3 p-3 sm:p-4"} key={key}>
              <span className={tone+" rounded-tile p-2 hidden sm:block"}><Icon size={22}/></span>
              <div><p className="text-ink-soft font-medium">{label}</p><p data-testid={"count-"+key} className="text-title font-semibold tabular-nums">{data.counts[key]}</p></div>
            </div>)}
          </section>
          <div role="group" aria-label="Certificate filters" className="grid grid-cols-2 gap-1 sm:flex sm:flex-wrap rounded-card border border-line bg-white p-1">
            {filters.map(f => <button key={f} aria-pressed={f===filter} onClick={() => setFilter(f)}
              className={"px-2 sm:px-4 py-2 font-medium rounded-tile "+(f===filter ? "bg-brand text-white" : "text-ink-soft hover:bg-brand-soft")}>{f}</button>)}
          </div>
          {certificates.length > 0 && <ul className="grid gap-4 xl:grid-cols-2" data-testid="cert-list">
            {certificates.map(c => <li key={c.id} className={card+" flex flex-col"} data-testid="cert-row">
              <div className="p-4 space-y-4 grow">
                <div className="flex gap-3 items-start">
                  <button className="shrink-0" aria-label={"Inspect " + c.title} onClick={() => c.has_proof || c.status === "earned" ? open({kind:"preview",cert:c}) : open({kind:"verify",id:c.id})}><Thumbnail cert={c}/></button>
                  <div className="min-w-0 grow">
                    <div className="flex flex-wrap gap-2 items-center justify-between">
                      <span className="text-muted text-caption font-medium">{c.type === "course" ? "IREP course" : c.type === "exam" ? "Certification exam" : "External certificate"}</span>
                      <Status cert={c}/>
                    </div>
                    <h2 className="text-heading mt-1 font-semibold">{c.title}</h2>
                    <p className="text-ink-soft">{c.issuer}</p>
                  </div>
                </div>
                <dl className="grid grid-cols-2 gap-3">
                  <Details name="Issue date" value={format(c.issued_on)}/>
                  <Details name={c.credential_id?.includes("://") ? "Verification URL" : "Credential ID"} value={c.credential_id || "Not provided"}/>
                  {c.expires_on && <Details name="Expiry date" value={format(c.expires_on)}/>}
                  {c.verify_code && <Details name="IREP verification code" value={c.verify_code}/>}
                </dl>
                {c.decision_note && <p className="text-danger" data-testid="cert-note">Trainer feedback · {c.decision_note}</p>}
              </div>
              <div className="px-2 py-1.5 border-t border-line">{actions(c)}</div>
            </li>)}
          </ul>}
          {exams.length > 0 && <section className="space-y-2">
            <h2 className="text-heading font-semibold">Certification exams</h2>
            {exams.map(c => <article key={c.id} className={card+" p-4 space-y-3"} data-testid="exam-row">
              <div className="flex flex-wrap justify-between items-center gap-3">
                <div className="flex gap-3 items-center min-w-0">
                  <span className="bg-brand-soft rounded-tile p-3 text-brand"><CalendarDays size={22}/></span>
                  <div><h3 className="font-semibold text-heading">{c.title}</h3><p className="text-ink-soft">{c.issuer}</p></div>
                </div>
                {actions(c)}
              </div>
              <dl className="grid grid-cols-2 lg:grid-cols-4 gap-3 border-t border-line pt-3">
                <Details name="Scheduled date" value={format(c.exam_date)}/>
                <Details name="Exam status" value={c.status === "scheduled" ? c.past_exam ? "Past date · result unconfirmed" : "Scheduled" : c.status === "earned" ? "Credential earned" : c.status === "revoked" ? "Credential revoked" : "Result submitted"}/>
                <div><dt className="text-muted text-caption">Review status</dt><dd><Status cert={c}/></dd></div>
                {c.voucher_code && <div><dt className="text-muted text-caption">Voucher</dt><dd className="flex items-center gap-1.5"><Ticket size={16} className="text-brand shrink-0"/>{c.voucher_code}</dd></div>}
              </dl>
              {c.decision_note && <p className="text-danger">Trainer feedback · {c.decision_note}</p>}
            </article>)}
          </section>}
          {!exams.length && !certificates.length && <div className={card+" text-center py-8 px-4"}>
            <Award className="mx-auto text-brand mb-2" size={32}/>
            <h2 className="font-semibold text-heading">{filter === "Certification exams" ? "No exams scheduled" : filter === "External certificates" ? "No external certificates" : filter === "Earned certificates" ? "No earned certificates yet" : "No certificates yet"}</h2>
            <p className="text-muted mt-1">{filter === "Certification exams" ? "Your certification exams and vouchers will appear here." : filter === "Earned certificates" ? "Issued and trainer-approved credentials will appear here." : "Use Add Certificate to submit an external credential for review."}</p>
          </div>}
        </>}
      </div>
      {modal?.kind === "upload" && <Upload cert={modal.cert} close={close} saved={() => {
        close(); setMessage("Sent to your trainer for review."); setFilter(modal.cert?.type === "exam" ? "Certification exams" : "All certificates"); void load();
      }}/>}
      {modal?.kind === "verify" && <Verification id={modal.id} close={close}/>}
      {modal?.kind === "preview" && <CertificatePreview title={modal.cert.title} path={endpoint(modal.cert) + (modal.cert.has_proof ? "/proof" : "/download")} close={close}/>}
      {modal?.kind === "share" && data?.sharing.allowed && <Share token={data.sharing.token} close={close}/>}
      {modal?.kind === "delete" && <ConfirmDelete itemName={modal.cert.title} note="This removes the certificate and its proof." onClose={close}
        onConfirm={async () => {await fetchApi(endpoint(modal.cert), {method:"DELETE"}); setMessage("Certificate removed."); await load(); }}/>}
    </AppShell>
  </RoleGuard>;
}
