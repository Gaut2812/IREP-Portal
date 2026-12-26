"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { AppShell } from "@/components/AppShell";
import { HowItWorks } from "@/components/ui/HowItWorks";
import { RoleGuard } from "@/components/RoleGuard";
import { useLanguage } from "@/lib/LanguageContext";
import { useAuth } from "@/lib/AuthContext";
import { ApiError, fetchApi } from "@/lib/api";
import { watchMessages } from "@/lib/messageSocket";
import { Button, Field, Input, Select } from "@/components/ui";
import { MessageExtras, type Extras } from "@/components/messages/MessageExtras";
import { ThreadMessageBody, type ThreadMsg } from "@/components/messages/ThreadMessageBody";
import { Search, Send, Radio, AlertCircle, RefreshCw, CheckCircle2, X, Users } from "lucide-react";

interface ThreadRow { start_with?: string; id: string; kind: "thread" | "group"; name: string; category: string; role_chip: string; avatar: string; unread: number; last_message: string; time: string }
interface Child { id: string; name: string; batch: string; readiness: number | null; band: string | null }
interface ThreadDetail {
  thread: { id: string; category: string; contact_name: string; contact_role: string; prefers_tamil: boolean; trainer_name: string; child: Child | null };
  messages: (ThreadMsg & Extras & { sender_name: string; original_text: string; translated: boolean; time: string })[];
}
interface GroupMsg extends Extras { id: string; sender_name: string; sender_role: string; message_text: string; is_removed: boolean; time: string }
interface ModItem { id: string; group: string; reason: string; author: string; snippet: string; time: string }
interface Delivery { students: number; parents: number; parents_sms: number; total_recipients: number }
interface BroadcastRow { id: string; title: string; audience: string; delivery: Delivery; time: string }

const CATS = ["All", "Parents", "Students", "Groups"] as const;

function fill(template: string, vars: Record<string, string | number>) {
  return Object.entries(vars).reduce((acc, [k, v]) => acc.split(`{${k}}`).join(String(v)), template);
}

export default function TrainerMessageHubPage() {
  const { t } = useLanguage();
  const { token } = useAuth();
  const [category, setCategory] = useState<(typeof CATS)[number]>("All");
  const [query, setQuery] = useState("");
  const [threads, setThreads] = useState<ThreadRow[]>([]);
  const [selected, setSelected] = useState<ThreadRow | null>(null);
  const [detail, setDetail] = useState<ThreadDetail | null>(null);
  const [groupMsgs, setGroupMsgs] = useState<GroupMsg[] | null>(null);
  const [showCard, setShowCard] = useState(false);
  const [reply, setReply] = useState("");
  const [autoTranslate, setAutoTranslate] = useState(true);
  const [sending, setSending] = useState(false);
  const [queue, setQueue] = useState<ModItem[]>([]);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [batches, setBatches] = useState<{ id: string; name: string }[]>([]);
  const [groupBatches, setGroupBatches] = useState<{ id: string; name: string }[]>([]);
  const [creatingGroup, setCreatingGroup] = useState(false);
  const [history, setHistory] = useState<BroadcastRow[]>([]);
  const [modal, setModal] = useState(false);
  const [bc, setBc] = useState({ audience: "both", batch: "", title: "", body: "" });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ text: string; ok: boolean } | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  const listVersion = useRef(0);
  const messageVersion = useRef(0);
  const activeId = useRef<string | undefined>(undefined);
  const submission = useRef<{ text: string; id: string } | null>(null);

  const loadThreads = useCallback(async () => {
    const request = ++listVersion.current;
    try {
      const res = await fetchApi<{ threads: ThreadRow[] }>(`/trainer/threads?category=${category}`);
      if (request !== listVersion.current) return;
      setThreads(res.threads);
      setSelected(cur => cur && res.threads.some(row => row.id === cur.id && !row.start_with)
        ? cur : category === "Students" ? null : res.threads.find(row => !row.start_with) ?? null);
      setError(null);
    } catch (err: any) {
      if (request !== listVersion.current) return;
      setError(err?.detail || err?.message || "error");
    } finally {
      if (request === listVersion.current) setLoading(false);
    }
  }, [category]);

  const loadQueue = useCallback(async () => {
    try { setQueue((await fetchApi<{ items: ModItem[] }>("/trainer/moderation")).items); } catch { /* panel shows empty */ }
  }, []);
  const loadBroadcasts = useCallback(async () => {
    try {
      const res = await fetchApi<{ batches: { id: string; name: string }[]; broadcasts: BroadcastRow[] }>("/trainer/broadcasts");
      setBatches(res.batches); setHistory(res.broadcasts);
    } catch { /* optional panel */ }
  }, []);

  async function openThread(row: ThreadRow) {
    if (!row.start_with) return setSelected(row);
    try {
      const result = await fetchApi<{ thread_id: string }>("/threads", {
        method: "POST", body: JSON.stringify({ to_user_id: row.start_with }),
      });
      setSelected({ ...row, id: result.thread_id, start_with: undefined });
      await loadThreads();
    } catch (error) {
      setToast({ text: error instanceof ApiError ? error.detail : "Could not open conversation.", ok: false });
    }
  }

  const loadSelected = useCallback(async (row: ThreadRow) => {
    if (document.hidden || row.id !== activeId.current) return;
    const request = ++messageVersion.current;
    try {
      if (row.kind === "group") {
        const res = await fetchApi<{ messages: GroupMsg[] }>(`/groups/${row.id}/messages`);
        if (request !== messageVersion.current) return;
        setGroupMsgs(res.messages); setDetail(null);
        setThreads((prev) => prev.map((x) => x.id === row.id ? { ...x, unread: 0 } : x));
      } else {
        const res = await fetchApi<ThreadDetail>(`/threads/${row.id}/messages?lang=en`);
        if (request !== messageVersion.current) return;
        setDetail(res); setGroupMsgs(null);
        setThreads((prev) => prev.map((x) => (x.id === row.id ? { ...x, unread: 0 } : x)));
      }
    } catch (err: any) {
      if (request !== messageVersion.current) return;
      if ([403, 404].includes(err?.status)) setSelected(null);
      setToast({ text: err?.detail || t("hub.error_title"), ok: false });
    }
  }, [t]);

  useEffect(() => {
    const refresh = () => { if (!document.hidden) void loadThreads(); };
    refresh();
    const stop = watchMessages("/ws/inbox", token, refresh);
    const timer = setInterval(refresh, 15000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      listVersion.current++;
      stop();
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [loadThreads, token]);
  useEffect(() => { loadQueue(); loadBroadcasts(); }, [loadQueue, loadBroadcasts]);
  useEffect(() => {
    let current = true;
    fetchApi<{ batches: { id: string; name: string }[] }>("/trainer/batches")
      .then((data) => { if (current) setGroupBatches(data.batches); })
      .catch(() => { if (current) setToast({ text: "Unable to load learning groups.", ok: false }); });
    return () => { current = false; };
  }, []);
  useEffect(() => {
    const pane = endRef.current?.parentElement;
    if (pane) pane.scrollTop = pane.scrollHeight;
  }, [detail?.messages.length, groupMsgs?.length]);
  useEffect(() => {
    activeId.current = selected?.id;
    setShowCard(false);
    setReply("");
    setDetail(null);
    setGroupMsgs(null);
    submission.current = null;
    if (!selected) return;
    const refresh = () => void loadSelected(selected);
    refresh();
    document.addEventListener("visibilitychange", refresh);
    const id = setInterval(refresh, 10000);
    const kind = selected.kind === "group" ? "groups" : "threads";
    const stop = watchMessages(`/ws/${kind}/${selected.id}`, token, refresh);
    return () => {
      messageVersion.current++;
      clearInterval(id);
      document.removeEventListener("visibilitychange", refresh);
      stop();
    };
  }, [selected, token, loadSelected]);

  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(id);
  }, [toast]);

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (sending || !selected || !reply.trim()) return;
    if (submission.current?.text !== reply) submission.current = { text: reply, id: crypto.randomUUID() };
    const client_message_id = submission.current.id;
    setSending(true);
    try {
      if (selected.kind === "group") {
        await fetchApi(`/groups/${selected.id}/messages`, { method: "POST", body: JSON.stringify({
          message_text: reply.trim(), client_message_id,
        }) });
      } else {
        await fetchApi(`/threads/${selected.id}/messages`, { method: "POST", body: JSON.stringify({ text: reply.trim(), auto_translate: autoTranslate, client_message_id }) });
      }
      if (activeId.current !== selected.id) return;
      submission.current = null;
      setReply("");
      await loadSelected(selected);
      loadThreads();
    } catch (err: any) {
      setToast({ text: err?.detail || t("hub.send_failed"), ok: false });
    } finally {
      setSending(false);
    }
  };

  const moderate = async (item: ModItem, action: "remove" | "keep" | "mute") => {
    const reason = (reasons[item.id] || "").trim();
    if (action !== "keep" && reason.length < 3) { setToast({ text: t("hub.reason_required"), ok: false }); return; }
    try {
      await fetchApi(`/trainer/moderation/${item.id}`, { method: "POST", body: JSON.stringify({ action, reason: reason || null }) });
      setQueue((q) => q.filter((x) => x.id !== item.id));
      setToast({ text: t("hub.handled"), ok: true });
    } catch (err: any) {
      setToast({ text: err?.detail || t("hub.send_failed"), ok: false });
    }
  };

  const sendBroadcast = async () => {
    if (bc.title.trim().length < 3 || bc.body.trim().length < 3) return;
    try {
      const res = await fetchApi<{ delivery: Delivery }>("/broadcasts", {
        method: "POST", body: JSON.stringify({ audience: bc.audience, batch_ids: bc.batch ? [bc.batch] : [], title: bc.title.trim(), body: bc.body.trim() }),
      });
      const d = res.delivery;
      setToast({ text: fill(t("hub.delivery"), { total: d.total_recipients, students: d.students, parents: d.parents, sms: d.parents_sms }), ok: true });
      setModal(false); setBc({ audience: "both", batch: "", title: "", body: "" });
      loadBroadcasts();
    } catch (err: any) {
      setToast({ text: err?.detail || t("hub.send_failed"), ok: false });
    }
  };

  const visible = threads.filter((x) => !query || x.name.toLowerCase().includes(query.toLowerCase()) || x.last_message.toLowerCase().includes(query.toLowerCase()));
  const th = detail?.thread;
  const catLabel: Record<string, string> = { All: t("hub.all"), Parents: t("hub.parents"), Students: "Students", Groups: t("hub.groups") };

  return (
    <RoleGuard allowedRoles={["trainer"]}>
      <AppShell pageTitle={t("hub.title")}>
        <HowItWorks topic="moderation" steps={5} className="mb-4 max-w-6xl" />
        {groupBatches.length > 0 && <form className="mb-4 rounded-card border border-line bg-surface p-3" onSubmit={async (event) => {
          event.preventDefault();
          const form = event.currentTarget;
          setCreatingGroup(true);
          try {
            const created = await fetchApi<{ id: string }>("/trainer/groups", { method: "POST", body: JSON.stringify(Object.fromEntries(new FormData(form))) });
            form.reset();
            setCategory("Groups");
            const result = await fetchApi<{ threads: ThreadRow[] }>("/trainer/threads?category=Groups");
            setThreads(result.threads);
            setSelected(result.threads.find((row) => row.id === created.id) || result.threads[0] || null);
            setToast({ text: "Discussion created for the assigned learning group.", ok: true });
          } catch (error) {
            setToast({ text: error instanceof ApiError ? error.detail : "Unable to create the group.", ok: false });
          } finally {
            setCreatingGroup(false);
          }
        }}>
          <fieldset disabled={creatingGroup} className="flex flex-wrap items-end gap-3">
            <Field label="Group name"><Input name="name" required maxLength={128} /></Field>
            <Field label="Assigned learning group"><Select name="batch_id" required defaultValue="">
              <option value="">Select a learning group</option>
              {groupBatches.map((batch) => <option value={batch.id} key={batch.id}>{batch.name}</option>)}
            </Select></Field>
            <label className="flex items-center gap-2 text-xs"><input type="checkbox" name="announcements" value="true" />Announcements only</label>
            <Button type="submit">Create group</Button>
          </fieldset>
        </form>}
        {loading && <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 max-w-7xl mx-auto animate-pulse" aria-busy="true" aria-label={t("hub.loading")}><div className="lg:col-span-3 h-96 bg-white rounded-card" /><div className="lg:col-span-6 h-96 bg-white rounded-card" /><div className="lg:col-span-3 h-96 bg-white rounded-card" /></div>}

        {!loading && error && (
          <div className="bg-white rounded-card border border-danger-line p-8 text-center space-y-3 max-w-md mx-auto">
            <AlertCircle className="w-8 h-8 text-danger mx-auto" />
            <h2 className="text-base font-semibold text-ink">{t("hub.error_title")}</h2>
            <p className="text-xs text-muted">{error}</p>
            <button onClick={loadThreads} className="inline-flex items-center gap-1.5 px-4 py-2 bg-brand text-white text-xs font-semibold rounded-tile"><RefreshCw className="w-3.5 h-3.5" /> {t("hub.retry")}</button>
          </div>
        )}

        {!loading && !error && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 lg:h-[calc(100vh-120px)] max-w-7xl mx-auto" data-testid="message-hub">
            {/* Threads */}
            <div className="lg:col-span-3 bg-white rounded-card border border-line shadow-card p-3 flex flex-col overflow-hidden max-h-[70vh] lg:max-h-none">
              <div className="relative mb-2 flex-shrink-0">
                <Search className="w-3.5 h-3.5 text-subtle absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("hub.search")} aria-label={t("hub.search")} className="w-full pl-8 pr-2 py-1.5 bg-surface-2 border border-line rounded-tile text-xs focus:outline-none focus:border-brand" />
              </div>
              <div className="flex flex-wrap gap-1.5 pb-3 border-b border-line flex-shrink-0" role="tablist">
                {CATS.map((c) => (
                  <button key={c} role="tab" aria-selected={category === c} onClick={() => setCategory(c)} data-testid={`cat-${c}`}
                    className={`px-2.5 py-1 rounded-full text-xs font-semibold whitespace-nowrap ${category === c ? "bg-brand text-white" : "bg-line-soft text-muted hover:bg-line"}`}>{catLabel[c]}</button>
                ))}
              </div>
              <div className="flex-1 overflow-y-auto space-y-1 pt-2" data-testid="thread-list">
                {visible.length === 0 && <p className="text-xs text-muted text-center py-6">{t("hub.no_threads")}</p>}
                {visible.map((row) => {
                  const active = selected?.id === row.id;
                  return (
                    <button key={row.id} onClick={() => openThread(row)} data-testid={`thread-${row.id}`} aria-current={active}
                      className={`w-full p-2.5 rounded-card text-left flex items-start gap-2.5 ${active ? "bg-brand-soft border border-brand-line" : "hover:bg-surface-2 border border-transparent"}`}>
                      <div className={`w-8 h-8 rounded-full ${row.kind === "group" ? "bg-teal" : "bg-navy"} text-white font-semibold text-xs flex items-center justify-center flex-shrink-0`}>{row.kind === "group" ? <Users className="w-4 h-4" /> : row.avatar}</div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-1"><span className="font-semibold text-xs text-ink truncate">{row.name}</span><span className="text-caption text-subtle flex-shrink-0">{row.time}</span></div>
                        <div className="text-caption font-semibold text-brand">{row.role_chip}</div>
                        <p className="text-caption text-muted truncate mt-0.5">{row.last_message && "Latest · "}{row.last_message || "Start a conversation"}</p>
                      </div>
                      {row.unread > 0 && <span className="min-w-[16px] h-4 px-1 rounded-full bg-danger text-white text-caption font-semibold flex items-center justify-center flex-shrink-0 mt-1" data-testid={`unread-${row.id}`}>{row.unread}</span>}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Conversation */}
            <div className="lg:col-span-6 bg-white rounded-card border border-line shadow-card flex flex-col overflow-hidden min-h-[480px]" data-testid="conversation">
              {!selected && <p className="m-auto p-5 text-sm text-muted">Select a conversation to start messaging.</p>}
              {selected && (
                <>
                  <div className="p-3.5 border-b border-line flex items-center justify-between gap-2 flex-shrink-0 relative">
                    <div className="min-w-0">
                      <h3 className="text-sm font-semibold text-ink truncate">{selected.name}</h3>
                      <p className="text-caption text-muted truncate">
                        {selected.kind === "group" ? t("hub.group_note") : th?.child ? fill(t("hub.parent_of"), { child: th.child.name, batch: th.child.batch }) : selected.role_chip}
                        {th && th.contact_role === "parent" && <> · <span className="text-brand font-semibold">{th.prefers_tamil ? t("hub.prefers_tamil") : t("hub.prefers_english")}</span></>}
                      </p>
                    </div>
                    {th?.child && <button onClick={() => setShowCard(!showCard)} aria-expanded={showCard} className="px-3 py-1 bg-line-soft hover:bg-line text-brand text-xs font-semibold rounded-tile border border-line-strong flex-shrink-0" data-testid="progress-toggle">{t("hub.progress")}</button>}
                    {showCard && th?.child && (
                      <div className="absolute right-3 top-full mt-1 z-10 bg-white border border-line rounded-card shadow-pop p-3 text-xs w-60 space-y-1" data-testid="progress-card">
                        <div className="font-semibold text-ink">{th.child.name}</div>
                        <div className="text-muted">{th.child.batch}</div>
                        {th.child.readiness !== null && <div className="text-ink">{fill(t("hub.readiness"), { score: th.child.readiness, band: th.child.band || "" })}</div>}
                      </div>
                    )}
                  </div>
                  <div className="flex-1 overflow-y-auto p-4 space-y-3.5" data-testid="messages">
                    {detail && detail.messages.length === 0 && <p className="text-xs text-muted text-center py-10">{t("hub.no_messages")}</p>}
                    {detail?.messages.map((m) => (
                      <div key={m.id} className={`flex flex-col ${m.is_mine ? "items-end" : "items-start"}`}>
                        <div className={`max-w-[80%] p-3.5 rounded-card text-xs space-y-1 ${m.is_mine ? "bg-brand text-white" : "bg-line-soft text-ink"}`}>
                          {m.translated && !m.deleted && <p className={`text-caption italic ${m.is_mine ? "text-white/70" : "text-muted"}`} title={m.original_text}>{t("hub.translated")} · {t("hub.original")}: {m.original_text}</p>}
                          <MessageExtras message={m} direct><ThreadMessageBody m={m} meta={m.time} onChanged={() => selected ? loadSelected(selected) : undefined} /></MessageExtras>
                        </div>
                      </div>
                    ))}
                    {groupMsgs?.map((m) => (
                      <div key={m.id} className="text-xs">
                        <span className="font-semibold text-ink">{m.sender_name}</span>{m.sender_role === "Trainer" && <span className="ml-1 px-1 rounded bg-success-soft text-success text-caption font-semibold">Trainer</span>}
                        <span className="text-caption text-subtle ml-1.5">{m.time}</span>
                        <MessageExtras message={m} direct={false}><p className={m.is_removed ? "italic text-subtle" : "text-ink-soft"}>{m.message_text}</p></MessageExtras>
                      </div>
                    ))}
                    <div ref={endRef} />
                  </div>
                  <form onSubmit={send} className="p-3 border-t border-line space-y-1.5 flex-shrink-0">
                    {th?.prefers_tamil && (
                      <label className="flex items-center gap-1.5 text-caption text-muted"><input type="checkbox" checked={autoTranslate} onChange={(e) => setAutoTranslate(e.target.checked)} data-testid="auto-translate" /> {t("hub.auto_translate")}</label>
                    )}
                    <div className="flex items-center gap-2">
                      <input disabled={sending} maxLength={4000} value={reply} onChange={(e) => setReply(e.target.value)} placeholder={t("hub.type")} aria-label={t("hub.type")} data-testid="reply-input"
                        className="flex-1 px-3.5 py-2 bg-surface-2 border border-line rounded-card text-xs text-ink focus:outline-none focus:border-brand focus:bg-white" />
                      <button type="submit" disabled={sending} className="px-4 py-2 bg-brand hover:bg-brand-hover text-white font-semibold text-xs rounded-card flex items-center gap-1.5 disabled:opacity-50" data-testid="send"><span>{t("hub.send")}</span><Send className="w-3.5 h-3.5" /></button>
                    </div>
                  </form>
                </>
              )}
            </div>

            {/* Right column */}
            <div className="lg:col-span-3 space-y-4 overflow-y-auto">
              {/* who may message whom is enforced by the API (chat_policy.can_message); no card for it here */}
              <div className="bg-white rounded-card border border-line p-4 shadow-card space-y-3" data-testid="moderation-queue">
                <div className="flex items-center justify-between border-b border-line pb-2">
                  <h4 className="text-xs font-semibold text-ink">{t("hub.moderation")}</h4>
                  {queue.length > 0 && <span className="min-w-[16px] h-4 px-1 rounded-full bg-danger text-white text-caption font-semibold flex items-center justify-center" data-testid="queue-count">{queue.length}</span>}
                </div>
                {queue.length === 0 ? <div className="text-xs text-muted italic py-2 text-center">{t("hub.queue_empty")}</div> : (
                  <div className="space-y-2">
                    {queue.map((item) => (
                      <div key={item.id} className="p-2.5 bg-surface-2 border border-line rounded-tile space-y-2 text-xs" data-testid={`mod-${item.id}`}>
                        <div>
                          <div className="text-caption text-muted">{item.author} · {item.group} · {item.time}</div>
                          <div className="font-medium text-ink">{item.reason}</div>
                          <div className="text-caption text-muted italic mt-0.5">“{item.snippet}”</div>
                        </div>
                        <input value={reasons[item.id] || ""} onChange={(e) => setReasons({ ...reasons, [item.id]: e.target.value })} placeholder={t("hub.reason")} aria-label={t("hub.reason")}
                          className="w-full px-2 py-1 border border-line rounded text-caption bg-white focus:outline-none focus:border-brand" data-testid={`reason-${item.id}`} />
                        <div className="flex gap-1.5">
                          <button onClick={() => moderate(item, "remove")} className="px-2.5 py-1 bg-red-100 hover:bg-red-200 text-red-700 font-semibold text-caption rounded" data-testid={`remove-${item.id}`}>{t("hub.remove")}</button>
                          <button onClick={() => moderate(item, "mute")} className="px-2.5 py-1 bg-amber-100 hover:bg-amber-200 text-amber-800 font-semibold text-caption rounded">{t("hub.mute")}</button>
                          <button onClick={() => moderate(item, "keep")} className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-ink font-semibold text-caption rounded" data-testid={`keep-${item.id}`}>{t("hub.keep")}</button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="bg-white rounded-card border border-line p-4 shadow-card space-y-2">
                <h4 className="text-xs font-semibold text-ink">{t("hub.broadcast")}</h4>
                <p className="text-caption text-muted">{t("hub.broadcast_body")}</p>
                <button onClick={() => setModal(true)} className="w-full py-2 bg-teal hover:bg-teal-hover text-white font-semibold text-xs rounded-card flex items-center justify-center gap-1.5" data-testid="new-broadcast"><Radio className="w-3.5 h-3.5" /><span>{t("hub.new_announcement")}</span></button>
                {history.length > 0 && (
                  <div className="pt-2 space-y-1" data-testid="broadcast-history">
                    <div className="text-caption font-semibold text-muted">{t("hub.recent")}</div>
                    {history.slice(0, 3).map((b) => <div key={b.id} className="text-caption text-ink flex justify-between gap-2"><span className="truncate">{b.title}</span><span className="text-muted flex-shrink-0">{b.delivery.total_recipients} · {b.time}</span></div>)}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {modal && (
          <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50" role="dialog" aria-modal="true" aria-label={t("hub.bc_title")}>
            <div className="bg-white rounded-card max-w-md w-full p-6 space-y-4 shadow-pop border border-line">
              <div className="flex items-center justify-between"><h3 className="text-base font-semibold text-ink">{t("hub.bc_title")}</h3><button onClick={() => setModal(false)} aria-label={t("hub.cancel")} className="p-1 rounded hover:bg-line-soft"><X className="w-4 h-4 text-muted" /></button></div>
              <div className="space-y-3 text-xs">
                <label className="block"><span className="font-semibold text-ink block mb-1">{t("hub.audience")}</span>
                  <select value={bc.audience} onChange={(e) => setBc({ ...bc, audience: e.target.value })} className="w-full p-2 border rounded-tile bg-surface-2" data-testid="bc-audience">
                    <option value="students">{t("hub.aud_students")}</option><option value="parents">{t("hub.aud_parents")}</option><option value="both">{t("hub.aud_both")}</option>
                  </select></label>
                <label className="block"><span className="font-semibold text-ink block mb-1">{t("hub.batches")}</span>
                  <select value={bc.batch} onChange={(e) => setBc({ ...bc, batch: e.target.value })} className="w-full p-2 border rounded-tile bg-surface-2" data-testid="bc-batch">
                    <option value="">{t("hub.all_batches")}</option>{batches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                  </select></label>
                <label className="block"><span className="font-semibold text-ink block mb-1">{t("hub.ann_title")}</span>
                  <input value={bc.title} onChange={(e) => setBc({ ...bc, title: e.target.value })} className="w-full p-2 border rounded-tile bg-surface-2" data-testid="bc-title" /></label>
                <label className="block"><span className="font-semibold text-ink block mb-1">{t("hub.ann_body")}</span>
                  <textarea value={bc.body} onChange={(e) => setBc({ ...bc, body: e.target.value })} rows={3} className="w-full p-2 border rounded-tile bg-surface-2" data-testid="bc-body" /></label>
              </div>
              <div className="flex gap-2 pt-2">
                <button onClick={() => setModal(false)} className="flex-1 py-2 bg-line-soft text-ink font-semibold text-xs rounded-card">{t("hub.cancel")}</button>
                <button onClick={sendBroadcast} disabled={bc.title.trim().length < 3 || bc.body.trim().length < 3} className="flex-1 py-2 bg-teal text-white font-semibold text-xs rounded-card disabled:opacity-50" data-testid="bc-send">{t("hub.send_broadcast")}</button>
              </div>
            </div>
          </div>
        )}

        {toast && (
          <div role="status" className={`fixed bottom-6 right-6 z-50 text-white text-xs font-semibold px-4 py-3 rounded-card shadow-pop flex items-center gap-2 max-w-sm ${toast.ok ? "bg-ink" : "bg-danger"}`} data-testid="toast">
            {toast.ok ? <CheckCircle2 className="w-4 h-4 text-teal flex-shrink-0" /> : <AlertCircle className="w-4 h-4 flex-shrink-0" />} {toast.text}
          </div>
        )}
      </AppShell>
    </RoleGuard>
  );
}
