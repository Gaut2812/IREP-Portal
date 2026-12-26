"use client";

import { useEffect, useState, type FormEvent } from "react";
import { V2_API_BASE } from "./api-config";

type Notice = { id: string; title: string; body: string | null; read: boolean; link: string | null };
type Inbox = { items: Notice[]; unread: number; next_before: string | null };
type Preferences = {
  email_enabled: boolean;
  sms_enabled: boolean;
  push_enabled: boolean;
  quiet_start_hour: number | null;
  quiet_end_hour: number | null;
};

async function request<T>(token: string, path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(V2_API_BASE + "/v2/notifications" + path, {
    ...options,
    headers: {
      Authorization: "Bearer " + token,
      ...(options.body ? { "Content-Type": "application/json" } : {}),
    },
    cache: "no-store",
  });
  if (!response.ok) throw new Error("Notification request failed.");
  return response.json();
}

function portalLink(link: string | null) {
  return link && /^\/v2-preview\?screen=\d{2}$/.test(link) ? link : null;
}

const card = "rounded-card border border-line bg-white p-5 shadow-card space-y-3";
const button = "rounded-tile border border-line-strong bg-white px-3 py-2 disabled:opacity-50";

export default function NotificationsWorkspace({ token, tamil = false, onNavigate }: {
  token: string;
  tamil?: boolean;
  onNavigate: (screen: string) => void;
}) {
  const [inbox, setInbox] = useState<Inbox | null>(null);
  const [preferences, setPreferences] = useState<Preferences | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState(false);
  const [saved, setSaved] = useState(false);
  const text = (en: string, ta: string) => tamil ? ta : en;

  useEffect(() => {
    let current = true;
    const query = new URLSearchParams({ lang: tamil ? "ta" : "en" });
    if (cursor) query.set("before", cursor);
    Promise.all([
      request<Inbox>(token, "?" + query),
      request<Preferences>(token, "/preferences"),
    ]).then(([page, settings]) => {
      if (!current) return;
      setInbox(page);
      setPreferences(settings);
      setBusy(false);
    }).catch(() => {
      if (!current) return;
      setError(true);
      setBusy(false);
    });
    return () => { current = false; };
  }, [token, tamil, cursor, revision]);

  function refresh(next: string | null) {
    setBusy(true);
    setError(false);
    setCursor(next);
    setRevision(value => value + 1);
  }

  async function markRead(id: string) {
    setBusy(true);
    setError(false);
    try {
      await request(token, "/" + encodeURIComponent(id) + "/read", { method: "POST" });
      refresh(cursor);
    } catch {
      setError(true);
      setBusy(false);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!preferences) return;
    setSaved(false);
    setError(false);
    setBusy(true);
    const fields = new FormData(event.currentTarget);
    const hour = (name: string) => fields.get(name) === "" ? null : Number(fields.get(name));
    try {
      const result = await request<Preferences>(token, "/preferences", {
        method: "PUT",
        body: JSON.stringify({
          email_enabled: fields.has("email"),
          sms_enabled: fields.has("sms"),
          push_enabled: preferences.push_enabled,
          quiet_start_hour: hour("start"),
          quiet_end_hour: hour("end"),
          language: tamil ? "ta" : "en",
        }),
      });
      setPreferences(result);
      setSaved(true);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }

  return <div className="space-y-4">
    {error && <p role="alert" className="text-danger">{text("Notification request failed.", "அறிவிப்புக் கோரிக்கை தோல்வியடைந்தது.")}</p>}
    {busy && <p role="status">{text("Loading notifications…", "அறிவிப்புகள் ஏற்றப்படுகின்றன…")}</p>}
    <section className={card}>
      <h2 className="font-semibold">{text("Inbox", "அறிவிப்புகள்")}</h2>
      <button className={button} disabled={busy} onClick={() => refresh(null)}>{text("Latest notifications", "சமீபத்திய அறிவிப்புகள்")}</button>
      {inbox && <p>{text("Unread", "படிக்காதவை")}: {inbox.unread}</p>}
      {inbox && inbox.items.length === 0 && <p>{text("No notifications.", "அறிவிப்புகள் இல்லை.")}</p>}
      {inbox?.items.map(item => {
        const link = portalLink(item.link);
        return <article key={item.id} className="space-y-2 rounded-tile border border-line p-3">
          <h3 className="font-semibold">{item.title}</h3>
          {item.body && <p className="whitespace-pre-wrap break-words">{item.body}</p>}
          <div className="flex flex-wrap gap-2">
            {link && <a className={button} href={link} onClick={event => {
              if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
              event.preventDefault();
              onNavigate(link.slice(-2));
            }}>{text("Open screen", "திரையைத் திற")}</a>}
            {!item.read && <button className={button} disabled={busy} onClick={() => void markRead(item.id)}>
              {text("Mark as read", "படித்ததாகக் குறி")}
            </button>}
          </div>
        </article>;
      })}
      {inbox?.next_before && <button className={button} disabled={busy} onClick={() => refresh(inbox.next_before)}>
        {text("Older notifications", "பழைய அறிவிப்புகள்")}
      </button>}
    </section>
    {preferences && <form className={card} onSubmit={save}>
      <h2 className="font-semibold">{text("Delivery preferences", "அறிவிப்பு விருப்பங்கள்")}</h2>
      <fieldset disabled={busy} className="space-y-2">
        <label className="block"><input name="email" type="checkbox" defaultChecked={preferences.email_enabled}/> {text("Email", "மின்னஞ்சல்")}</label>
        <label className="block"><input name="sms" type="checkbox" defaultChecked={preferences.sms_enabled}/> SMS</label>
        <p>{text("Quiet hours (0–23, both fields required to enable)", "அமைதி நேரம் (0–23, இரு நேரங்களையும் குறிப்பிடவும்)")}</p>
        <label className="mr-3">{text("Start hour", "தொடக்க நேரம்")} <input name="start" type="number" min="0" max="23" className="w-16 border border-line-strong" defaultValue={preferences.quiet_start_hour ?? ""}/></label>
        <label>{text("End hour", "முடிவு நேரம்")} <input name="end" type="number" min="0" max="23" className="w-16 border border-line-strong" defaultValue={preferences.quiet_end_hour ?? ""}/></label>
        <button className={button + " block"}>{text("Save preferences", "விருப்பங்களைச் சேமி")}</button>
      </fieldset>
      {saved && <p role="status">{text("Preferences saved.", "விருப்பங்கள் சேமிக்கப்பட்டன.")}</p>}
    </form>}
  </div>;
}
