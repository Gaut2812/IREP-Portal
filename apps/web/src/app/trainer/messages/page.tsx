"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { AppShell } from "@/components/AppShell";
import { HowItWorks } from "@/components/ui/HowItWorks";
import { RoleGuard } from "@/components/RoleGuard";
import { useLanguage } from "@/lib/LanguageContext";
import { useAuth } from "@/lib/AuthContext";
import { ApiError, fetchApi } from "@/lib/api";
import { watchMessages } from "@/lib/messageSocket";
import { ThreadMessageBody, type ThreadMsg } from "@/components/messages/ThreadMessageBody";
import { motion } from "motion/react";
import { Search, Send, Radio, AlertCircle, RefreshCw, CheckCircle2, X, Users, ShieldAlert, Megaphone, UsersRound, MessagesSquare } from "lucide-react";
import { cn } from "@/lib/cn";
import { AREA, Avatar, BTN, BTN_SOFT, Empty, FIELD, Page, Pill, SectionHead } from "@/components/trainer/fernly";
import { MessageExtras, type Extras } from "@/components/messages/MessageExtras";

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
        <Page>
        <HowItWorks topic="moderation" steps={5} />
        {groupBatches.length > 0 && <form className="rounded-[20px] bg-surface p-4 shadow-card" onSubmit={async (event) => {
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
            <span aria-hidden className="hidden h-10 w-10 flex-none place-items-center rounded-full bg-[var(--tr-soft)] text-[var(--tr-text)] sm:grid"><UsersRound className="h-5 w-5" /></span>
            <label className="grid min-w-[200px] flex-1 gap-1.5 text-label font-medium text-ink-soft">Group name<input name="name" required maxLength={128} className={FIELD} /></label>
            <label className="grid min-w-[200px] flex-1 gap-1.5 text-label font-medium text-ink-soft">Assigned learning group<select name="batch_id" required defaultValue="" className={FIELD}>
              <option value="">Select a learning group</option>
              {groupBatches.map((batch) => <option value={batch.id} key={batch.id}>{batch.name}</option>)}
            </select></label>
            <label className="flex h-11 items-center gap-2 text-label text-ink-soft"><input type="checkbox" name="announcements" value="true" />Announcements only</label>
            <button type="submit" className={BTN}>Create group</button>
          </fieldset>
        </form>}
        {loading && <div className="grid animate-pulse grid-cols-1 gap-4 lg:grid-cols-12" aria-busy="true" aria-label={t("hub.loading")}><div className="h-96 rounded-[20px] bg-surface lg:col-span-3" /><div className="h-96 rounded-[20px] bg-surface lg:col-span-6" /><div className="h-96 rounded-[20px] bg-surface lg:col-span-3" /></div>}

        {!loading && error && (
          <div className="mx-auto max-w-md space-y-3 rounded-[20px] bg-surface p-8 text-center shadow-card">
            <AlertCircle className="w-8 h-8 text-danger mx-auto" />
            <h2 className="text-base font-semibold text-ink">{t("hub.error_title")}</h2>
            <p className="text-xs text-muted">{error}</p>
            <button onClick={loadThreads} className={BTN}><RefreshCw className="h-4 w-4" /> {t("hub.retry")}</button>
          </div>
        )}

        {!loading && !error && (
          <div className="grid grid-cols-1 gap-4 lg:h-[calc(100vh-150px)] lg:min-h-[560px] lg:grid-cols-12" data-testid="message-hub">
            {/* Threads */}
            <div className="flex max-h-[70vh] flex-col overflow-hidden rounded-[20px] bg-surface p-3.5 shadow-card lg:col-span-3 lg:max-h-none">
              <div className="relative mb-2 flex-shrink-0">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-subtle" />
                <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("hub.search")} aria-label={t("hub.search")} className={cn(FIELD, "pl-10")} />
              </div>
              <div className="flex flex-shrink-0 gap-1 overflow-x-auto rounded-full bg-surface-2 p-1" role="tablist">
                {CATS.map((c) => (
                  <button key={c} role="tab" aria-selected={category === c} onClick={() => setCategory(c)} data-testid={`cat-${c}`}
                    className={cn("tr-focus relative flex-1 whitespace-nowrap rounded-full px-3 py-1.5 text-label font-medium transition-colors", category === c ? "text-[var(--tr-on)]" : "text-muted hover:text-ink")}>
                    {category === c && <motion.span layoutId="tr-hub-cat" aria-hidden className="tr-primary absolute inset-0 rounded-full" transition={{ type: "spring", bounce: 0, duration: 0.4 }} />}
                    <span className="relative">{catLabel[c]}</span></button>
                ))}
              </div>
              <div className="tr-scroll flex-1 space-y-1 overflow-y-auto pt-3" data-testid="thread-list">
                {visible.length === 0 && <Empty icon={MessagesSquare} title={t("hub.no_threads")} />}
                {visible.map((row) => {
                  const active = selected?.id === row.id;
                  return (
                    <button key={row.id} onClick={() => openThread(row)} data-testid={`thread-${row.id}`} aria-current={active}
                      className={cn("tr-focus flex w-full items-start gap-3 rounded-[14px] p-2.5 text-left transition-colors", active ? "bg-[var(--tr-soft)]" : "hover:bg-surface-2")}>
                      {row.kind === "group"
                        ? <span aria-hidden className="grid h-10 w-10 flex-none place-items-center rounded-full bg-[var(--tr-soft)] text-[var(--tr-text)]"><Users className="h-[18px] w-[18px]" /></span>
                        : <Avatar name={row.name} size={40} />}
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-1"><span className="truncate text-label font-semibold text-ink">{row.name}</span><span className="flex-shrink-0 text-caption text-subtle">{row.time}</span></div>
                        <div className="text-caption font-semibold text-[var(--tr-text)]">{row.role_chip}</div>
                        <p className="text-caption text-muted truncate mt-0.5">{row.last_message && "Latest · "}{row.last_message || "Start a conversation"}</p>
                      </div>
                      {row.unread > 0 && <span className="mt-1 grid h-5 min-w-5 flex-shrink-0 place-items-center rounded-full bg-danger px-1 text-caption font-semibold text-white" data-testid={`unread-${row.id}`}>{row.unread}</span>}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Conversation */}
            <div className="flex min-h-[480px] flex-col overflow-hidden rounded-[20px] bg-surface shadow-card lg:col-span-6" data-testid="conversation">
              {!selected && <div className="m-auto"><Empty icon={MessagesSquare} title="Select a conversation to start messaging." /></div>}
              {selected && (
                <>
                  <div className="relative flex flex-shrink-0 items-center justify-between gap-3 border-b border-line px-4 py-3.5">
                    <div className="flex min-w-0 items-center gap-3">
                    {selected.kind === "group"
                      ? <span aria-hidden className="grid h-11 w-11 flex-none place-items-center rounded-full bg-[var(--tr-soft)] text-[var(--tr-text)]"><Users className="h-5 w-5" /></span>
                      : <Avatar name={selected.name} size={44} />}
                    <div className="min-w-0">
                      <h3 className="truncate text-body font-semibold text-ink">{selected.name}</h3>
                      <p className="text-caption text-muted truncate">
                        {selected.kind === "group" ? t("hub.group_note") : th?.child ? fill(t("hub.parent_of"), { child: th.child.name, batch: th.child.batch }) : selected.role_chip}
                        {th && th.contact_role === "parent" && <> · <span className="font-semibold text-[var(--tr-text)]">{th.prefers_tamil ? t("hub.prefers_tamil") : t("hub.prefers_english")}</span></>}
                      </p>
                    </div>
                    </div>
                    {th?.child && <button onClick={() => setShowCard(!showCard)} aria-expanded={showCard} className={cn(BTN_SOFT, "h-9 flex-shrink-0")} data-testid="progress-toggle">{t("hub.progress")}</button>}
                    {showCard && th?.child && (
                      <div className="absolute right-3 top-full z-10 mt-1 w-64 space-y-1 rounded-[16px] bg-surface p-4 text-label shadow-pop" data-testid="progress-card">
                        <div className="font-semibold text-ink">{th.child.name}</div>
                        <div className="text-muted">{th.child.batch}</div>
                        {th.child.readiness !== null && <div className="text-ink">{fill(t("hub.readiness"), { score: th.child.readiness, band: th.child.band || "" })}</div>}
                      </div>
                    )}
                  </div>
                  <div className="tr-scroll flex-1 space-y-3.5 overflow-y-auto bg-surface-2 p-4" data-testid="messages">
                    {detail && detail.messages.length === 0 && <Empty icon={MessagesSquare} title={t("hub.no_messages")} />}
                    {detail?.messages.map((m) => (
                      <div key={m.id} className={`flex flex-col ${m.is_mine ? "items-end" : "items-start"}`}>
                        <div className={cn("max-w-[80%] space-y-1 px-4 py-3 text-label", m.is_mine ? "tr-primary rounded-[18px] rounded-br-[6px]" : "rounded-[18px] rounded-bl-[6px] bg-surface text-ink shadow-card")}>
                          {m.translated && !m.deleted && <p className={`text-caption italic ${m.is_mine ? "text-white/70" : "text-muted"}`} title={m.original_text}>{t("hub.translated")} · {t("hub.original")}: {m.original_text}</p>}
                          <MessageExtras message={m} direct><ThreadMessageBody m={m} meta={m.time} onChanged={() => selected ? loadSelected(selected) : undefined} /></MessageExtras>
                        </div>
                      </div>
                    ))}
                    {groupMsgs?.map((m) => (
                      <div key={m.id} className="flex gap-2.5 text-label">
                        <Avatar name={m.sender_name} size={32} />
                        <div className="min-w-0 rounded-[16px] rounded-tl-[6px] bg-surface px-3.5 py-2.5 shadow-card">
                          <div className="flex flex-wrap items-center gap-1.5"><span className="font-semibold text-ink">{m.sender_name}</span>{m.sender_role === "Trainer" && <Pill tone="success">Trainer</Pill>}
                          <span className="text-caption text-subtle">{m.time}</span></div>
                          <MessageExtras message={m} direct={false}><p className={m.is_removed ? "italic text-subtle" : "text-ink-soft"}>{m.message_text}</p></MessageExtras>
                        </div>
                      </div>
                    ))}
                    <div ref={endRef} />
                  </div>
                  <form onSubmit={send} className="flex-shrink-0 space-y-1.5 border-t border-line p-3">
                    {th?.prefers_tamil && (
                      <label className="flex items-center gap-1.5 text-caption text-muted"><input type="checkbox" checked={autoTranslate} onChange={(e) => setAutoTranslate(e.target.checked)} data-testid="auto-translate" /> {t("hub.auto_translate")}</label>
                    )}
                    <div className="flex items-center gap-2">
                      <input disabled={sending} maxLength={4000} value={reply} onChange={(e) => setReply(e.target.value)} placeholder={t("hub.type")} aria-label={t("hub.type")} data-testid="reply-input"
                        className={cn(FIELD, "h-11 flex-1")} />
                      <button type="submit" disabled={sending} className={cn(BTN, "h-11")} data-testid="send"><span>{t("hub.send")}</span><Send className="h-4 w-4" /></button>
                    </div>
                  </form>
                </>
              )}
            </div>

            {/* Right column */}
            <div className="tr-scroll space-y-4 overflow-y-auto lg:col-span-3">
              {/* who may message whom is enforced by the API (chat_policy.can_message); no card for it here */}
              <div className="space-y-3 rounded-[20px] bg-surface p-4 shadow-card" data-testid="moderation-queue">
                <SectionHead icon={ShieldAlert} title={t("hub.moderation")}
                  actions={queue.length > 0 ? <span className="grid h-6 min-w-6 place-items-center rounded-full bg-danger px-1.5 text-caption font-semibold text-white" data-testid="queue-count">{queue.length}</span> : undefined} />
                {queue.length === 0 ? <div className="py-2 text-center text-label text-muted">{t("hub.queue_empty")}</div> : (
                  <div className="space-y-2">
                    {queue.map((item) => (
                      <div key={item.id} className="space-y-2 rounded-[14px] bg-surface-2 p-3 text-label" data-testid={`mod-${item.id}`}>
                        <div>
                          <div className="text-caption text-muted">{item.author} · {item.group} · {item.time}</div>
                          <div className="font-medium text-ink">{item.reason}</div>
                          <div className="text-caption text-muted italic mt-0.5">“{item.snippet}”</div>
                        </div>
                        <input value={reasons[item.id] || ""} onChange={(e) => setReasons({ ...reasons, [item.id]: e.target.value })} placeholder={t("hub.reason")} aria-label={t("hub.reason")}
                          className={cn(FIELD, "h-9 bg-surface")} data-testid={`reason-${item.id}`} />
                        <div className="flex flex-wrap gap-1.5">
                          <button onClick={() => moderate(item, "remove")} className="tr-focus rounded-full bg-danger-soft px-3 py-1.5 text-caption font-semibold text-danger hover:bg-danger-line" data-testid={`remove-${item.id}`}>{t("hub.remove")}</button>
                          <button onClick={() => moderate(item, "mute")} className="tr-focus rounded-full bg-warning-soft px-3 py-1.5 text-caption font-semibold text-warning hover:bg-warning-line">{t("hub.mute")}</button>
                          <button onClick={() => moderate(item, "keep")} className="tr-focus rounded-full bg-surface px-3 py-1.5 text-caption font-semibold text-ink hover:bg-[var(--tr-soft)]" data-testid={`keep-${item.id}`}>{t("hub.keep")}</button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="tr-swirl space-y-2 rounded-[20px] p-4 shadow-card">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-[17px] font-medium tracking-[-0.02em]">{t("hub.broadcast")}</h4>
                  <span className="grid h-[26px] w-[26px] place-items-center rounded-full bg-[var(--tr-mint)] text-[var(--tr-950)]"><Megaphone className="h-[14px] w-[14px]" /></span>
                </div>
                <p className="text-caption text-[var(--tr-mint-soft)]">{t("hub.broadcast_body")}</p>
                <button onClick={() => setModal(true)} className="flex w-full items-center justify-center gap-1.5 rounded-full bg-[var(--tr-mint)] p-2.5 text-label font-semibold text-[var(--tr-950)] transition-colors hover:bg-[var(--tr-400)]" data-testid="new-broadcast"><Radio className="h-4 w-4" /><span>{t("hub.new_announcement")}</span></button>
                {history.length > 0 && (
                  <div className="pt-2 space-y-1" data-testid="broadcast-history">
                    <div className="text-caption font-semibold text-[var(--tr-mint-soft)]">{t("hub.recent")}</div>
                    {history.slice(0, 3).map((b) => <div key={b.id} className="flex justify-between gap-2 text-caption"><span className="truncate">{b.title}</span><span className="flex-shrink-0 text-[var(--tr-mint-soft)]">{b.delivery.total_recipients} · {b.time}</span></div>)}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        </Page>

        {modal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-[rgb(13_24_17/0.45)] p-4 backdrop-blur-[2px]" role="dialog" aria-modal="true" aria-label={t("hub.bc_title")}>
            <motion.div initial={{ opacity: 0, scale: 0.95, y: 10 }} animate={{ opacity: 1, scale: 1, y: 0 }} transition={{ type: "spring", bounce: 0, duration: 0.4 }}
              className="w-full max-w-md space-y-4 rounded-[22px] bg-surface p-6 text-ink shadow-pop">
              <div className="flex items-center justify-between"><h3 className="text-[20px] font-semibold tracking-[-0.02em] text-ink">{t("hub.bc_title")}</h3><button onClick={() => setModal(false)} aria-label={t("hub.cancel")} className="tr-focus grid h-9 w-9 place-items-center rounded-full hover:bg-surface-2"><X className="h-4 w-4 text-muted" /></button></div>
              <div className="space-y-3 text-label">
                <label className="block"><span className="mb-1.5 block font-medium text-ink-soft">{t("hub.audience")}</span>
                  <select value={bc.audience} onChange={(e) => setBc({ ...bc, audience: e.target.value })} className={FIELD} data-testid="bc-audience">
                    <option value="students">{t("hub.aud_students")}</option><option value="parents">{t("hub.aud_parents")}</option><option value="both">{t("hub.aud_both")}</option>
                  </select></label>
                <label className="block"><span className="mb-1.5 block font-medium text-ink-soft">{t("hub.batches")}</span>
                  <select value={bc.batch} onChange={(e) => setBc({ ...bc, batch: e.target.value })} className={FIELD} data-testid="bc-batch">
                    <option value="">{t("hub.all_batches")}</option>{batches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                  </select></label>
                <label className="block"><span className="mb-1.5 block font-medium text-ink-soft">{t("hub.ann_title")}</span>
                  <input value={bc.title} onChange={(e) => setBc({ ...bc, title: e.target.value })} className={FIELD} data-testid="bc-title" /></label>
                <label className="block"><span className="mb-1.5 block font-medium text-ink-soft">{t("hub.ann_body")}</span>
                  <textarea value={bc.body} onChange={(e) => setBc({ ...bc, body: e.target.value })} rows={3} className={AREA} data-testid="bc-body" /></label>
              </div>
              <div className="flex gap-2 pt-2">
                <button onClick={() => setModal(false)} className={cn(BTN_SOFT, "flex-1")}>{t("hub.cancel")}</button>
                <button onClick={sendBroadcast} disabled={bc.title.trim().length < 3 || bc.body.trim().length < 3} className={cn(BTN, "flex-1")} data-testid="bc-send">{t("hub.send_broadcast")}</button>
              </div>
            </motion.div>
          </div>
        )}

        {toast && (
          <div role="status" className={cn("fixed bottom-6 right-6 z-50 flex max-w-sm items-center gap-2 rounded-full px-5 py-3 text-label font-semibold shadow-pop", toast.ok ? "tr-swirl" : "bg-danger text-white")} data-testid="toast">
            {toast.ok ? <CheckCircle2 className="h-4 w-4 flex-shrink-0 text-[var(--tr-mint)]" /> : <AlertCircle className="h-4 w-4 flex-shrink-0" />} {toast.text}
          </div>
        )}
      </AppShell>
    </RoleGuard>
  );
}
