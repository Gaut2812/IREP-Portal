"use client";

import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowLeft, Check, CheckCheck, Flag, Info, Lock, Pin, Reply, SmilePlus, ThumbsUp, X } from "lucide-react";
import { useAuth } from "@/lib/AuthContext";
import { ApiError, fetchApi } from "@/lib/api";
import { watchMessages } from "@/lib/messageSocket";
import { Button, ConfirmDelete, Input } from "@/components/ui";
import { MessageExtras, type Extras } from "@/components/messages/MessageExtras";
import type { Chat } from "./page";
import { Composer } from "./Composer";

interface Message extends Extras {
  sender_name: string; sender_role?: string; sender_initials?: string; is_mine: boolean;
  message_text?: string; text?: string; created_at: string; time: string;
  is_deleted?: boolean; deleted?: boolean; is_removed?: boolean; is_marked_as_answer?: boolean;
  edited?: boolean; can_edit?: boolean; can_delete?: boolean; seen_count?: number; seen_by?: string[]; read?: boolean;
  reaction_summary?: { emoji: string; count: number }[]; my_emoji?: string; reported_by_me?: boolean;
}
interface History {
  group?: { pinned_note: string | null; moderators: string[]; is_locked: boolean };
  me?: { can_post: boolean; muted_until: string | null };
  messages: Message[]; has_more?: boolean; reactions?: string[];
}
interface GroupInfo { students: number; moderators: number; doubts_answered: number }

const day = (m: Message) => new Date(m.created_at).toLocaleDateString("en-IN", {
  day: "numeric", month: "long", year: "numeric",
});
const localTime = (m: Message) => new Date(m.created_at).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
const body = (m: Message) => m.deleted ? "This message was deleted." : m.message_text ?? m.text ?? "";
const errorText = (e: unknown) => e instanceof ApiError ? e.detail : "Connection interrupted. Please try again.";

type Props = { chat: Chat; avatar: React.ReactNode; back: () => void; refresh: () => Promise<void> };

export function Conversation({ chat, avatar, back, refresh }: Props) {
  const { token } = useAuth();
  const direct = chat.kind === "thread";
  const path = `/${direct ? "threads" : "groups"}/${chat.id}`;
  const endpoint = (id: string) => `/${direct ? "direct-messages" : "messages"}/${id}`;
  const [history, setHistory] = useState<History>();
  const [info, setInfo] = useState<GroupInfo>();
  const [notice, notify] = useState("");
  const [reply, replyTo] = useState<string>();
  const [picker, pick] = useState<string>();
  const [editing, edit] = useState<{ id: string; text: string }>();
  const [remove, confirm] = useState<Message>();
  const [report, flag] = useState<Message>();
  const [reason, explain] = useState("");
  const [paging, setPaging] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const version = useRef(0);
  const pages = useRef(1);

  const load = useCallback(async () => {
    if (document.hidden) return;
    const seq = ++version.current;
    try {
      const result = await fetchApi<History>(`${path}/messages`);
      // Revalidate earlier pages too, so removals and edits propagate to loaded history.
      for (let i = 1; i < pages.current && result.has_more && seq === version.current; i++) {
        const page = await fetchApi<History>(`${path}/messages?before=${result.messages[0].id}`);
        result.messages = [...page.messages, ...result.messages];
        result.has_more = page.has_more;
      }
      if (seq !== version.current) return;
      setHistory(result);
      void refresh();
    } catch (e) {
      if (seq !== version.current) return;
      if (e instanceof ApiError && [403, 404].includes(e.status)) { setHistory(undefined); void refresh(); }
      notify(errorText(e));
    } finally { if (seq === version.current) setPaging(false); }
  }, [path, refresh]);

  useEffect(() => {
    void load();
    const stop = watchMessages(`/ws${path}`, token, load);
    const timer = setInterval(load, 12000);
    document.addEventListener("visibilitychange", load);
    return () => { version.current++; stop(); clearInterval(timer); document.removeEventListener("visibilitychange", load); };
  }, [load, token, path]);

  useLayoutEffect(() => {
    const box = scroll.current;
    if (box && follow.current) box.scrollTop = box.scrollHeight;
  }, [history, reply]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => notify(""), 6000);
    return () => clearTimeout(timer);
  }, [notice]);

  async function change(url: string, payload: object, method = "POST") {
    try {
      await fetchApi(url, { method, body: JSON.stringify(payload) });
      await load();
      return true;
    } catch (e) { notify(errorText(e)); return false; }
  }

  async function showInfo() {
    dialog.current?.showModal();
    try { setInfo(await fetchApi<GroupInfo>(`${path}/info`)); }
    catch (e) { dialog.current?.close(); notify(errorText(e)); }
  }

  const canPost = direct || history?.me?.can_post;
  const group = history?.group;
  const target = history?.messages.find(m => m.id === reply && !m.deleted && !m.is_deleted && !m.is_removed);

  return <section data-testid="conversation" className="flex min-h-0 min-w-0 flex-col bg-surface-2">
    <header className="flex shrink-0 items-center gap-3 border-b border-line bg-white p-3 sm:px-5">
      <button onClick={back} aria-label="Back to chats" className="md:hidden"><ArrowLeft size={20} /></button>
      {avatar}
      <div className="min-w-0 flex-1">
        <h2 className="truncate text-base font-semibold text-ink" title={chat.name}>{chat.name}</h2>
        <p className="truncate text-xs text-muted">{direct ? "Trainer · Private conversation" : group?.is_locked ? "Announcements" : "Group discussion"}</p>
      </div>
      {!direct && <button onClick={showInfo} data-testid="open-info" aria-label="Group information" className="flex items-center gap-2 rounded-tile p-2 text-xs font-semibold text-brand hover:bg-brand-soft">
        <Info size={18} /><span className="hidden sm:inline">Group info</span>
      </button>}
    </header>
    {group?.pinned_note && <p className="flex shrink-0 items-center gap-2 bg-brand-soft px-4 py-2 text-xs text-brand"><Pin size={14} className="shrink-0" /><span className="line-clamp-2 [overflow-wrap:anywhere]">{group.pinned_note}</span></p>}

    <div ref={scroll} data-testid="messages" role="log" aria-label="Messages" className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain p-3 sm:p-5"
      onScroll={({ currentTarget: box }) => { follow.current = box.scrollHeight - box.scrollTop - box.clientHeight < 60; }}>
      {!history && <p className="text-center text-sm text-muted">Loading messages…</p>}
      {history?.has_more && <button disabled={paging} className="mx-auto block text-xs font-semibold text-brand" onClick={() => {
        follow.current = false; pages.current++; setPaging(true); void load();
      }}>{paging ? "Loading…" : "Load earlier messages"}</button>}
      {history?.messages.length === 0 && <p className="py-6 text-center text-sm text-muted">{canPost ? "Start the conversation with a message." : "No announcements yet."}</p>}
      {history?.messages.map((m, index) => {
        const gone = m.deleted || m.is_deleted || m.is_removed;
        const seen = m.read || !!m.seen_count;
        const trainer = direct ? !m.is_mine : m.sender_role === "Trainer";
        const react = (emoji: string) => { pick(undefined); void change(`${endpoint(m.id)}/react`, { emoji }); };
        return <Fragment key={m.id}>
          {(!index || day(m) !== day(history.messages[index - 1])) && <div className="flex items-center gap-3 py-1 text-caption font-semibold text-muted">
            <hr className="flex-1 border-line" />{day(m)}<hr className="flex-1 border-line" />
          </div>}
          <article data-testid={`msg-${m.id}`} className={`flex items-start gap-2 ${m.is_mine ? "flex-row-reverse" : ""}`}>
            <div className={`grid size-8 shrink-0 place-items-center rounded-full text-xs font-semibold text-white ${trainer ? "bg-teal" : m.is_mine ? "bg-brand" : "bg-navy"}`}>
              {m.sender_initials || m.sender_name.split(" ").map(n => n[0]).slice(0, 2).join("")}
            </div>
            <div className={`min-w-0 max-w-[85%] space-y-1.5 rounded-card border px-3.5 py-2.5 text-sm text-ink shadow-card sm:max-w-[76%] ${m.is_mine ? "rounded-tr-sm border-brand-line bg-brand-soft" : "rounded-tl-sm border-line bg-white"}`}>
              <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-brand">
                <span className="[overflow-wrap:anywhere]">{m.is_mine ? "You" : m.sender_name}</span>
                {trainer && <span className="rounded bg-success-soft px-1.5 text-caption text-success">Trainer</span>}
                {!gone && m.is_marked_as_answer && <span className="text-success">Marked as answer</span>}
              </div>
              {editing?.id === m.id && !gone ? <form className="space-y-2" onSubmit={async e => {
                e.preventDefault();
                if (await change(endpoint(m.id), { [direct ? "text" : "message_text"]: editing.text.trim() }, "PATCH")) edit(undefined);
              }}>
                <Input maxLength={4000} data-testid={`edit-input-${m.id}`} value={editing.text} onChange={e => edit({ id: m.id, text: e.target.value })} aria-label="Edit message" />
                <button type="submit" className="mr-3 text-xs font-semibold text-brand" data-testid={`edit-save-${m.id}`} disabled={!editing.text.trim()}>Save</button>
                <button type="button" className="text-xs" onClick={() => edit(undefined)}>Cancel</button>
              </form> : <MessageExtras message={m} direct={direct}>
                <p className={`whitespace-pre-wrap ${gone ? "italic text-muted" : ""}`} data-testid={`text-${m.id}`}>{body(m)}{m.edited && <span className="text-caption text-muted"> (edited)</span>}</p>
              </MessageExtras>}
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-caption text-muted [&_button:hover]:text-brand [&_button]:py-0.5">
                {!gone && <>
                  {canPost && <button onClick={() => replyTo(m.id)} className="flex items-center gap-1"><Reply size={14} />Reply</button>}
                  {!direct && <>
                    {m.reaction_summary?.map(r => <button key={r.emoji} data-testid={`reaction-${m.id}-${r.emoji}`} onClick={() => react(r.emoji)}>{r.emoji} {r.count}</button>)}
                    <button aria-label="Like" data-testid={`react-${m.id}`} aria-pressed={m.my_emoji === "👍"} onClick={() => react("👍")} className="aria-pressed:text-brand"><ThumbsUp size={13} /></button>
                    <button aria-label="Add reaction" data-testid={`add-reaction-${m.id}`} onClick={() => pick(picker === m.id ? undefined : m.id)}><SmilePlus size={14} /></button>
                    {!m.is_mine && (m.reported_by_me ? "Reported" : <button className="flex items-center gap-1" data-testid={`report-${m.id}`} onClick={() => { flag(m); explain(""); dialog.current?.showModal(); }}><Flag size={12} />Report</button>)}
                  </>}
                  {m.can_edit && <button data-testid={`edit-${m.id}`} onClick={() => edit({ id: m.id, text: body(m) })}>Edit</button>}
                  {m.can_delete && <button data-testid={`delete-${m.id}`} onClick={() => confirm(m)}>Delete</button>}
                </>}
                <time className="ml-auto" dateTime={m.created_at}>{localTime(m)}</time>
                {!gone && m.is_mine && <span data-testid={`ticks-${m.id}`} title={m.seen_by?.join(", ")} className="flex items-center gap-1 text-brand">
                  {seen ? <><CheckCheck size={15} />Seen</> : <><Check size={13} />Sent</>}
                </span>}
              </div>
              {picker === m.id && !gone && <div className="flex flex-wrap">{history.reactions?.map(e => <button key={e} className="p-1.5 text-base" data-testid={`pick-${m.id}-${e}`} onClick={() => react(e)}>{e}</button>)}</div>}
            </div>
          </article>
        </Fragment>;
      })}
    </div>

    {notice && <div role="status" data-testid="toast" className="flex items-center justify-between gap-2 bg-navy px-4 py-2 text-xs text-white">{notice}<button aria-label="Dismiss" onClick={() => notify("")}><X size={16} /></button></div>}
    {history && (canPost ? <Composer target={target && { id: target.id, name: target.sender_name, text: body(target) }} cancel={() => replyTo(undefined)}
      notify={notify} send={async (text, extras) => {
        follow.current = true;
        return change(`${path}/messages`, { ...extras, ...(direct ? { text, auto_translate: false } : { message_text: text }) });
      }} /> : <div data-testid="locked-input" className="flex items-center justify-center gap-2 border-t border-line bg-white p-4 text-sm text-muted">
        <Lock size={15} />{history.me?.muted_until ? "Posting is temporarily restricted." : "Only trainers can post here."}
      </div>)}

    <dialog ref={dialog} onClose={() => flag(undefined)} className="m-auto w-[min(92vw,24rem)] space-y-4 rounded-card p-5 text-sm text-ink shadow-pop backdrop:bg-black/40">
      <div className="flex items-center justify-between"><h3 className="font-semibold">{report ? "Report message" : "Group information"}</h3><button aria-label="Close" onClick={() => dialog.current?.close()}><X size={18} /></button></div>
      {report ? <form className="space-y-3" onSubmit={async e => {
        e.preventDefault();
        dialog.current?.close();
        if (await change(`${endpoint(report.id)}/report`, { reason: reason.trim() })) notify("Reported to the moderators.");
      }}>
        <p className="line-clamp-3 text-muted">{body(report)}</p>
        <Input data-testid="report-reason" placeholder="Reason for reporting" aria-label="Reason for reporting" maxLength={255} value={reason} onChange={e => explain(e.target.value)} />
        <Button type="submit" data-testid="report-send" disabled={reason.trim().length < 3}>Send report</Button>
      </form> : <div data-testid="group-info" className="space-y-3 [overflow-wrap:anywhere]">
        <strong>{chat.name}</strong>
        {info && <p>{info.students} students · {info.moderators} moderators · {info.doubts_answered} doubts answered</p>}
        {!!group?.moderators.length && <p>Moderated by {group.moderators.join(" & ")}</p>}
        {group?.pinned_note && <p className="rounded-tile bg-brand-soft p-3">{group.pinned_note}</p>}
        <p className="text-xs text-muted">One-to-one messaging between students is turned off.</p>
      </div>}
    </dialog>
    {remove && <ConfirmDelete itemName={body(remove).slice(0, 60)} note="This message will be deleted for everyone." onClose={() => confirm(undefined)}
      onConfirm={async () => { await fetchApi(endpoint(remove.id), { method: "DELETE" }); await load(); }} />}
  </section>;
}
