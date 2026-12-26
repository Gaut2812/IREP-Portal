"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { GraduationCap, Megaphone, Search, Users, MessageCircle, RefreshCw } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { RoleGuard } from "@/components/RoleGuard";
import { useAuth } from "@/lib/AuthContext";
import { fetchApi, ApiError } from "@/lib/api";
import { watchMessages } from "@/lib/messageSocket";
import { Conversation } from "./Conversation";

export interface Chat {
  id: string; name: string; kind: string; unread: number; last_at: string | null;
  start_with?: string; last_message?: string; preview?: string; avatar?: string;
}

function Avatar({ chat }: { chat: Chat }) {
  const Icon = chat.kind === "announcements" ? Megaphone : chat.kind === "batch" ? GraduationCap : Users;
  return <span className={`grid size-10 shrink-0 place-items-center rounded-full text-sm font-semibold ${chat.kind === "thread" ? "bg-brand text-white" : chat.kind === "announcements" ? "bg-violet/10 text-violet" : "bg-brand-soft text-brand"}`}>
    {chat.kind === "thread" ? chat.avatar || chat.name[0] : <Icon size={19} />}
  </span>;
}

function timestamp(value: string) {
  const date = new Date(value);
  const today = date.toDateString() === new Date().toDateString();
  return date.toLocaleString("en-IN", today ? { hour: "numeric", minute: "2-digit" } : { month: "short", day: "numeric" });
}

export default function DiscussionGroupsPage() {
  return <RoleGuard allowedRoles={["student"]}><AppShell pageTitle="Discussions"><Inbox /></AppShell></RoleGuard>;
}

function Inbox() {
  const { token } = useAuth();
  const [chats, setChats] = useState<Chat[]>([]);
  const [query, search] = useState("");
  const [id, select] = useState<string | null>(null);
  const [error, fail] = useState("");
  const [loading, setLoading] = useState(true);
  const [opening, setOpening] = useState(false);
  const version = useRef(0);
  const first = useRef(true);
  const load = useCallback(async () => {
    const seq = ++version.current;
    try {
      const [{ groups }, { threads }] = await Promise.all([
        fetchApi<{ groups: Chat[] }>("/student/discussions/groups"),
        fetchApi<{ threads: Chat[] }>("/student/threads"),
      ]);
      if (seq !== version.current) return;
      const rows = [...threads, ...groups];
      setChats(rows.sort((a, b) => (b.last_at || "").localeCompare(a.last_at || "")));
      if (first.current && window.matchMedia("(min-width: 768px)").matches) {
        select((groups.find(g => g.kind === "track_doubts") || groups[0])?.id ?? null);
      }
      first.current = false;
      fail("");
    } catch {
      if (seq === version.current) fail("Could not refresh chats.");
    } finally { if (seq === version.current) setLoading(false); }
  }, []);
  useEffect(() => {
    const refresh = () => { if (!document.hidden) void load(); };
    refresh();
    const stop = watchMessages("/ws/inbox", token, refresh);
    const timer = setInterval(refresh, 15000);
    document.addEventListener("visibilitychange", refresh);
    return () => { stop(); clearInterval(timer); document.removeEventListener("visibilitychange", refresh); };
  }, [load, token]);

  async function open(row: Chat) {
    if (!row.start_with) return select(row.id);
    setOpening(true);
    try {
      const result = await fetchApi<{ thread_id: string }>("/threads", {
        method: "POST", body: JSON.stringify({ to_user_id: row.start_with }),
      });
      version.current++;
      setChats(rows => rows.map(item => item.id === row.id ? { ...item, id: result.thread_id, start_with: undefined } : item));
      select(result.thread_id);
      void load();
    } catch (e) { fail(e instanceof ApiError ? e.detail : "Could not open this conversation."); }
    finally { setOpening(false); }
  }

  const current = chats.find(c => c.id === id && !c.start_with);
  const visible = chats.filter(c => `${c.name} ${c.preview || c.last_message || ""}`.toLowerCase().includes(query.trim().toLowerCase()));
  const sections: [string, Chat[]][] = [
    ["My Trainer", visible.filter(c => c.kind === "thread")],
    ["My groups", visible.filter(c => !["thread", "announcements"].includes(c.kind))],
    ["Announcements", visible.filter(c => c.kind === "announcements")],
  ];
  return <div className="grid h-full min-h-0 grid-rows-[minmax(0,1fr)] overflow-hidden rounded-card border border-line bg-white shadow-sm md:grid-cols-[minmax(15rem,31%)_minmax(0,1fr)]">
    <aside data-testid="group-list" className={`${current ? "hidden md:flex" : "flex"} min-h-0 min-w-0 flex-col md:border-r border-line`}>
      <div className="p-4 pb-2">
        <h2 className="mb-3 text-lg font-bold text-ink">Chats</h2>
        <label className="flex items-center gap-2 rounded-tile border border-line bg-surface-2 px-3 focus-within:border-brand">
          <Search size={16} className="text-muted" />
          <input type="search" value={query} onChange={e => search(e.target.value)} placeholder="Search chats" aria-label="Search chats" className="min-w-0 flex-1 bg-transparent py-2 text-sm outline-none" />
        </label>
      </div>
      {error && <button onClick={load} className="flex items-center gap-1 p-3 text-xs text-danger"><RefreshCw size={15} />{error} Retry</button>}
      <div className="min-h-0 overflow-y-auto px-2 pb-3">
        {loading ? <p className="p-3 text-sm text-muted">Loading chats…</p> : !visible.length && <p className="p-3 text-sm text-muted">{query ? "No matching chats." : "No chats assigned yet."}</p>}
        {sections.map(([title, rows]) => rows.length > 0 && <section key={title}>
          <h3 className="px-2 pb-1 pt-4 text-xs font-semibold tracking-wide text-muted">{title}</h3>
          {rows.map(row => <button key={row.id} disabled={opening} onClick={() => open(row)} data-testid={`${row.kind === "thread" ? "trainer" : "group"}-${row.id}`} aria-current={current?.id === row.id}
            className="flex w-full items-center gap-2.5 rounded-tile border border-transparent p-2.5 text-left hover:bg-surface-2 aria-[current=true]:border-brand-line aria-[current=true]:bg-brand-soft">
            <Avatar chat={row} />
            <span className="min-w-0 flex-1">
              <span className="flex items-center justify-between gap-1.5">
                <span className="truncate text-sm font-semibold text-ink" title={row.name}>{row.name}</span>
                {row.last_at && <time className="shrink-0 text-caption text-muted" dateTime={row.last_at}>{timestamp(row.last_at)}</time>}
              </span>
              <span className="mt-1 flex items-center gap-2">
                <span className="flex-1 truncate text-xs text-muted">{row.preview || row.last_message || (row.kind === "thread" ? "Private conversation" : "No messages yet")}</span>
                {row.unread > 0 && <span data-testid={`unread-${row.id}`} className="min-w-5 rounded-full bg-brand px-1 text-center text-xs font-semibold leading-5 text-white">{row.unread}</span>}
              </span>
            </span>
          </button>)}
        </section>)}
      </div>
    </aside>
    {current ? <Conversation key={current.id} chat={current} avatar={<Avatar chat={current} />} back={() => select(null)} refresh={load} /> :
      <div className="hidden flex-col items-center justify-center gap-3 bg-surface-2 text-sm text-muted md:flex"><MessageCircle className="text-brand" />Select a chat to view messages.</div>}
  </div>;
}
