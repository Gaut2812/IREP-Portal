"use client";

/** Student settings · My profile (link L44). The photo changes at once; email, college name and department
 *  are change requests that apply only after the college admin approves them. */
import React, { useCallback, useEffect, useRef, useState } from "react";
import { AppShell } from "@/components/AppShell";
import { RoleGuard } from "@/components/RoleGuard";
import { Badge, Button, Card, CardHeader, Field, Input, Select } from "@/components/ui";
import { useLanguage } from "@/lib/LanguageContext";
import { useAuth } from "@/lib/AuthContext";
import { ApiError, fetchApi } from "@/lib/api";
import { refreshProfilePhoto, useProfilePhoto } from "@/lib/useProfilePhoto";
import { Building2, Camera, GraduationCap, Mail, Trash2 } from "lucide-react";

type FieldKey = "email" | "college_name" | "department";
interface ChangeReq { id: string; field: FieldKey; current_value: string | null; requested_value: string; reason: string | null;
  status: "pending" | "approved" | "rejected" | "cancelled"; decision_note: string | null; created_at: string }
interface Profile { name: string; initials: string; email: string; register_no: string; college_name: string | null; department: string | null;
  department_id: string | null; has_photo: boolean; departments: { id: string; name: string }[]; requests: ChangeReq[] }

const STATUS_TONE = { pending: "warning", approved: "success", rejected: "danger", cancelled: "neutral" } as const;
const ICONS: Record<FieldKey, React.ElementType> = { email: Mail, college_name: Building2, department: GraduationCap };

export default function StudentProfilePage() {
  const { t, language } = useLanguage();
  const { user } = useAuth();
  const photo = useProfilePhoto(user?.id, true);
  const fileRef = useRef<HTMLInputElement>(null);
  const [p, setP] = useState<Profile | null>(null);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<FieldKey | null>(null);
  const [form, setForm] = useState({ value: "", reason: "" });

  const errText = (e: unknown, fallback: string) => (e instanceof ApiError ? e.detail : fallback);
  const load = useCallback(async () => {
    try { setP(await fetchApi<Profile>("/student/profile")); }
    catch (e) { setError(errText(e, t("profile.load_failed"))); }
  }, [t]);
  useEffect(() => { load(); }, [load]);

  const run = async (fn: () => Promise<void>, done?: string) => {
    setBusy(true); setError(""); setNote("");
    try { await fn(); if (done) setNote(done); await load(); }
    catch (e) { setError(errText(e, t("profile.save_failed"))); }
    finally { setBusy(false); }
  };

  const upload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    if (!["image/png", "image/jpeg", "image/webp"].includes(f.type)) return setError(t("profile.photo_type"));
    if (f.size > 2 * 1024 * 1024) return setError(t("profile.photo_size"));
    const body = new FormData();
    body.append("file", f);
    run(async () => { await fetchApi("/student/profile/photo", { method: "PUT", body }); refreshProfilePhoto(); }, t("profile.photo_saved"));
  };
  const removePhoto = () => run(async () => { await fetchApi("/student/profile/photo", { method: "DELETE" }); refreshProfilePhoto(); }, t("profile.photo_removed"));

  const pendingFor = (f: FieldKey) => p?.requests.find((r) => r.field === f && r.status === "pending");
  const startEdit = (f: FieldKey) => { setEditing(f); setForm({ value: "", reason: "" }); setError(""); setNote(""); };
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    const value = form.value.trim();
    if (editing === "email" && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value)) return setError(t("profile.err_email"));
    if (value.length < 2) return setError(t("profile.err_value"));
    run(async () => {
      await fetchApi("/student/profile/change-requests", { method: "POST", body: JSON.stringify({ field: editing, value, reason: form.reason.trim() || null }) });
      setEditing(null);
    }, t("profile.request_sent"));
  };
  const cancel = (r: ChangeReq) => run(async () => { await fetchApi(`/student/profile/change-requests/${r.id}/cancel`, { method: "POST" }); });

  const fmt = (iso: string) => new Date(iso).toLocaleDateString(language === "ta" ? "ta-IN" : "en-IN", { day: "numeric", month: "short", year: "numeric" });
  const current: Record<FieldKey, string | null | undefined> = { email: p?.email, college_name: p?.college_name, department: p?.department };

  return (
    <RoleGuard allowedRoles={["student"]}>
      <AppShell pageTitle={t("profile.title")} pageSubtitle={t("profile.subtitle")}>
        <div className="max-w-3xl space-y-6">
          {error && <p className="text-label text-danger" role="alert" data-testid="profile-error">{error}</p>}
          {note && <p className="text-label text-success font-medium" data-testid="profile-note">{note}</p>}

          {/* Photo: changes at once */}
          <Card data-testid="photo-card">
            <CardHeader title={t("profile.photo")} subtitle={t("profile.photo_help")} />
            <div className="flex flex-wrap items-center gap-5">
              {photo
                ? <img src={photo} alt={t("profile.photo")} className="w-24 h-24 rounded-full object-cover ring-2 ring-brand-line" data-testid="profile-photo" />
                : <span className="w-24 h-24 rounded-full bg-teal text-white text-title font-semibold flex items-center justify-center" data-testid="profile-initials">{p?.initials || user?.avatar || "?"}</span>}
              <div className="space-y-1">
                <div className="text-heading font-semibold text-ink">{p?.name}</div>
                <div className="text-label text-muted">{t("profile.register_no")}: {p?.register_no}</div>
                <div className="flex flex-wrap gap-2 pt-2">
                  <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={upload} data-testid="photo-input" />
                  <Button size="sm" disabled={busy} onClick={() => fileRef.current?.click()} data-testid="photo-upload">
                    <Camera className="w-4 h-4" />{p?.has_photo ? t("profile.change_photo") : t("profile.upload_photo")}
                  </Button>
                  {p?.has_photo && (
                    <Button size="sm" variant="secondary" disabled={busy} onClick={removePhoto} data-testid="photo-remove">
                      <Trash2 className="w-4 h-4" />{t("profile.remove_photo")}
                    </Button>
                  )}
                </div>
              </div>
            </div>
          </Card>

          {/* Details: change requests approved by the college */}
          <Card data-testid="details-card">
            <CardHeader title={t("profile.details")} subtitle={t("profile.details_help")} />
            <ul className="divide-y divide-line-soft">
              {(["email", "college_name", "department"] as FieldKey[]).map((f) => {
                const Icon = ICONS[f];
                const pending = pendingFor(f);
                return (
                  <li key={f} className="py-3 space-y-3" data-testid={`row-${f}`}>
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <Icon className="w-4 h-4 text-subtle flex-shrink-0" />
                        <div className="min-w-0">
                          <div className="text-caption text-muted">{t(`profile.field_${f}`)}</div>
                          <div className="text-body text-ink break-words" data-testid={`value-${f}`}>{current[f] || "-"}</div>
                          {pending && <div className="text-caption text-warning">{t("profile.pending_to")} {pending.requested_value}</div>}
                        </div>
                      </div>
                      {pending
                        ? <Button size="sm" variant="ghost" disabled={busy} onClick={() => cancel(pending)} data-testid={`cancel-${f}`}>{t("profile.cancel_request")}</Button>
                        : editing !== f && <Button size="sm" variant="secondary" disabled={busy} onClick={() => startEdit(f)} data-testid={`edit-${f}`}>{t("profile.request_change")}</Button>}
                    </div>
                    {editing === f && (
                      <form onSubmit={submit} noValidate className="grid grid-cols-1 md:grid-cols-2 gap-3 pl-7" data-testid={`form-${f}`}>
                        <Field label={t(`profile.new_${f}`)}>
                          {f === "department" ? (
                            <Select className="w-full" value={form.value} onChange={(e) => setForm({ ...form, value: e.target.value })} data-testid="change-value">
                              <option value="">{t("profile.pick_department")}</option>
                              {p?.departments.filter((d) => d.id !== p.department_id).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                            </Select>
                          ) : (
                            <Input type={f === "email" ? "email" : "text"} value={form.value} onChange={(e) => setForm({ ...form, value: e.target.value })} data-testid="change-value" />
                          )}
                        </Field>
                        <Field label={t("profile.reason")}>
                          <Input value={form.reason} maxLength={500} onChange={(e) => setForm({ ...form, reason: e.target.value })} data-testid="change-reason" />
                        </Field>
                        {f === "college_name" && <p className="md:col-span-2 text-caption text-muted">{t("profile.college_note")}</p>}
                        {f === "email" && <p className="md:col-span-2 text-caption text-muted">{t("profile.email_note")}</p>}
                        <div className="md:col-span-2 flex gap-2">
                          <Button type="submit" size="sm" disabled={busy} data-testid="change-submit">{t("profile.send_request")}</Button>
                          <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>{t("profile.cancel")}</Button>
                        </div>
                      </form>
                    )}
                  </li>
                );
              })}
            </ul>
          </Card>

          {/* Request history */}
          {p && p.requests.length > 0 && (
            <Card data-testid="requests-card">
              <CardHeader title={t("profile.history")} />
              <ul className="divide-y divide-line-soft text-label">
                {p.requests.map((r) => (
                  <li key={r.id} className="py-2.5 flex flex-wrap items-start justify-between gap-2" data-testid="profile-request">
                    <div className="min-w-0">
                      <span className="font-medium text-ink">{t(`profile.field_${r.field}`)}</span>
                      <span className="text-muted"> · {r.current_value || "-"} → {r.requested_value}</span>
                      {r.decision_note && <div className="text-caption text-muted">{t("profile.college_reply")}: {r.decision_note}</div>}
                    </div>
                    <div className="flex items-center gap-2 text-caption text-muted">
                      {fmt(r.created_at)}
                      <Badge tone={STATUS_TONE[r.status]}>{t(`profile.status_${r.status}`)}</Badge>
                    </div>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      </AppShell>
    </RoleGuard>
  );
}
