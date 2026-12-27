"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import dynamic from "next/dynamic";
import { RoleGuard } from "@/components/RoleGuard";
import { useLanguage } from "@/lib/LanguageContext";
import { useAuth } from "@/lib/AuthContext";
import { SpectateBar } from "@/components/labs/SpectateBar";
import { CheckinBox } from "@/components/live/CheckinBox";
import { LivePanels, ReactionBubbles, type Controls } from "@/components/live/LivePanels";
import { fetchApi, WS_BASE } from "@/lib/api";
import {
  Mic, MicOff, Video, VideoOff, Hand, MessageSquare, BarChart2, Cpu, LogOut, ArrowDown, ThumbsUp,
  CheckCircle2, AlertCircle, RefreshCw, Radio, Square, Plus, Send, Clock, Smile,
} from "lucide-react";
import { BrandMark } from "@/components/ui/BrandMark";

// LiveKit touches window, media devices and WebRTC: browser only, and only loaded for LiveKit classes
const LiveKitStage = dynamic(() => import("@/components/live/LiveKitStage"), { ssr: false });
import type { ModerateAction } from "@/components/live/LiveKitStage";
import { PanelSheet, useIsDesktop } from "@/components/live/PanelSheet";
import { startLiveSync } from "@/components/live/liveSync";
type LkJoin = { ws_url: string; token: string; room: string };

interface LiveState extends Partial<Controls> {
  session_id: string; title: string; subtext: string; trainer: string; role: "student" | "trainer"; provider: string;
  is_interview?: boolean;
  meeting: { state: "not_started" | "live" | "ended"; started_at: string | null; ended_at: string | null; is_recording: boolean };
  timer: { elapsed_sec: number; duration_sec: number; label: string };
  schedule: { starts_at: string; ends_at: string; join_window_open: boolean };
  can_join: boolean;
  stage: { sharing_user: string | null; file: string | null; source: string | null; code: string | null; flow_title: string | null; flow_steps: { step: number; title: string; color: string }[] };
  participants: { user_id: string; name: string; initials: string; role: string; is_you: boolean }[];
  more_participants: number; participant_count: number;
  poll: { id: string; question: string; is_open: boolean; total_votes: number; my_vote: string | null; options: { key: string; text: string; color: string; votes: number; pct: number }[] } | null;
  qa: { id: string; author: string; text: string; upvotes: number; my_upvote: boolean; answered_at: string | null }[];
  attendance: { minutes_present: number; total_minutes: number; threshold_minutes: number; threshold_pct: number; marked_present: boolean; joined_at: string | null; is_in_room: boolean } | null;
  attendance_on_track: boolean | null;
  spectate: { url: string; label: string | null } | null;
  share_granted?: boolean;
  share_grants?: string[];
  removed?: { user_id: string; name: string }[];
  // PR 7: "on" follows the recorder's own report (B5); the trainer also gets whether Record is offered
  recording?: { on: boolean; available?: boolean; active?: { id: string; status: "starting" | "recording" | "processing"; started_at: string | null } | null };
}

const FLOW_STYLE: Record<string, string> = {
  blue: "bg-brand-soft border-brand-line text-info", green: "bg-success-soft border-success-line text-success",
  amber: "bg-warning-soft border-warning-line text-warning", purple: "bg-violet-soft border-violet-soft text-violet",
};
const BAR: Record<string, string> = { red: "bg-red-500", teal: "bg-teal", blue: "bg-blue-500", amber: "bg-amber-500", purple: "bg-purple-500" };
const PCT_TEXT: Record<string, string> = { red: "text-red-400", teal: "text-teal", blue: "text-blue-400", amber: "text-amber-400", purple: "text-purple-400" };
const AVATAR = ["bg-brand", "bg-teal", "bg-violet", "bg-warning-fill", "bg-pink-600"];

function fill(template: string, vars: Record<string, string | number>) {
  return Object.entries(vars).reduce((acc, [k, v]) => acc.replace(`{${k}}`, String(v)), template);
}
const fmt = (sec: number) => `${String(Math.floor(sec / 3600)).padStart(2, "0")}:${String(Math.floor((sec % 3600) / 60)).padStart(2, "0")}:${String(sec % 60).padStart(2, "0")}`;

export default function LiveClassroomPage() {
  const params = useParams<{ sessionId: string }>();
  const sessionId = params.sessionId;
  const router = useRouter();
  const { t } = useLanguage();
  const { token } = useAuth();
  const [st, setSt] = useState<LiveState | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [joined, setJoined] = useState(false);
  const [joinUrl, setJoinUrl] = useState<string | null>(null);
  const [joinProvider, setJoinProvider] = useState<string | null>(null);
  const [lk, setLk] = useState<LkJoin | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [mic, setMic] = useState(false);
  const [cam, setCam] = useState(false);
  const [question, setQuestion] = useState("");
  const [pollOpen, setPollOpen] = useState(false);
  const [pollQ, setPollQ] = useState("");
  const [pollOpts, setPollOpts] = useState("");
  const [reactOpen, setReactOpen] = useState(false);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [tick, setTick] = useState(0);
  const [confirmRec, setConfirmRec] = useState(false);
  const [recBusy, setRecBusy] = useState(false);
  const [recBanner, setRecBanner] = useState(false);
  const isDesktop = useIsDesktop();
  const [sheet, setSheet] = useState<string | null>(null);        // phones: the open panel tab
  const autoJoinTried = useRef(false);

  const load = useCallback(async () => {
    try {
      const res = await fetchApi<LiveState>(`/live/${sessionId}`);
      setSt(res);
      setTick(0);
      setError(null);
      if (res.attendance?.is_in_room || (res.role === "trainer" && res.meeting.state === "live")) {
        // already in the room (e.g. after a reload)
        setJoined((j) => j || !!res.attendance?.is_in_room);
      }
    } catch (err: any) {
      setError(err?.detail || err?.message || "error");
    } finally {
      setLoading(false);
    }
  }, [sessionId]);

  useEffect(() => { load(); }, [load]);

  // students: a banner whenever the recorder is running (also for late joiners), gone when it stops
  const recOn = !!(st?.recording?.on ?? st?.meeting.is_recording);
  useEffect(() => { setRecBanner(recOn); }, [recOn]);

  // Realtime: socket messages trigger one spread-out refetch; poll every 20 s while it is open, 5 s while not
  useEffect(() => {
    const url = token && !token.startsWith("mock")
      ? `${WS_BASE}/ws/live/${sessionId}?token=${encodeURIComponent(token)}` : null;
    return startLiveSync({ url, load });
  }, [load, sessionId, token]);

  // local timer between refreshes
  useEffect(() => {
    const id = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), 3000);
    return () => clearTimeout(id);
  }, [toast]);

  const join = useCallback(async () => {
    setBusy(true);
    try {
      const res = await fetchApi<{ join_url: string | null; provider?: string; livekit?: LkJoin }>(
        `/sessions/${sessionId}/join`, { method: "POST" });
      setJoined(true);
      setJoinUrl(res.join_url);
      setJoinProvider(res.provider ?? null);
      setLk(res.provider === "livekit" && res.livekit ? res.livekit : null);
      // Teams cannot be embedded (Master Plan): open the Teams app / web client
      if (res.provider === "teams" && res.join_url) window.open(res.join_url, "_blank", "noopener");
      await load();
    } catch (err: any) {
      setToast(err?.detail || t("live_class.action_failed"));
    } finally {
      setBusy(false);
    }
  }, [sessionId, load, t]);

  // students drop straight into a live room when they arrive from "Join"
  useEffect(() => {
    if (!st || autoJoinTried.current || joined) return;
    if (st.can_join && (st.is_interview || (st.role === "student" && st.meeting.state === "live"))) {
      autoJoinTried.current = true;
      join();
    }
  }, [st, joined, join]);

  const moderate = useCallback(async (userId: string, action: ModerateAction) => {
    try {
      await fetchApi(`/live/${sessionId}/participants/${userId}/moderate`, { method: "POST", body: JSON.stringify({ action }) });
      setToast(t(`live_class.lk_done_${action}`));
      await load();
    } catch (err: any) {
      setToast(err?.detail || t("live_class.action_failed"));
    }
  }, [sessionId, load, t]);

  // removed by the trainer, the class ended, or the network dropped for good
  const onLkGone = useCallback(() => { setLk(null); load(); }, [load]);

  const leave = async () => {
    try { await fetchApi(`/sessions/${sessionId}/leave`, { method: "POST" }); } catch { /* ignore */ }
    router.push(st?.is_interview ? `/${st.role}/interviews` : st?.role === "trainer" ? "/trainer" : "/student/live");
  };


  const endClass = async () => {
    setBusy(true);

    try {
      const res = await fetchApi<{
        attendance: {
          pending?: boolean;
          present?: number;
          absent?: number;
        };
      }>(`/sessions/${sessionId}/end`, {
        method: "POST",
      });

      if (st?.is_interview) {
        router.push("/trainer/interviews");
        return;
      }
      if (res.attendance.pending) {
        setToast(t("live_class.ended_attendance_pending"));
      } else {
        setToast(
          fill(t("live_class.present_on_end"), {
            p: res.attendance.present ?? 0,
            a: res.attendance.absent ?? 0,
          })
        );
      }

      await load();
    } catch (err: any) {
      setToast(
        err?.detail || t("live_class.action_failed")
      );
    } finally {
      setBusy(false);
    }
  };


  const post = async (path: string, body?: unknown) => {
    try {
      await fetchApi(`/live/${sessionId}${path}`, { method: "POST", ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
      await load();
    } catch (err: any) {
      setToast(err?.detail || t("live_class.action_failed"));
    }
  };
  const recordAction = async (action: "start" | "stop") => {
    setRecBusy(true);
    try {
      await fetchApi(`/live/${sessionId}/recording/${action}`, { method: "POST" });
      setToast(t(action === "start" ? "live_class.rec_requested" : "live_class.rec_stopped"));
      await load();
    } catch (err: any) {
      setToast(err?.detail || t("live_class.action_failed"));
    } finally {
      setRecBusy(false);
    }
  };
  const toggleHand = () => post("/hand", { raised: !st?.my_hand });
  const react = (emoji: string) => { setReactOpen(false); post("/react", { emoji }); };
  const muteAll = async () => {
    try {
      const r = await fetchApi<{ muted: number }>(`/live/${sessionId}/mute-all`, { method: "POST" });
      setToast(t("live_class.muted_all").replace("{n}", String(r.muted)));
    } catch (err: any) { setToast(err?.detail || t("live_class.action_failed")); }
  };

  const vote = async (key: string) => {
    try {
      await fetchApi(`/live/${sessionId}/poll/vote`, { method: "POST", body: JSON.stringify({ option: key }) });
      await load();
    } catch (err: any) {
      setToast(err?.detail || t("live_class.action_failed"));
    }
  };

  const ask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!question.trim()) return;
    try {
      await fetchApi(`/live/${sessionId}/qa`, { method: "POST", body: JSON.stringify({ text: question }) });
      setQuestion("");
      await load();
    } catch (err: any) {
      setToast(err?.detail || t("live_class.action_failed"));
    }
  };

  const upvote = async (qid: string) => {
    try { await fetchApi(`/live/${sessionId}/qa/${qid}/upvote`, { method: "POST" }); await load(); } catch { setToast(t("live_class.action_failed")); }
  };
  const answered = async (qid: string) => {
    try { await fetchApi(`/live/${sessionId}/qa/${qid}/answered`, { method: "POST" }); await load(); } catch { setToast(t("live_class.action_failed")); }
  };
  const launchPoll = async () => {
    const options = pollOpts.split("\n").map((o) => o.trim()).filter(Boolean);
    if (!pollQ.trim() || options.length < 2) return;
    try {
      await fetchApi(`/live/${sessionId}/polls`, { method: "POST", body: JSON.stringify({ question: pollQ, options }) });
      setPollOpen(false); setPollQ(""); setPollOpts("");
      await load();
    } catch (err: any) {
      setToast(err?.detail || t("live_class.action_failed"));
    }
  };

  const shell = (children: React.ReactNode) => (
    <RoleGuard allowedRoles={["student", "trainer"]}>
      <div className="h-screen w-screen bg-[#1B2236] text-white flex flex-col font-sans overflow-hidden" data-testid="live-classroom">{children}</div>
    </RoleGuard>
  );

  if (loading) return shell(<div className="flex-1 flex items-center justify-center text-sm text-subtle" aria-busy="true">{t("live_class.loading")}</div>);
  if (error || !st) return shell(
    <div className="flex-1 flex items-center justify-center p-6">
      <div className="bg-[#141A29] border border-[#2D3748] rounded-card p-8 text-center space-y-3 max-w-md">
        <AlertCircle className="w-8 h-8 text-red-400 mx-auto" />
        <h2 className="text-base font-semibold">{t("live_class.error_title")}</h2>
        <p className="text-xs text-subtle">{error}</p>
        <button onClick={load} className="inline-flex items-center gap-1.5 px-4 py-2 bg-brand text-white text-xs font-semibold rounded-tile"><RefreshCw className="w-3.5 h-3.5" /> {t("live_class.retry")}</button>
      </div>
    </div>
  );

  const live = st.meeting.state === "live";
  const elapsed = live ? Math.min(st.timer.duration_sec * 2, st.timer.elapsed_sec + tick) : st.timer.elapsed_sec;
  const isTrainer = st.role === "trainer";
  const a = st.attendance;
  const startsAt = new Date(st.schedule.starts_at).toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit" });

  if (st.is_interview) {
    const ended = st.meeting.state === "ended";
    const connected = !!(joinUrl || lk);
    return shell(<>
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-ink-soft bg-[#141A29] px-4 py-3">
        <div className="flex items-center gap-3"><BrandMark className="h-6 w-6" /><h1 className="text-sm font-semibold">Mock Interview</h1></div>
        <div className="flex items-center gap-3 text-xs text-line">
          <span>{ended ? "Ended" : `${st.participant_count} of 2 connected`}</span>
          <span className="font-mono">{fmt(elapsed)} / {fmt(st.timer.duration_sec)}</span>
        </div>
      </header>
      {ended || !connected ? <div className="flex flex-1 items-center justify-center p-4">
        <div className="w-full max-w-md space-y-4 rounded-card border border-ink-soft bg-[#141A29] p-6">
          <h2 className="font-semibold">{ended ? "Interview ended" : "Private interview room"}</h2>
          <p className="text-xs text-line">Trainer {st.trainer} · {startsAt}</p>
          {!ended && <>
            <button type="button" disabled={busy || !st.can_join}
              onClick={join} className="rounded-tile bg-brand px-4 py-2 text-xs font-semibold disabled:opacity-50">
              {isTrainer ? "Start Interview" : "Join Interview"}
            </button>
            {/* the trainer can always end a started interview, also when the video does not connect */}
            {isTrainer && st.meeting.state === "live" && <button type="button" disabled={busy}
              className="ml-2 rounded-tile bg-danger px-4 py-2 text-xs font-semibold disabled:opacity-50"
              onClick={() => { if (window.confirm("End this interview for both participants?")) void endClass(); }}>End Interview</button>}
          </>}
          <Link href={`/${st.role}/interviews`} className="block text-xs text-line hover:underline">Back to Mock Interviews</Link>
        </div>
      </div> : <div className="flex flex-1 flex-col gap-3 overflow-y-auto p-4">
        <div className="flex min-h-[500px] flex-1 gap-3">
          {lk ? <>
            <LiveKitStage wsUrl={lk.ws_url} token={lk.token} isTrainer={isTrainer} canShare={true}
              shareGrants={st.share_grants ?? []} t={t} onModerate={moderate} onToast={setToast} onDisconnected={onLkGone} />
            {st.chat && <aside className="w-72 overflow-y-auto"><LivePanels sessionId={sessionId} isTrainer={isTrainer} t={t} onChange={load}
              onToast={setToast} c={{ chat: st.chat, pinned: st.pinned || [], hands: [], my_hand: false, reactions: [],
                reaction_choices: [], spotlight: null, all_participants: st.all_participants || [], participant_count: st.participant_count }} /></aside>}
          </> : <div className="flex flex-1 items-center justify-center text-xs text-line" role="status">Video for interviews needs LiveKit.</div>}
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className="rounded-tile border border-ink-soft px-4 py-2 text-xs font-semibold" onClick={leave}>Leave Interview</button>
          {isTrainer && <button type="button" className="rounded-tile bg-danger px-4 py-2 text-xs font-semibold" disabled={busy}
            onClick={() => { if (window.confirm("End this interview for both participants?")) void endClass(); }}>End Interview</button>}
        </div>
      </div>}
      {toast && <p role="status" className="fixed bottom-5 left-5 rounded-tile bg-[#141A29] p-3 text-xs">{toast}</p>}
    </>);
  }

  // Lobby / ended screens
  if (st.meeting.state === "ended" || (!joined && !(isTrainer && live))) {
    return shell(
      <div className="flex-1 flex items-center justify-center p-6">
        <div className="bg-[#141A29] border border-[#2D3748] rounded-card p-8 text-center space-y-4 max-w-md w-full" data-testid="live-lobby">
          <div className="flex items-center justify-center gap-2"><BrandMark className="w-7 h-7" /><span className="font-semibold">{t("live_class.brand")}</span></div>
          <h1 className="text-lg font-semibold">{st.title}</h1>
          <p className="text-xs text-subtle">{st.subtext}</p>
          {st.meeting.state === "ended" ? (
            <>
              <div className="text-sm font-semibold text-teal">{t("live_class.ended_title")}</div>
              <p className="text-xs text-line-strong">{t("live_class.ended_desc")}</p>
              <Link href={isTrainer ? "/trainer/live" : "/student/live"} className="inline-block px-4 py-2 bg-brand text-white text-xs font-semibold rounded-tile">{t("live_class.back_to_sessions")}</Link>
            </>
          ) : (
            <>
              <div className="text-sm font-semibold">{t("live_class.lobby_title")}</div>
              {recOn && !isTrainer && (
                <p role="note" className="flex items-start gap-2 text-left text-xs px-3 py-2 rounded-tile bg-red-950/80 border border-red-800 text-red-200" data-testid="rec-lobby-notice">
                  <span className="mt-1 w-2 h-2 rounded-full bg-red-500 flex-shrink-0" /> {t("live_class.rec_notice")}
                </p>
              )}
              <p className="text-xs text-line-strong">{live ? "" : isTrainer ? "" : st.can_join ? "" : `${t("live_class.lobby_not_started")} ${fill(t("live_class.lobby_opens"), { t: startsAt })}`}</p>
                {isTrainer ? (
                <button onClick={join} disabled={busy} className="w-full py-3 bg-teal hover:bg-teal-hover text-white font-semibold text-sm rounded-card disabled:opacity-50 flex items-center justify-center gap-2" data-testid="start-class">
                  <Radio className="w-4 h-4" /> {t("live_class.start_class")}
                </button>
              ) : (
                <button onClick={join} disabled={busy || !st.can_join} className="w-full py-3 bg-teal hover:bg-teal-hover text-white font-semibold text-sm rounded-card disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-2" data-testid="join-now">
                  <Radio className="w-4 h-4" /> {t("live_class.join_now")}
                </button>
              )}
              <Link href={isTrainer ? "/trainer/live" : "/student/live"} className="block text-xs text-subtle hover:text-white">{t("live_class.back_to_sessions")}</Link>
            </>
          )}
        </div>
        {toast && <div role="status" className="fixed bottom-6 right-6 bg-[#0F172A] border border-ink-soft text-xs font-semibold px-4 py-3 rounded-card" data-testid="toast">{toast}</div>}
      </div>
    );
  }

  // side panels, rendered once: in the desktop column or in the phone sheet
  const chatPanel = st.chat ? (
    <LivePanels sessionId={sessionId} isTrainer={isTrainer} t={t} onChange={load} onToast={setToast}
      c={{
        chat: st.chat, pinned: st.pinned || [], hands: st.hands || [], my_hand: !!st.my_hand, reactions: st.reactions || [],
        reaction_choices: st.reaction_choices || [], spotlight: st.spotlight || null, all_participants: st.all_participants || [],
        participant_count: st.participant_count || 0
      }} />
  ) : null;
  const pollPanel = (
    <section id="poll" className="bg-[#1E293B] border border-ink-soft rounded-card p-3.5 space-y-2.5" data-testid="live-poll">
      <div className="flex items-center justify-between text-xs">
        <span className="font-semibold text-line">{t("live_class.live_poll")}</span>
        {st.poll && <span className="text-caption px-2 py-0.5 rounded-full bg-brand text-white font-semibold">{fill(t("live_class.votes"), { n: st.poll.total_votes })}</span>}
      </div>
      {!st.poll ? <p className="text-caption text-subtle">{t("live_class.no_poll")}</p> : (
        <>
          <p className="text-caption text-line-strong leading-tight font-medium">{st.poll.question}</p>
          <div className="space-y-2 pt-1">
            {st.poll.options.map((o) => {
              const canVote = st.poll!.is_open && !st.poll!.my_vote;
              return (
                <button key={o.key} type="button" disabled={!canVote} onClick={() => vote(o.key)} className={`w-full text-left space-y-1 rounded-tile ${canVote ? "hover:bg-[#0F172A] cursor-pointer p-1 -m-1" : "cursor-default"}`} data-testid={`poll-option-${o.key}`}>
                  <div className={`flex justify-between text-caption ${st.poll!.my_vote === o.key ? "text-white font-semibold" : "text-subtle"}`}>
                    <span>{o.text}{st.poll!.my_vote === o.key ? ` · ${t("live_class.you_voted")}` : ""}</span>
                    <span className={`font-semibold ${PCT_TEXT[o.color] || "text-blue-400"}`}>{o.pct}%</span>
                  </div>
                  <div className="w-full bg-[#0F172A] h-1.5 rounded-full overflow-hidden"><div className={`${BAR[o.color] || "bg-blue-500"} h-full`} style={{ width: `${o.pct}%` }} /></div>
                </button>
              );
            })}
          </div>
        </>
      )}
    </section>
  );
  const qaPanel = (
    <section id="qa" className="bg-[#1E293B] border border-ink-soft rounded-card p-3.5 space-y-2.5 flex-1" data-testid="live-qa">
      <div className="flex items-center justify-between text-xs">
        <span className="font-semibold text-line">{t("live_class.qa")}</span>
        <span className="text-caption text-subtle">{t("live_class.qa_label")}</span>
      </div>
      {st.qa.length === 0 && <p className="text-caption text-subtle">{t("live_class.no_questions")}</p>}
      {st.qa.map((q) => (
        <div key={q.id} className="p-2.5 rounded-tile bg-[#0F172A] border border-ink-soft space-y-1.5 text-xs">
          <div className="flex items-center justify-between">
            <span className="text-caption font-semibold text-teal">{q.author}</span>
            <button onClick={() => upvote(q.id)} aria-pressed={q.my_upvote} aria-label={`${t("live_class.upvote")} ${q.text}`} className={`flex items-center gap-1 text-caption font-semibold ${q.my_upvote ? "text-white" : "text-[#38BDF8]"} hover:text-white`}>
              <ThumbsUp className="w-3 h-3" /><span>{q.upvotes}</span>
            </button>
          </div>
          <p className="text-caption text-line">{q.text}</p>
          {q.answered_at ? (
            <div className="text-caption text-teal font-semibold flex items-center gap-1"><CheckCircle2 className="w-3 h-3" /> {fill(t("live_class.answered_live"), { t: q.answered_at })}</div>
          ) : isTrainer && (
            <button onClick={() => answered(q.id)} className="text-caption text-subtle hover:text-white underline">{t("live_class.mark_answered")}</button>
          )}
        </div>
      ))}
      <form onSubmit={ask} className="flex gap-1.5 pt-1">
        <input value={question} onChange={(e) => setQuestion(e.target.value)} placeholder={t("live_class.ask")} aria-label={t("live_class.ask")} className="flex-1 px-2.5 py-1.5 bg-[#0F172A] border border-ink-soft rounded-tile text-xs text-white placeholder-muted focus:outline-none focus:border-brand" data-testid="qa-input" />
        <button type="submit" aria-label={t("live_class.send")} className="px-2.5 bg-brand rounded-tile"><Send className="w-3.5 h-3.5" /></button>
      </form>
    </section>
  );
  const attendancePanel = isTrainer ? null : (
    <>
      <section className="bg-[#0F172A] border border-ink-soft rounded-card p-3.5 space-y-2 text-xs" data-testid="auto-attendance">
        <div className="flex items-center justify-between font-semibold text-line">
          <span className="flex items-center gap-1.5"><Clock className="w-3.5 h-3.5 text-teal" /> {t("live_class.auto_attendance")}</span>
          {a && <span className="text-teal">{a.minutes_present} / {a.total_minutes} min</span>}
        </div>
        {a ? (
          <>
            <div className="w-full bg-[#1E293B] h-2 rounded-full overflow-hidden" role="progressbar" aria-valuenow={a.minutes_present} aria-valuemin={0} aria-valuemax={a.total_minutes}>
              <div className="bg-teal h-full rounded-full" style={{ width: `${Math.min(100, (a.minutes_present / a.total_minutes) * 100)}%` }} />
            </div>
            <p className="text-caption text-subtle leading-tight">
              {a.joined_at ? fill(t("live_class.attendance_detail"), { j: new Date(a.joined_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }), m: a.minutes_present, t: a.total_minutes }) : t("live_class.not_joined")}{" "}
              {fill(t("live_class.attendance_rule"), { th: a.threshold_minutes, p: a.threshold_pct })}
            </p>
          </>
        ) : <p className="text-caption text-subtle">{t("live_class.not_joined")}</p>}
      </section>

      {/* Class check-in lives here (not in the sidebar): for a student not yet marked present, while the class is live */}
      {live && !a?.marked_present && (
        <section className="bg-[#0F172A] border border-ink-soft rounded-card p-3.5 space-y-2 text-xs" data-testid="live-checkin">
          <div className="font-semibold text-line">{t("checkin.title")}</div>
          <CheckinBox t={t} dark onDone={load} />
        </section>
      )}
    </>
  );
  const sheetTabs = [
    { key: "chat", label: t("live_class.chat"), content: chatPanel, activity: st.chat?.length ?? 0 },
    { key: "poll", label: t("live_class.poll"), content: pollPanel, activity: st.poll ? `${st.poll.id}:${st.poll.is_open}` : "none" },
    { key: "qa", label: t("live_class.qa"), content: qaPanel, activity: st.qa.length },
    ...(attendancePanel ? [{ key: "attendance", label: t("live_class.tab_attendance"), content: attendancePanel }] : []),
  ];
  // the control bar's chat and poll buttons open the sheet on a phone
  const openPanel = (key: string) => (e: React.MouseEvent) => { if (!isDesktop) { e.preventDefault(); setSheet(key); } };

  // trainer's Record / timer / Stop (PR 7): every state comes from the server
  const rec = st.recording;
  const recStatus = rec?.active?.status;
  void tick;                                            // re-render each second for the recording timer
  const recSec = rec?.active?.started_at && recStatus === "recording" ? Math.max(0, Math.floor((Date.now() - new Date(rec.active.started_at).getTime()) / 1000)) : 0;
  const recControl = !isTrainer || !rec ? null : recStatus === "recording" ? (
    <span className="flex items-center gap-2" data-testid="rec-running">
      <span className="font-mono text-caption text-red-300" data-testid="rec-timer">{fmt(recSec)}</span>
      <button onClick={() => recordAction("stop")} disabled={recBusy} className="flex items-center gap-1.5 px-3 py-1.5 border border-red-500 text-red-400 hover:bg-red-950 text-xs font-semibold rounded-tile disabled:opacity-50" data-testid="rec-stop">
        <Square className="w-3.5 h-3.5" /> {t("live_class.rec_stop")}
      </button>
    </span>
  ) : recStatus === "starting" || recStatus === "processing" ? (
    <span role="status" className="text-caption text-red-300 font-semibold" data-testid="rec-pending">
      {t(recStatus === "starting" ? "live_class.rec_starting" : "live_class.rec_saving")}
    </span>
  ) : rec.available ? (
    <button onClick={() => setConfirmRec(true)} disabled={recBusy} className="flex items-center gap-1.5 px-3 py-1.5 bg-[#1E293B] text-red-400 hover:text-white text-xs font-semibold rounded-tile disabled:opacity-50" data-testid="rec-start">
      <span className="w-2 h-2 rounded-full bg-red-500" /> {t("live_class.rec_record")}
    </button>
  ) : null;

  return shell(
    <>
      {/* Top bar (PDF 13) */}
      <header className="h-12 bg-[#141A29] border-b border-[#2D3748] px-4 flex items-center justify-between flex-shrink-0 gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <BrandMark className="w-6 h-6" />
          <span className="font-semibold text-sm flex-shrink-0">{t("live_class.brand")}</span>
          <span className="font-semibold text-xs text-line truncate">{st.title}</span>
          <span className="text-caption text-subtle hidden md:inline truncate">{st.subtext}</span>
        </div>
        <div className="flex items-center gap-3 text-xs flex-shrink-0">
          {recOn && (
            <span data-testid="rec-badge" className="flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-red-950/80 border border-red-800 text-red-400 font-semibold text-caption">
              <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse" /> {t("live_class.rec")}
            </span>
          )}
          <span className="text-caption text-line-strong hidden sm:inline" data-testid="head-count">{t("live_class.in_class").replace("{n}", String(st.participant_count || 0))}</span>
          <span className="font-mono text-line-strong" data-testid="live-timer">{fmt(elapsed)} / {fmt(st.timer.duration_sec)}</span>
          {!isTrainer && st.attendance_on_track !== null && (
            <span className={`${a?.marked_present || st.attendance_on_track ? "chip-green" : "chip-amber"} text-caption font-semibold`} data-testid="attendance-pill">
              {a?.marked_present ? t("live_class.marked_present") : st.attendance_on_track ? t("live_class.attendance_on_track") : t("live_class.attendance_at_risk")}
            </span>
          )}
        </div>
      </header>
      <SpectateBar sessionId={sessionId} spectate={st.spectate} isTrainer={isTrainer} onChange={load} />

      <div className="flex-1 flex overflow-hidden">
        {/* Stage */}
        <div className="flex-1 flex flex-col p-4 gap-3 overflow-hidden min-w-0">
          {recBanner && !isTrainer && (
            <div role="status" className="px-3 py-1.5 rounded-tile bg-red-950/80 border border-red-800 text-red-200 text-xs flex items-center gap-2" data-testid="rec-banner">
              <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse flex-shrink-0" />
              <span className="flex-1">{t("live_class.rec_notice")}</span>
              <button onClick={() => setRecBanner(false)} aria-label={t("live_class.close")} className="text-red-300 hover:text-white">✕</button>
            </div>
          )}
          {st.spotlight && (
            <div className="px-3 py-1.5 rounded-tile bg-warning-fill text-ink text-xs font-semibold flex items-center gap-1.5" data-testid="spotlight-banner">
              ★ {t("live_class.spotlight_on").replace("{name}", st.spotlight.name)}
            </div>
          )}
          <div className="relative flex-1 bg-[#141A29] rounded-card border border-[#2D3748] p-4 flex flex-col overflow-hidden">
            <ReactionBubbles reactions={st.reactions || []} />
            {joinUrl && joinProvider === "teams" ? (
              <div className="flex-1 flex flex-col items-center justify-center gap-3 text-center" data-testid="teams-join">
                <p className="text-sm text-line font-semibold">{t("live_class.teams_opened")}</p>
                <a href={joinUrl} target="_blank" rel="noopener noreferrer" className="px-4 py-2.5 bg-violet text-white text-xs font-semibold rounded-card" data-testid="teams-join-link">
                  {t("live_class.join_in_teams")}
                </a>
                <p className="text-caption text-subtle max-w-sm">{t("live_class.teams_attendance_note")}</p>
                {!isTrainer && <p className="text-caption text-subtle max-w-sm" data-testid="teams-name-rule">{t("live_class.teams_name_rule")}</p>}
              </div>
            ) : lk ? (
              <LiveKitStage wsUrl={lk.ws_url} token={lk.token} isTrainer={isTrainer} canShare={!!st.share_granted}
                shareGrants={st.share_grants ?? []} removed={st.removed ?? []}
                raisedHands={(st.hands ?? []).map((h) => h.user_id)} spotlightId={st.spotlight?.user_id ?? null} t={t} onModerate={moderate} onToast={setToast} onDisconnected={onLkGone} />
            ) : st.provider === "livekit" ? (
              <div className="flex-1 flex flex-col items-center justify-center gap-3 text-center" data-testid="lk-reconnect">
                <p className="text-sm text-line font-semibold">{t("live_class.lk_not_connected")}</p>
                <button onClick={join} disabled={busy || !st.can_join} className="px-4 py-2.5 bg-teal hover:bg-teal-hover text-white text-xs font-semibold rounded-card disabled:opacity-40" data-testid="lk-connect">
                  {t("live_class.lk_connect")}
                </button>
                <p className="text-caption text-subtle max-w-sm">{t("live_class.lk_camera_note")}</p>
              </div>
            ) : joinUrl ? (
              <iframe src={joinUrl} title={st.title} className="flex-1 w-full rounded-card bg-black" allow="camera; microphone; display-capture; fullscreen" />
            ) : (
              <>
                <div className="flex items-center justify-between pb-3 border-b border-[#2D3748] gap-2">
                  <div className="flex items-center gap-2 text-xs min-w-0">
                    <span className="w-2.5 h-2.5 rounded-full bg-teal flex-shrink-0" />
                    <span className="font-semibold text-line truncate" data-testid="stage-sharing">
                      {st.stage.sharing_user ? <>{fill(t("live_class.sharing"), { n: st.stage.sharing_user })} · <code className="font-mono text-teal">{st.stage.file}</code></> : t("live_class.waiting_share")}
                    </span>
                  </div>
                  {st.stage.source && <span className="text-caption text-subtle bg-[#1E293B] px-2 py-0.5 rounded flex-shrink-0">{st.stage.source}</span>}
                </div>
                <div className="flex-1 grid grid-cols-1 md:grid-cols-12 gap-4 py-3 overflow-hidden">
                  <pre className="md:col-span-8 bg-[#0F172A] rounded-card p-3.5 font-mono text-xs overflow-auto border border-[#1E293B] text-line leading-relaxed whitespace-pre-wrap" data-testid="stage-code">{st.stage.code}</pre>
                  {st.stage.flow_steps.length > 0 && (
                    <div className="md:col-span-4 bg-white rounded-card p-4 text-ink flex flex-col shadow-pop" data-testid="stage-flow">
                      <div className="text-xs font-semibold border-b border-line pb-2 text-center">{st.stage.flow_title}</div>
                      <div className="space-y-2 py-2">
                        {st.stage.flow_steps.map((f, i) => (
                          <React.Fragment key={f.step}>
                            <div className={`p-2 rounded-tile border text-center text-xs font-semibold ${FLOW_STYLE[f.color] || FLOW_STYLE.blue}`}>{f.step}. {f.title}</div>
                            {i < st.stage.flow_steps.length - 1 && <div className="flex justify-center text-subtle"><ArrowDown className="w-3.5 h-3.5" /></div>}
                          </React.Fragment>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </>
            )}
            {/* Participant tiles */}
            {st.provider !== "livekit" && <div className="flex items-center gap-2 pt-2 border-t border-[#2D3748] overflow-x-auto" data-testid="participants">
              {st.participants.map((p, i) => (
                <div key={p.user_id} className="flex items-center gap-1.5 px-2.5 py-1 rounded-tile bg-[#1E293B] border border-ink-soft text-xs flex-shrink-0">
                  <span className={`w-5 h-5 rounded-full ${AVATAR[i % AVATAR.length]} text-white font-semibold text-caption flex items-center justify-center`}>{p.initials}</span>
                  <span className="text-caption text-line whitespace-nowrap">{p.name}{p.role === "trainer" ? ` (${t("live_class.trainer")})` : p.is_you ? ` (${t("live_class.you")})` : ""}</span>
                </div>
              ))}
              {st.more_participants > 0 && <span className="text-caption text-subtle px-2 flex-shrink-0">{fill(t("live_class.more"), { n: st.more_participants })}</span>}
            </div>}
          </div>

          {/* Control bar */}
          <div className="h-12 bg-[#141A29] rounded-card border border-[#2D3748] px-4 flex items-center justify-between flex-shrink-0">
            <div className="flex items-center gap-2">
              {st.provider !== "livekit" && <>
                <button onClick={() => setMic(!mic)} aria-label={mic ? t("live_class.mute") : t("live_class.unmute")} aria-pressed={mic} className={`p-2 rounded-tile ${mic ? "bg-teal" : "bg-[#1E293B] text-subtle hover:text-white"}`}>{mic ? <Mic className="w-4 h-4" /> : <MicOff className="w-4 h-4" />}</button>
                <button onClick={() => setCam(!cam)} aria-label={t("live_class.camera")} aria-pressed={cam} className={`p-2 rounded-tile ${cam ? "bg-teal" : "bg-[#1E293B] text-subtle hover:text-white"}`}>{cam ? <Video className="w-4 h-4" /> : <VideoOff className="w-4 h-4" />}</button>
              </>}
              {!isTrainer && (
                <button onClick={toggleHand} aria-label={st.my_hand ? t("live_class.lower_my_hand") : t("live_class.raise_hand")} aria-pressed={!!st.my_hand} data-testid="hand-toggle"
                  className={`p-2 rounded-tile ${st.my_hand ? "bg-warning-fill text-ink" : "bg-[#1E293B] text-subtle hover:text-white"}`}><Hand className="w-4 h-4" /></button>
              )}
              <div className="relative">
                <button onClick={() => setReactOpen(!reactOpen)} aria-expanded={reactOpen} aria-label={t("live_class.react")} data-testid="react-open"
                  className="p-2 rounded-tile bg-[#1E293B] text-subtle hover:text-white"><Smile className="w-4 h-4" /></button>
                {reactOpen && (
                  <div className="absolute bottom-11 left-0 z-20 bg-[#0F172A] border border-ink-soft rounded-card p-1 flex gap-0.5" role="menu" data-testid="react-menu">
                    {(st.reaction_choices || []).map((e) => (
                      <button key={e} role="menuitem" onClick={() => react(e)} className="w-9 h-9 rounded-tile text-lg hover:bg-[#1E293B]" data-testid={`react-${e}`}>{e}</button>
                    ))}
                  </div>
                )}
              </div>
              <a href="#chat" onClick={openPanel("chat")} aria-label={t("live_class.chat")} className="p-2 rounded-tile bg-[#1E293B] text-subtle hover:text-white"><MessageSquare className="w-4 h-4" /></a>
              {isTrainer ? (
                <button onClick={() => setPollOpen(true)} aria-label={t("live_class.new_poll")} className="p-2 rounded-tile bg-[#1E293B] text-subtle hover:text-white" data-testid="new-poll"><BarChart2 className="w-4 h-4" /></button>
              ) : (
                <a href="#poll" onClick={openPanel("poll")} aria-label={t("live_class.poll")} className="p-2 rounded-tile bg-[#1E293B] text-subtle hover:text-white"><BarChart2 className="w-4 h-4" /></a>
              )}
              <a href={isTrainer ? "/trainer/labs" : "/student/labs"} target="_blank" rel="noopener noreferrer" aria-label={`${t("live_class.lab")} (${t("live_class.new_tab")})`}
                title={t("live_class.lab_new_tab")} className="p-2 rounded-tile bg-[#1E293B] text-teal hover:text-white" data-testid="open-lab"><Cpu className="w-4 h-4" /></a>
              {isTrainer && (
                <button onClick={muteAll} aria-label={t("live_class.mute_all")} title={t("live_class.mute_all")} className="p-2 rounded-tile bg-[#1E293B] text-subtle hover:text-white" data-testid="mute-all"><MicOff className="w-4 h-4" /></button>
              )}
            </div>
            <div className="flex items-center gap-2">
              {isTrainer && recControl}
              {isTrainer && (
                <button onClick={() => setConfirmEnd(true)} disabled={busy} className="flex items-center gap-1.5 px-3 py-1.5 border border-red-500 text-red-400 hover:bg-red-950 text-xs font-semibold rounded-tile disabled:opacity-50" data-testid="end-class">
                  <Square className="w-3.5 h-3.5" /> {t("live_class.end_for_all")}
                </button>
              )}
              <button onClick={leave} className="flex items-center gap-1.5 px-4 py-1.5 bg-danger hover:bg-danger text-white text-xs font-semibold rounded-tile" data-testid="leave">
                <LogOut className="w-3.5 h-3.5" /> {isTrainer ? t("live_class.leave_keep") : t("live_class.leave")}
              </button>
            </div>
          </div>
          {!isDesktop && (
            <PanelSheet tabs={sheetTabs} open={sheet} onOpen={setSheet} closeLabel={t("live_class.close")} newLabel={t("live_class.new_activity")} />
          )}
        </div>

        {/* Right column (desktop); phones get the same panels in a bottom sheet (PanelSheet, B10) */}
        {isDesktop && (
          <aside className="w-80 bg-[#141A29] border-l border-[#2D3748] p-4 flex flex-col gap-4 overflow-y-auto" data-testid="live-side-column">
            {chatPanel}
            {pollPanel}
            {qaPanel}
            {attendancePanel}
          </aside>
        )}
      </div>

      {pollOpen && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center p-4 z-50" role="dialog" aria-modal="true" aria-label={t("live_class.new_poll")}>
          <div className="bg-[#141A29] border border-ink-soft rounded-card max-w-md w-full p-5 space-y-3">
            <h3 className="text-sm font-semibold flex items-center gap-2"><Plus className="w-4 h-4" /> {t("live_class.new_poll")}</h3>
            <label className="block text-xs font-semibold">{t("live_class.poll_question")}
              <input value={pollQ} onChange={(e) => setPollQ(e.target.value)} className="mt-1 w-full px-3 py-2 bg-[#0F172A] border border-ink-soft rounded-tile text-xs focus:outline-none focus:border-brand" data-testid="poll-question" />
            </label>
            <label className="block text-xs font-semibold">{t("live_class.poll_options")}
              <textarea rows={3} value={pollOpts} onChange={(e) => setPollOpts(e.target.value)} className="mt-1 w-full px-3 py-2 bg-[#0F172A] border border-ink-soft rounded-tile text-xs focus:outline-none focus:border-brand" data-testid="poll-options" />
            </label>
            <div className="flex gap-2">
              <button onClick={() => setPollOpen(false)} className="flex-1 py-2 bg-[#1E293B] text-xs font-semibold rounded-tile">✕</button>
              <button onClick={launchPoll} className="flex-1 py-2 bg-teal text-xs font-semibold rounded-tile" data-testid="launch-poll">{t("live_class.launch_poll")}</button>
            </div>
          </div>
        </div>
      )}

      {confirmEnd && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center p-4 z-50" role="alertdialog" aria-modal="true" aria-labelledby="end-title" data-testid="end-confirm">
          <div className="bg-[#141A29] border border-ink-soft rounded-card max-w-sm w-full p-5 space-y-3">
            <h3 id="end-title" className="text-sm font-semibold">{t("live_class.end_confirm_title")}</h3>
            <p className="text-xs text-line-strong">{t("live_class.end_confirm_body")}</p>
            <div className="flex gap-2">
              <button autoFocus onClick={() => setConfirmEnd(false)} className="flex-1 py-2 bg-[#1E293B] text-xs font-semibold rounded-tile">{t("live_class.keep_going")}</button>
              <button onClick={() => { setConfirmEnd(false); endClass(); }} className="flex-1 py-2 bg-danger text-white text-xs font-semibold rounded-tile" data-testid="end-confirm-ok">{t("live_class.end_for_all")}</button>
            </div>
          </div>
        </div>
      )}

      {confirmRec && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center p-4 z-50" role="alertdialog" aria-modal="true" aria-labelledby="rec-title" aria-describedby="rec-body" data-testid="rec-confirm">
          <div className="bg-[#141A29] border border-ink-soft rounded-card max-w-sm w-full p-5 space-y-3">
            <h3 id="rec-title" className="text-sm font-semibold">{t("live_class.rec_confirm_title")}</h3>
            <p id="rec-body" className="text-xs text-line-strong">{t("live_class.rec_confirm_body")}</p>
            <div className="flex gap-2">
              <button autoFocus onClick={() => setConfirmRec(false)} className="flex-1 py-2 bg-[#1E293B] text-xs font-semibold rounded-tile">{t("live_class.rec_cancel")}</button>
              <button onClick={() => { setConfirmRec(false); recordAction("start"); }} className="flex-1 py-2 bg-danger text-white text-xs font-semibold rounded-tile" data-testid="rec-confirm-ok">{t("live_class.rec_confirm_ok")}</button>
            </div>
          </div>
        </div>
      )}

      {toast && <div role="status" className="fixed bottom-20 right-6 z-50 bg-[#0F172A] border border-ink-soft text-xs font-semibold px-4 py-3 rounded-card shadow-pop" data-testid="toast">{toast}</div>}
    </>
  );
}
