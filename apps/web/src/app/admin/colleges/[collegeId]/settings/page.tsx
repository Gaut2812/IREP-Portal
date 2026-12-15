"use client";

/** Screen 02 · College settings (IREP staff). Spec: docs/screens/02-college-settings.md */
import React, { useCallback, useEffect, useState } from "react";
import { AppShell } from "@/components/AppShell";
import { RoleGuard } from "@/components/RoleGuard";
import { useLanguage } from "@/lib/LanguageContext";
import { ApiError } from "@/lib/api";
import { useCollegeAdmin } from "@/lib/useCollegeAdmin";
import { InviteLinkBox, InvitationsPanel, type InviteResult } from "@/components/invitations/Invitations";
import { Palette, Users } from "lucide-react";

interface CollegeUser { id: string; name: string; email: string; phone: string | null; role: "college_admin" | "placement_officer" | "trainer"; is_active: boolean; is_me: boolean }
interface Settings { college: { id: string; name: string; code: string; city: string | null; state: string | null; status: string; logo_url: string | null; chat_retention_days: number }; users: CollegeUser[] }
interface StudentHit { id: string; register_no: string; name: string; batch: string; is_active: boolean }

export default function CollegeSettingsPage() {
  const { collegeId, fetchApi } = useCollegeAdmin();
  const { t } = useLanguage();
  const [s, setS] = useState<Settings | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [userForm, setUserForm] = useState({ name: "", email: "", phone: "", role: "placement_officer" });
  const [invited, setInvited] = useState<InviteResult | null>(null);
  const [inviteRefresh, setInviteRefresh] = useState(0);
  const [brand, setBrand] = useState({ logo_url: "", chat_retention_days: "365" });
  const [brandSaved, setBrandSaved] = useState(false);
  const [search, setSearch] = useState("");
  const [hits, setHits] = useState<StudentHit[]>([]);
  const [picked, setPicked] = useState<StudentHit | null>(null);

  const [notice, setNotice] = useState("");
  const load = useCallback(async () => {
    try {
      const st = await fetchApi<Settings>("/college/settings");
      setS(st);
      setBrand({ logo_url: st.college.logo_url || "", chat_retention_days: String(st.college.chat_retention_days) });
      setError("");
    } catch (e) {
      setError(e instanceof ApiError ? e.detail : t("college_settings.load_failed"));
    }
  }, [fetchApi, t]);

  useEffect(() => { load(); }, [load]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await fn();
      await load();
    } catch (e) {
      setError(e instanceof ApiError ? e.detail : t("college_settings.save_failed"));
    } finally {
      setBusy(false);
    }
  };

  const addUser = (e: React.FormEvent) => {
    e.preventDefault();
    if (userForm.name.trim().length < 2 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(userForm.email.trim())) return setError(t("college_settings.err_user"));
    run(async () => {
      const r = await fetchApi<InviteResult>("/college/users", {
        method: "POST", body: JSON.stringify({ ...userForm, name: userForm.name.trim(), email: userForm.email.trim(), phone: userForm.phone.trim() || null }),
      });
      setInvited(r);
      setInviteRefresh((n) => n + 1);
      setUserForm({ name: "", email: "", phone: "", role: userForm.role });
    });
  };

  const toggleUser = (u: CollegeUser) => run(async () => {
    await fetchApi(`/college/users/${u.id}/${u.is_active ? "deactivate" : "reactivate"}`, { method: "POST" });
  });

  const saveBrand = (e: React.FormEvent) => {
    e.preventDefault();
    setBrandSaved(false);
    run(async () => {
      await fetchApi("/college/settings/branding", { method: "PUT", body: JSON.stringify({ logo_url: brand.logo_url.trim() || null, chat_retention_days: Number(brand.chat_retention_days) }) });
      setBrandSaved(true);
    });
  };

  useEffect(() => {
    if (search.trim().length < 2 || picked) { setHits([]); return; }
    const id = setTimeout(() => {
      fetchApi<{ students: StudentHit[] }>(`/college/students?search=${encodeURIComponent(search.trim())}`).then((r) => setHits(r.students)).catch(() => { setHits([]); setNotice("Unable to search. Check your support session."); });
    }, 250);
    return () => clearTimeout(id);
  }, [fetchApi, search, picked]);

  const inputCls = "w-full px-2.5 py-1.5 bg-surface-2 border border-line rounded-tile text-xs";

  return (
    <RoleGuard allowedRoles={["admin"]}>
      <AppShell pageTitle={t("college_settings.title")}>
        <div className="space-y-6 max-w-6xl">
          {error && <p className="text-xs text-red-600" role="alert" data-testid="settings-error">{error}</p>}
          {s && (
            <p className="text-xs text-muted">{s.college.name} · {s.college.code} · {[s.college.city, s.college.state].filter(Boolean).join(", ")} — {t("college_settings.profile_note")}</p>
          )}

          {/* Users and roles */}
          <section className="bg-white rounded-card border border-line p-4 space-y-3" data-testid="users-section">
            <h2 className="text-sm font-semibold text-ink flex items-center gap-2"><Users className="w-4 h-4 text-brand" />{t("college_settings.users")}</h2>
            <ul className="divide-y divide-line-soft text-xs">
              {s?.users.map((u) => (
                <li key={u.id} className="py-2 flex items-center justify-between gap-2" data-testid="user-row">
                  <div>
                    <span className="font-semibold">{u.name}</span> · {u.email}
                    <span className="ml-2 px-2 py-0.5 rounded-full bg-brand-soft text-info text-caption font-semibold">{t(`college_settings.role_${u.role}`)}</span>
                    {!u.is_active && <span className="ml-1 px-2 py-0.5 rounded-full bg-line-soft text-muted text-caption font-semibold">{t("college_settings.inactive")}</span>}
                  </div>
                  <button type="button" disabled={busy || u.is_me} onClick={() => toggleUser(u)} data-testid="user-toggle"
                    className="px-2.5 py-1 border border-line-strong rounded font-semibold disabled:opacity-40">
                    {u.is_active ? t("college_settings.deactivate") : t("college_settings.reactivate")}
                  </button>
                </li>
              ))}
            </ul>
            <InviteLinkBox result={invited} testId="user-invite" />
            <form onSubmit={addUser} noValidate className="grid grid-cols-1 md:grid-cols-5 gap-2 items-end" data-testid="user-form">
              <input className={inputCls} placeholder={t("admin_colleges.admin_name")} value={userForm.name} data-testid="user-name" onChange={(e) => setUserForm({ ...userForm, name: e.target.value })} />
              <input className={inputCls} placeholder={t("admin_colleges.admin_email")} value={userForm.email} data-testid="user-email" onChange={(e) => setUserForm({ ...userForm, email: e.target.value })} />
              <input className={inputCls} placeholder={t("admin_colleges.admin_phone")} value={userForm.phone} onChange={(e) => setUserForm({ ...userForm, phone: e.target.value })} />
              <select className={inputCls} value={userForm.role} data-testid="user-role" onChange={(e) => setUserForm({ ...userForm, role: e.target.value })} aria-label={t("college_settings.role")}>
                <option value="placement_officer">{t("college_settings.role_placement_officer")}</option>
                <option value="trainer">Trainer</option>
                <option value="college_admin">{t("college_settings.role_college_admin")}</option>
              </select>
              <button type="submit" disabled={busy} data-testid="user-save" className="px-3 py-1.5 bg-brand text-white text-xs font-semibold rounded-tile disabled:opacity-50">{t("college_settings.add_user")}</button>
            </form>
          </section>
          <InvitationsPanel basePath={`/admin/colleges/${collegeId}/invitations`} refreshKey={inviteRefresh} />

          {/* Branding and policy */}
          <form onSubmit={saveBrand} noValidate className="bg-white rounded-card border border-line p-4 space-y-3" data-testid="branding-form">
            <h2 className="text-sm font-semibold text-ink flex items-center gap-2"><Palette className="w-4 h-4 text-brand" />{t("college_settings.branding")}</h2>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2 items-end">
              <label className="text-caption font-semibold md:col-span-2">{t("college_settings.logo_url")}
                <input className={`${inputCls} mt-1 font-normal`} value={brand.logo_url} data-testid="brand-logo" onChange={(e) => setBrand({ ...brand, logo_url: e.target.value })} placeholder="https://… or /logo.png" />
              </label>
              <label className="text-caption font-semibold">{t("college_settings.retention")}
                <input type="number" className={`${inputCls} mt-1 font-normal`} value={brand.chat_retention_days} data-testid="brand-retention" onChange={(e) => setBrand({ ...brand, chat_retention_days: e.target.value })} />
              </label>
            </div>
            <p className="text-caption text-muted">{t("college_settings.retention_help")}</p>
            <div className="flex items-center gap-2">
              <button type="submit" disabled={busy} data-testid="brand-save" className="px-3 py-1.5 bg-brand text-white text-xs font-semibold rounded-tile disabled:opacity-50">{t("college_settings.save")}</button>
              {brandSaved && <span className="text-xs text-success font-semibold" data-testid="brand-saved">{t("college_settings.saved")}</span>}
            </div>
          </form>

          <section className="bg-white rounded-card border border-line p-4 space-y-3" data-testid="student-records">
            <h2 className="text-sm font-semibold">Student records</h2>
            <p className="text-caption text-muted">Open a support session before searching or updating a verified date of birth.</p>
              <div className="relative">
                <input className={inputCls} placeholder={t("college_settings.find_student")} value={picked ? `${picked.name} · ${picked.register_no}` : search}
                  data-testid="request-student" onChange={(e) => { setPicked(null); setSearch(e.target.value); }} />
                {hits.length > 0 && (
                  <ul className="absolute z-10 left-0 right-0 mt-1 bg-white border border-line rounded-tile shadow-card text-xs max-h-48 overflow-auto">
                    {hits.map((h) => (
                      <li key={h.id}><button type="button" className="w-full text-left px-3 py-1.5 hover:bg-surface-2" data-testid="student-hit" onClick={() => { setPicked(h); setHits([]); }}>
                        {h.name} · {h.register_no} · {h.batch}</button></li>
                    ))}
                  </ul>
                )}
              </div>
            {picked && <form className="flex gap-2" onSubmit={(event) => {
              event.preventDefault();
              const date_of_birth = new FormData(event.currentTarget).get("dob");
              run(async () => {
                await fetchApi(`/college/students/${picked.id}/dob`, { method: "PUT", body: JSON.stringify({ date_of_birth }) });
                setNotice("Date of birth updated.");
                setSearch("");
                setPicked(null);
              });
            }}>
              <button type="button" disabled={busy} className="text-xs text-brand font-semibold" onClick={() => {
                const action = picked.is_active ? "Deactivate" : "Reactivate";
                if (!window.confirm(`${action} access for ${picked.name}?`)) return;
                run(async () => {
                  const result = await fetchApi<{ is_active: boolean }>(`/college/students/${picked.id}/access`, {
                    method: "PUT", body: JSON.stringify({ active: !picked.is_active }),
                  });
                  setPicked({ ...picked, is_active: result.is_active });
                  setNotice("Account access updated.");
                });
              }}>{picked.is_active ? "Deactivate account" : "Reactivate account"}</button>
              <input type="date" aria-label="Verified date of birth" name="dob" required className={inputCls} />
              <button disabled={busy} className="text-xs text-brand font-semibold">Save verified date</button>
            </form>}
            <p role="status" className="text-xs">{notice}</p>
          </section>
          <form className="bg-white rounded-card border border-line p-4 space-y-3" onSubmit={(event) => {
            event.preventDefault();
            const url = new FormData(event.currentTarget).get("url");
            run(async () => {
              await fetchApi("/college/labs/cloud-sandbox", { method: "PUT", body: JSON.stringify({ url }) });
              setNotice("AWS Academy link updated.");
            });
          }}>
            <label className="text-sm font-semibold">AWS Academy course URL
              <input type="url" required name="url" className={inputCls} />
            </label>
            <button disabled={busy} className="text-xs text-brand font-semibold">Save course link</button>
          </form>
        </div>
      </AppShell>
    </RoleGuard>
  );
}
