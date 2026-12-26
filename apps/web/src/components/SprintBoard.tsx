"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import {
  DndContext,
  DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  closestCorners,
} from "@dnd-kit/core";
import { CSS } from "@dnd-kit/utilities";
import Link from "next/link";
import SubmitCode from "@/components/SubmitCode";
import { AppShell } from "@/components/AppShell";

import { useLanguage } from "@/lib/LanguageContext";
import { useAuth } from "@/lib/AuthContext";
import { fetchApi, WS_BASE } from "@/lib/api";
import {
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  Users,
  GitPullRequest,
  Sparkles,
  X,
  XCircle,
  ExternalLink,
  Plus,
  Pencil,
  Trash2,
  Target,
  ChevronDown,
} from "lucide-react";
import { ConfirmDelete } from "@/components/ui";

type ColKey = "todo" | "in_progress" | "code_review" | "done";
interface Task {
  id: string;
  title: string;
  tag: string;
  tag_type: string;
  assignee_initials: string;
  assignee_name: string;
  story_points: number;
  pr_id: string | null;
  pr_number: string | null;
  pr_status: string | null;
  position: number;
  assignee_student_id: string | null;
  can_delete: boolean;
  can_edit: boolean;
  can_assign: boolean;
  can_estimate: boolean;
  allowed_columns: ColKey[];
  priority: string;
  due_on: string | null;
  work_submissions: { note: string; submitted_at: string; feedback?: string; reviewed_at?: string }[];
}
type WorkNote = { submission?: string; feedback?: string };
interface Member {
  student_id: string;
  name: string;
  initials: string;
  role: string;
  batch: string | null;
}
interface Board {
  team: {
    requires_evidence: boolean;
    id: string;
    name: string;
    project_title: string;
    client: string;
    repo: string | null;
    members: number;
    description: string | null;
    goals: string[];
  };
  member_list: Member[];
  can_manage: boolean;
  can_plan: boolean;
  viewer_student_id: string | null;
  standup_submitted: boolean;
  sprint: {
    name: string | null;
    ends_on: string | null;
    id: string;
    number: number;
    total: number;
    ends_week: number;
    goal: string | null;
    status: string;
  } | null;
  change_request: { id: string; code: string; title: string; description: string | null; status: string } | null;
  columns: { key: ColKey; label: string; tasks: Task[] }[];
  metrics: {
    progress_pct: number;
    points_done: number;
    points_total: number;
    velocity_last: number | null;
    tasks_done: number;
    tasks_total: number;
  };
  build: {
    status: string;
    run_number: number;
    workflow: string;
    environment: string | null;
    url: string | null;
    finished_ago: string | null;
  } | null;
  standups_today: number;
}

const TAG: Record<string, string> = {
  ai: "chip-purple",
  backend: "chip-blue",
  frontend: "chip-amber",
  qa: "chip-red",
  devops: "chip-green",
  feature: "chip-blue",
};
const AVATAR: Record<ColKey, string> = {
  todo: "bg-navy",
  in_progress: "bg-teal",
  code_review: "bg-violet",
  done: "bg-muted",
};
const COUNT: Record<ColKey, string> = {
  todo: "bg-white border-line text-muted",
  in_progress: "bg-brand-soft border-brand-line text-info",
  code_review: "bg-warning-soft border-warning-line text-warning",
  done: "bg-success-soft border-success-line text-success",
};
type StandupRow = {
  id: string;
  name: string;
  date: string;
  yesterday: string;
  today: string;
  blockers: string | null;
};

function fill(template: string, vars: Record<string, string | number>) {
  return Object.entries(vars).reduce((acc, [k, v]) => acc.replace(`{${k}}`, String(v)), template);
}

function Card({
  requiresEvidence,
  task,
  col,
  canManage,
  viewerId,
  onMove,
  onEdit,
  onDelete,
  t,
}: {
  requiresEvidence: boolean;
  task: Task;
  col: ColKey;
  canManage: boolean;
  viewerId: string | null;
  onMove: (id: string, to: ColKey, note?: WorkNote) => void;
  onEdit: (t: Task) => void;
  onDelete: (t: Task) => void;
  t: (k: string) => string;
}) {
  const [workNote, setWorkNote] = useState("");
  const history = task.work_submissions ?? [];
  const canSubmit = !canManage && col === "in_progress" && task.allowed_columns.includes("code_review");
  const requiresFeedback = canManage && !task.pr_id && col === "code_review" && history.length > 0;
  const feedback = requiresFeedback ? { feedback: workNote.trim() } : undefined;
  const canReview = !requiresFeedback || workNote.trim().length >= 3;
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: task.id,
    data: { col, note: canSubmit ? { submission: workNote.trim() || undefined } : feedback },
    disabled: task.allowed_columns.length <= 1,
  });
  const style = { transform: CSS.Translate.toString(transform), zIndex: isDragging ? 50 : undefined };
  const prLabel = task.pr_number
    ? task.pr_status === "approved"
      ? "pr_approved"
      : task.pr_status === "changes_requested"
        ? "pr_changes"
        : "pr_pending"
    : null;
  return (
    <div
      ref={setNodeRef}
      style={style}
      data-testid={`card-${task.id}`}
      className={`bg-white p-3 rounded-card border border-line shadow-card space-y-2 ${isDragging ? "opacity-80 shadow-pop ring-2 ring-brand" : "hover:border-brand"}`}
    >
      <div
        {...listeners}
        {...attributes}
        className={`${task.allowed_columns.length > 1 ? "cursor-grab active:cursor-grabbing" : ""} focus:outline-none focus-visible:ring-2 focus-visible:ring-brand rounded`}
        aria-roledescription="draggable card"
      >
        <p className={`text-xs font-semibold leading-tight ${col === "done" ? "text-muted" : "text-ink"}`}>
          {task.title}
        </p>
      </div>
      <div className="flex items-center gap-1 justify-end -mt-1">
        <span className="text-caption text-subtle mr-auto">
          {task.story_points} {t("board.pts")}
        </span>
        {canManage && task.can_edit && (
          <button
            type="button"
            onClick={() => onEdit(task)}
            className="p-1 rounded-tile text-subtle hover:text-brand hover:bg-brand-soft"
            aria-label={`${t("board.edit_task")}: ${task.title}`}
            data-testid={`edit-${task.id}`}
          >
            <Pencil className="w-3.5 h-3.5" />
          </button>
        )}
        {canManage && task.can_delete && (
          <button
            type="button"
            onClick={() => onDelete(task)}
            className="p-1 rounded-tile text-subtle hover:text-danger hover:bg-danger-soft"
            aria-label={`${t("board.delete_task")}: ${task.title}`}
            data-testid={`delete-${task.id}`}
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 flex-wrap min-w-0">
          {col === "done" ? (
            <span className="chip-green text-caption">{t("board.col_done")}</span>
          ) : (
            <span className={`${TAG[task.tag_type] || "chip-blue"} text-caption`}>{task.tag}</span>
          )}
          {task.pr_number && (
            <span
              className={`text-caption font-mono flex items-center gap-0.5 ${task.pr_status === "approved" ? "text-success" : task.pr_status === "changes_requested" ? "text-danger" : "text-warning"}`}
              title={prLabel ? fill(t(`board.${prLabel}`), { n: task.pr_number }) : ""}
            >
              <GitPullRequest className="w-3 h-3" /> {task.pr_number}
            </span>
          )}
        </div>
        <span
          className={`w-6 h-6 rounded-full ${AVATAR[col]} text-white text-caption font-semibold flex items-center justify-center flex-shrink-0`}
          title={task.assignee_name}
        >
          {task.assignee_initials}
        </span>
      </div>
      <p className="text-caption text-muted">
        Assigned to: {task.assignee_name}
        {viewerId && task.assignee_student_id === viewerId ? " (You)" : ""}
      </p>
      <p className="text-caption capitalize font-semibold">
        {task.priority} priority ·{" "}
        {col === "code_review" ? "Under Review" : col === "done" ? "Completed" : t(`board.col_${col}`)}
      </p>
      {!task.due_on && <p className="text-caption text-muted">No deadline</p>}
      {task.due_on && (
        <p className="text-caption text-muted">
          Due <time dateTime={task.due_on}>{task.due_on}</time>
        </p>
      )}
      {task.pr_id && (
        <Link
          className="block text-xs font-semibold text-brand"
          href={(canManage ? "/trainer/reviews/" : "/student/projects/reviews/") + task.pr_id}
        >
          {canManage
            ? "Open code review"
            : task.pr_status === "changes_requested"
              ? "View feedback and revise"
              : "View code review"}
        </Link>
      )}
      {canSubmit && !task.pr_id && !task.pr_number && <SubmitCode taskId={task.id} />}
      {history.length > 0 && (
        <details className="rounded-tile border border-line p-2 text-caption">
          <summary className="cursor-pointer">Submitted work</summary>
          {history.map((entry) => (
            <div key={entry.submitted_at} className="mt-2 space-y-1 break-words">
              <p className="whitespace-pre-wrap">{entry.note}</p>
              {entry.feedback && (
                <p className="whitespace-pre-wrap text-brand">Trainer feedback. {entry.feedback}</p>
              )}
            </div>
          ))}
        </details>
      )}
      {(canSubmit || requiresFeedback) && (
        <label className="block text-caption font-medium">
          {requiresFeedback ? "Review feedback" : "Submission note or link"}
          <textarea
            value={workNote}
            onChange={(event) => setWorkNote(event.target.value)}
            maxLength={requiresFeedback ? 4000 : 8000}
            rows={2}
            className="mt-1 w-full rounded-tile border border-line p-2"
          />
        </label>
      )}
      {canManage ? (
        <>
          <label className="sr-only" htmlFor={`move-${task.id}`}>
            {t("board.move_to")}
          </label>
          <select
            id={`move-${task.id}`}
            value={col}
            disabled={task.allowed_columns.length <= 1 || !canReview}
            onChange={(e) => onMove(task.id, e.target.value as ColKey, feedback)}
            className="w-full text-caption text-muted bg-surface-2 border border-line rounded px-1 py-0.5 focus:outline-none focus:border-brand"
            data-testid={`move-${task.id}`}
          >
            {task.allowed_columns.map((c) => (
              <option key={c} value={c}>
                {t("board.move_to")}: {t(`board.col_${c}`)}
              </option>
            ))}
          </select>
          {col === "code_review" && task.allowed_columns.includes("done") && (
            <button
              type="button"
              disabled={!canReview}
              onClick={() => onMove(task.id, "done", feedback)}
              className="w-full py-1.5 rounded-tile bg-brand text-white text-xs font-semibold disabled:opacity-50"
              data-testid={`approve-${task.id}`}
            >
              Approve task
            </button>
          )}
          {col === "code_review" && task.allowed_columns.includes("in_progress") && (
            <button
              type="button"
              disabled={!canReview}
              onClick={() => onMove(task.id, "in_progress", feedback)}
              className="w-full py-1.5 rounded-tile border border-line text-xs font-semibold disabled:opacity-50"
              data-testid={`request-changes-${task.id}`}
            >
              Request changes
            </button>
          )}
        </>
      ) : (
        <>
          {col === "todo" && task.allowed_columns.includes("in_progress") && (
            <button
              type="button"
              onClick={() => onMove(task.id, "in_progress")}
              className="w-full py-1.5 rounded-tile bg-brand text-white text-xs font-semibold"
              data-testid={`start-${task.id}`}
            >
              Start task
            </button>
          )}
          {canSubmit && (
            <button
              type="button"
              disabled={
                (requiresEvidence || !!task.due_on || history.length > 0) &&
                !task.pr_number &&
                workNote.trim().length < 3
              }
              onClick={() =>
                onMove(task.id, "code_review", workNote.trim() ? { submission: workNote.trim() } : undefined)
              }
              className="w-full py-1.5 rounded-tile bg-brand text-white text-xs font-semibold disabled:opacity-50"
              data-testid={`submit-${task.id}`}
            >
              Submit for review
            </button>
          )}
          {col === "code_review" && (
            <p className="text-caption text-muted">
              Awaiting trainer review{task.pr_status === "approved" ? " / GitHub merge" : ""}
            </p>
          )}
        </>
      )}
    </div>
  );
}

function Column({
  col,
  tasks,
  children,
  t,
}: {
  col: ColKey;
  tasks: Task[];
  children: React.ReactNode;
  t: (k: string) => string;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: `col-${col}`, data: { col } });
  return (
    <div
      ref={setNodeRef}
      data-testid={`col-${col}`}
      className={`rounded-card border p-3.5 space-y-3 min-h-[200px] transition-colors ${isOver ? "bg-brand-soft border-brand" : "bg-surface-2 border-line"}`}
    >
      <div className="flex items-center justify-between text-xs font-semibold text-ink border-b border-line pb-2">
        <span>
          {col === "code_review" ? "Under Review" : col === "done" ? "Completed" : t(`board.col_${col}`)}
        </span>
        <span
          className={`w-5 h-5 rounded-full border text-caption font-semibold flex items-center justify-center ${COUNT[col]}`}
          data-testid={`count-${col}`}
        >
          {tasks.length}
        </span>
      </div>
      <div className="space-y-2.5">
        {children}
        {tasks.length === 0 && <p className="text-caption text-subtle text-center py-6">{t("board.empty_col")}</p>}
      </div>
    </div>
  );
}

export default function SprintBoard({ embedded = false }: { embedded?: boolean }) {
  const { teamId } = useParams<{ teamId: string }>();
  const { t } = useLanguage();
  const { token } = useAuth();
  const [board, setBoard] = useState<Board | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ text: string; ok: boolean } | null>(null);
  const [standupOpen, setStandupOpen] = useState(false);
  const [crOpen, setCrOpen] = useState(false);
  const [form, setForm] = useState({ yesterday: "", today: "", blockers: "" });
  const [savingStandup, setSavingStandup] = useState(false);
  const [standupRows, setStandupRows] = useState<StandupRow[] | null>(null);
  const [standupLoading, setStandupLoading] = useState(false);
  const [taskForm, setTaskForm] = useState<{
    id: string | null;
    title: string;
    tag_type: string;
    story_points: number;
    assignee: string;
    priority: string;
    dueOn: string;
    canAssign: boolean;
    canEstimate: boolean;
  } | null>(null);
  const [savingTask, setSavingTask] = useState(false);
  const [delTask, setDelTask] = useState<Task | null>(null);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor),
  );

  const load = useCallback(async () => {
    try {
      setBoard(await fetchApi<Board>(`/teams/${teamId}/board`));
      setError(null);
    } catch (err: any) {
      setError(err?.detail || err?.message || "error");
    } finally {
      setLoading(false);
    }
  }, [teamId]);

  useEffect(() => {
    load();
  }, [load]);

  // Teammates' moves arrive over WebSocket; 15 s polling is the fallback
  useEffect(() => {
    const id = setInterval(load, 15000);
    let ws: WebSocket | null = null;
    if (token && !token.startsWith("mock")) {
      try {
        ws = new WebSocket(`${WS_BASE}/ws/board/${teamId}?token=${encodeURIComponent(token)}`);
        ws.onmessage = () => load();
      } catch {
        /* polling only */
      }
    }
    const ping = setInterval(() => {
      try {
        ws?.readyState === 1 && ws.send("ping");
      } catch {
        /* ignore */
      }
    }, 25000);
    return () => {
      clearInterval(id);
      clearInterval(ping);
      try {
        ws?.close();
      } catch {
        /* ignore */
      }
    };
  }, [load, teamId, token]);

  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(id);
  }, [toast]);

  const move = useCallback(
    async (taskId: string, to: ColKey, position?: number, note?: WorkNote) => {
      if (!board) return;
      const from = board.columns.find((c) => c.tasks.some((x) => x.id === taskId));
      if (!from) return;
      if (from.key === to && position === undefined) return;
      const original = from.tasks.find((x) => x.id === taskId)!;
      if (!original.allowed_columns.includes(to)) {
        setToast({ text: "This transition requires trainer approval.", ok: false });
        return;
      }
      const snapshot = board;
      // optimistic update
      const task = original;
      const next = {
        ...board,
        columns: board.columns.map((c) => {
          let tasks = c.tasks.filter((x) => x.id !== taskId);
          if (c.key === to) {
            const at = position === undefined ? tasks.length : Math.min(position, tasks.length);
            tasks = [...tasks.slice(0, at), { ...task, allowed_columns: [to] }, ...tasks.slice(at)];
          }
          return { ...c, tasks };
        }),
      };
      setBoard(next);
      try {
        await fetchApi(`/tasks/${taskId}/move`, {
          method: "PATCH",
          body: JSON.stringify({ column: to, position, ...note }),
        });
        setToast({ text: fill(t("board.moved"), { c: t(`board.col_${to}`) }), ok: true });
        load();
      } catch (err: any) {
        setBoard(snapshot);
        setToast({ text: err?.detail || t("board.move_failed"), ok: false });
      }
    },
    [board, load, t],
  );

  const onDragEnd = (e: DragEndEvent) => {
    if (!e.over || !board) return;
    const overId = String(e.over.id);
    if (overId.startsWith("col-")) {
      move(String(e.active.id), overId.slice(4) as ColKey, undefined, e.active.data.current?.note);
    }
  };

  const submitStandup = async () => {
    if (!board?.sprint || form.yesterday.trim().length < 2 || form.today.trim().length < 2) return;
    setSavingStandup(true);
    try {
      await fetchApi(`/sprints/${board.sprint.id}/standups`, { method: "POST", body: JSON.stringify(form) });
      setStandupOpen(false);
      await load();
      setToast({ text: t("board.standup_saved"), ok: true });
    } catch (err: any) {
      setToast({ text: err?.detail || t("board.error_title"), ok: false });
    } finally {
      setSavingStandup(false);
    }
  };

  const viewStandups = async () => {
    if (!board?.sprint) return;
    setStandupLoading(true);
    try {
      const response = await fetchApi<{ standups: StandupRow[] }>(`/sprints/${board.sprint.id}/standups`);
      setStandupRows(response.standups);
    } catch (err: any) {
      setToast({ text: err?.detail || "Could not load stand-ups", ok: false });
    } finally {
      setStandupLoading(false);
    }
  };

  const openNewTask = () => {
    if (!board?.can_manage || board.sprint?.status !== "active") return;
    setTaskForm({
      id: null,
      title: "",
      tag_type: "feature",
      story_points: 3,
      assignee: "",
      priority: "medium",
      dueOn: "",
      canAssign: true,
      canEstimate: true,
    });
  };
  const openEditTask = (task: Task) => {
    if (!board?.can_manage || !task.can_edit) return;
    setTaskForm({
      id: task.id,
      title: task.title,
      tag_type: task.tag_type,
      story_points: task.story_points,
      assignee: task.assignee_student_id || "",
      priority: task.priority,
      dueOn: task.due_on || "",
      canAssign: task.can_assign,
      canEstimate: task.can_estimate,
    });
  };
  const saveTask = async () => {
    if (!board?.can_manage || !taskForm || taskForm.title.trim().length < 3) return;
    setSavingTask(true);
    try {
      const body = {
        title: taskForm.title.trim(),
        tag_type: taskForm.tag_type,
        priority: taskForm.priority,
        due_on: taskForm.dueOn || null,
        ...(taskForm.canEstimate || !taskForm.id ? { story_points: taskForm.story_points } : {}),
      };
      if (taskForm.id) {
        await fetchApi(`/tasks/${taskForm.id}`, {
          method: "PATCH",
          body: JSON.stringify({
            ...body,
            ...(taskForm.canAssign
              ? taskForm.assignee
                ? { assignee_student_id: taskForm.assignee }
                : { unassign: true }
              : {}),
          }),
        });
      } else {
        await fetchApi(`/teams/${teamId}/tasks`, {
          method: "POST",
          body: JSON.stringify({ ...body, assignee_student_id: taskForm.assignee || null }),
        });
      }
      setToast({ text: taskForm.id ? t("board.task_saved") : t("board.task_added"), ok: true });
      setTaskForm(null);
      load();
    } catch (err: any) {
      setToast({ text: err?.detail || t("board.error_title"), ok: false });
    } finally {
      setSavingTask(false);
    }
  };

  const m = board?.metrics;
  const build = board?.build;

  const content = (
    <>
      <div className="space-y-4 w-full [overflow-wrap:anywhere]" data-testid="sprint-board">
        {loading && (
          <div className="space-y-5 animate-pulse" aria-busy="true" aria-label={t("board.loading")}>
            <div className="h-14 bg-white rounded-card border border-line" />
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
              {[1, 2, 3, 4].map((i) => (
                <div key={i} className="h-72 bg-white rounded-card border border-line" />
              ))}
            </div>
          </div>
        )}

        {!loading && error && (
          <div className="bg-white rounded-card border border-danger-line p-8 text-center space-y-3 max-w-md mx-auto">
            <AlertCircle className="w-8 h-8 text-danger mx-auto" />
            <h2 className="text-base font-semibold text-ink">{t("board.error_title")}</h2>
            <p className="text-xs text-muted">{error}</p>
            <button
              onClick={load}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-brand text-white text-xs font-semibold rounded-tile"
            >
              <RefreshCw className="w-3.5 h-3.5" /> {t("board.retry")}
            </button>
          </div>
        )}

        {!loading && !error && board && (
          <>
            {/* Header strip (PDF 6) */}
            <div
              className="bg-white rounded-card border border-line p-4 shadow-card flex flex-wrap items-center justify-between gap-4"
              data-testid="board-header"
            >
              <div className="flex flex-wrap items-center gap-3">
                {board.sprint?.status === "closed" && (
                  <span className="chip-green">Sprint closed · Read only</span>
                )}
                {board.sprint && (
                  <span className="chip-purple font-semibold">
                    {fill(t("board.sprint_of"), { n: board.sprint.number, t: board.sprint.total })}
                  </span>
                )}
                <span className="text-xs font-semibold text-ink">
                  {board.team.project_title} · {fill(t("board.client"), { c: board.team.client })}
                  {board.sprint?.ends_on
                    ? " / " + board.sprint.name + " / Ends " + board.sprint.ends_on
                    : board.sprint
                      ? ` · ${fill(t("board.ends_week"), { w: board.sprint.ends_week })}`
                      : ""}
                </span>
                {board.change_request && (
                  <button
                    onClick={() => setCrOpen(true)}
                    className="chip-amber font-semibold cursor-pointer hover:brightness-95"
                    data-testid="change-request"
                  >
                    <Sparkles className="w-3 h-3" />{" "}
                    {fill(t("board.change_request"), { t: board.change_request.title })}
                  </button>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {board.can_manage && (
                  <button
                    onClick={openNewTask}
                    disabled={board.sprint?.status !== "active"}
                    className="px-3.5 py-1.5 border border-brand text-brand hover:bg-brand-soft text-xs font-semibold rounded-tile flex items-center gap-1.5 disabled:opacity-50"
                    data-testid="add-task"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{t("board.add_task")}</span>
                  </button>
                )}
                {board.can_manage ? (
                  <button
                    onClick={viewStandups}
                    disabled={!board.sprint || standupLoading}
                    className="px-3.5 py-1.5 border border-brand text-brand text-xs font-semibold rounded-tile disabled:opacity-50"
                    data-testid="view-standups"
                  >
                    View stand-ups ({board.standups_today})
                  </button>
                ) : (
                  <button
                    disabled={board.sprint?.status !== "active"}
                    onClick={() => setStandupOpen(true)}
                    className="px-3.5 py-1.5 bg-brand hover:bg-brand-hover text-white text-xs font-semibold rounded-tile shadow-card flex items-center gap-1.5"
                    data-testid="standup-button"
                  >
                    {board.standup_submitted ? (
                      <CheckCircle2 className="w-3.5 h-3.5" />
                    ) : (
                      <Users className="w-3.5 h-3.5" />
                    )}
                    <span>{board.standup_submitted ? t("board.standup_done") : t("board.daily_standup")}</span>
                  </button>
                )}
              </div>
            </div>

            {/* Project details: what the team builds, its goals, repo and this sprint's goal */}
            <details
              open
              className="bg-white rounded-card border border-line shadow-card group"
              data-testid="project-details"
            >
              <summary className="px-4 py-3 cursor-pointer list-none flex items-center justify-between gap-2 text-xs font-semibold text-ink">
                <span className="flex items-center gap-2">
                  <Target className="w-4 h-4 text-brand" />
                  {t("board.project_details")}
                </span>
                <ChevronDown className="w-4 h-4 text-muted transition-transform group-open:rotate-180" />
              </summary>
              <div className="px-4 pb-4 grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                <div className="md:col-span-2 space-y-3">
                  <p className="text-ink-soft leading-relaxed" data-testid="project-description">
                    {board.team.description || t("board.no_description")}
                  </p>
                  {board.team.goals.length > 0 && (
                    <div>
                      <div className="font-semibold text-ink mb-1">{t("board.goals")}</div>
                      <ul className="list-disc pl-5 space-y-0.5 text-ink-soft" data-testid="project-goals">
                        {board.team.goals.map((g) => (
                          <li key={g}>{g}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
                <dl className="space-y-2">
                  {board.sprint?.goal && (
                    <div>
                      <dt className="text-muted">{fill(t("board.sprint_goal"), { n: board.sprint.number })}</dt>
                      <dd className="text-ink font-medium">{board.sprint.goal}</dd>
                    </div>
                  )}
                  <div>
                    <dt className="text-muted">{t("board.team_members")}</dt>
                    <dd className="flex flex-wrap gap-1 mt-0.5">
                      {board.member_list.map((mm) => (
                        <span
                          key={mm.student_id}
                          className={mm.role === "lead" ? "chip-blue" : "chip-green"}
                          title={mm.role === "lead" ? t("board.lead") : undefined}
                        >
                          {mm.name}
                          {mm.role === "lead" ? ` · ${t("board.lead")}` : ""}
                        </span>
                      ))}
                    </dd>
                  </div>
                  {board.team.repo && (
                    <div>
                      <dt className="text-muted">{t("board.repo")}</dt>
                      <dd>
                        <a
                          href={`https://github.com/${board.team.repo}`}
                          target="_blank"
                          rel="noreferrer"
                          className="text-brand hover:underline inline-flex items-center gap-1 font-mono"
                        >
                          {board.team.repo}
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      </dd>
                    </div>
                  )}
                </dl>
              </div>
            </details>

            {/* Columns */}
            <DndContext sensors={sensors} collisionDetection={closestCorners} onDragEnd={onDragEnd}>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                {board.columns.map((c) => (
                  <Column key={c.key} col={c.key} tasks={c.tasks} t={t}>
                    {c.tasks.map((task) => (
                      <Card
                        requiresEvidence={board.team.requires_evidence}
                        key={task.id}
                        task={task}
                        col={c.key}
                        canManage={board.can_manage}
                        viewerId={board.viewer_student_id}
                        onMove={(id, to, note) => move(id, to, undefined, note)}
                        onEdit={openEditTask}
                        onDelete={setDelTask}
                        t={t}
                      />
                    ))}
                  </Column>
                ))}
              </div>
            </DndContext>

            {/* Metrics strip */}
            {m && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-5" data-testid="board-metrics">
                <div className="bg-white p-4 rounded-card border border-line shadow-card space-y-2">
                  <div className="flex items-center justify-between text-xs font-semibold">
                    <span className="text-ink">{t("board.sprint_progress")}</span>
                    <span className="text-teal font-semibold text-sm">{m.progress_pct}%</span>
                  </div>
                  <div
                    className="w-full bg-line-soft rounded-full h-2 overflow-hidden"
                    role="progressbar"
                    aria-valuenow={m.progress_pct}
                    aria-valuemin={0}
                    aria-valuemax={100}
                  >
                    <div
                      className="bg-teal h-full rounded-full transition-all"
                      style={{ width: `${m.progress_pct}%` }}
                    />
                  </div>
                  <div className="text-caption text-muted">
                    {fill(t("board.tasks_done"), { a: m.tasks_done, b: m.tasks_total })}
                  </div>
                </div>
                <div className="bg-white p-4 rounded-card border border-line shadow-card space-y-1.5">
                  <div className="text-xs font-semibold text-ink">{t("board.story_points")}</div>
                  <div className="text-xl font-semibold text-ink">
                    {m.points_done} / {m.points_total}
                  </div>
                  {m.velocity_last !== null && (
                    <div className="text-caption text-muted">
                      {fill(t("board.velocity_last"), { v: m.velocity_last })}
                    </div>
                  )}
                </div>
                <div
                  className="bg-white p-4 rounded-card border border-line shadow-card space-y-1.5"
                  data-testid="build-status"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-ink">{t("board.build_status")}</span>
                    {build && (
                      <span
                        className={`${build.status === "passing" ? "chip-green" : build.status === "failing" ? "chip-red" : "chip-amber"} font-semibold`}
                      >
                        {build.status === "passing" ? (
                          <CheckCircle2 className="w-3 h-3" />
                        ) : (
                          <XCircle className="w-3 h-3" />
                        )}{" "}
                        {t(`board.${build.status}`)}
                      </span>
                    )}
                  </div>
                  {build ? (
                    <>
                      {build.environment && build.finished_ago && (
                        <div className="text-xs font-semibold text-ink">
                          {fill(t("board.deployed"), { e: build.environment, t: build.finished_ago })}
                        </div>
                      )}
                      {build.url ? (
                        <a
                          href={build.url}
                          target="_blank"
                          rel="noreferrer"
                          className="text-caption text-brand hover:underline inline-flex items-center gap-1"
                        >
                          {fill(t("board.run"), { n: build.run_number, w: build.workflow })}{" "}
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      ) : (
                        <div className="text-caption text-muted">
                          {fill(t("board.run"), { n: build.run_number, w: build.workflow })}
                        </div>
                      )}
                    </>
                  ) : (
                    <div className="text-caption text-muted">{t("board.no_build")}</div>
                  )}
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {standupRows !== null && (
        <div
          className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50"
          role="dialog"
          aria-modal="true"
          aria-label="Team stand-ups"
        >
          <div className="bg-white rounded-card max-w-xl w-full max-h-[80dvh] overflow-y-auto p-5 space-y-3 shadow-pop border border-line">
            <div className="flex justify-between items-center">
              <h2 className="text-heading font-semibold">Team stand-ups</h2>
              <button onClick={() => setStandupRows(null)} aria-label="Close">
                <X className="w-4 h-4" />
              </button>
            </div>
            {standupRows.length === 0 && <p className="text-body text-muted">No stand-ups submitted yet.</p>}
            {standupRows.map((row) => (
              <article key={row.id} className="border border-line rounded-tile p-3 space-y-1 text-body">
                <p className="font-semibold">
                  {row.name} · {row.date}
                </p>
                <p>Completed: {row.yesterday}</p>
                <p>Today: {row.today}</p>
                {row.blockers && <p className="text-danger">Blockers: {row.blockers}</p>}
              </article>
            ))}
          </div>
        </div>
      )}
      {standupOpen && board && !board.can_manage && (
        <div
          className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50"
          role="dialog"
          aria-modal="true"
          aria-label={t("board.daily_standup")}
          data-testid="standup-dialog"
        >
          <div className="bg-white rounded-card max-w-md w-full p-6 space-y-4 shadow-pop border border-line">
            <h3 className="text-base font-semibold text-ink">
              {fill(t("board.standup_title"), { t: board.team.name })}
            </h3>
            {(["yesterday", "today", "blockers"] as const).map((k) => (
              <label key={k} className="block text-xs font-semibold text-ink">
                {t(`board.${k}`)}
                <input
                  value={form[k]}
                  onChange={(e) => setForm({ ...form, [k]: e.target.value })}
                  className="mt-1 w-full px-3 py-2 border border-line rounded-tile bg-surface-2 font-normal focus:outline-none focus:border-brand"
                  data-testid={`standup-${k}`}
                />
              </label>
            ))}
            <div className="flex gap-2 pt-1">
              <button
                onClick={() => setStandupOpen(false)}
                className="flex-1 py-2 bg-line-soft text-ink font-semibold text-xs rounded-card"
              >
                {t("board.cancel")}
              </button>
              <button
                onClick={submitStandup}
                disabled={savingStandup || form.yesterday.trim().length < 2 || form.today.trim().length < 2}
                className="flex-1 py-2 bg-brand text-white font-semibold text-xs rounded-card disabled:opacity-50"
                data-testid="standup-submit"
              >
                {t("board.share")}
              </button>
            </div>
          </div>
        </div>
      )}

      {crOpen && board?.change_request && (
        <div
          className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50"
          role="dialog"
          aria-modal="true"
          aria-label={fill(t("board.cr_title"), { c: board.change_request.code })}
          data-testid="cr-dialog"
        >
          <div className="bg-white rounded-card max-w-md w-full p-6 space-y-3 shadow-pop border border-line">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-ink">
                {fill(t("board.cr_title"), { c: board.change_request.code })}
              </h3>
              <button
                onClick={() => setCrOpen(false)}
                className="p-1.5 rounded-tile hover:bg-line-soft"
                aria-label={t("board.close")}
              >
                <X className="w-4 h-4 text-muted" />
              </button>
            </div>
            <div className="text-sm font-semibold text-ink">{board.change_request.title}</div>
            {board.change_request.description && (
              <p className="text-xs text-ink-soft leading-relaxed">{board.change_request.description}</p>
            )}
            <div className="text-caption text-muted">{fill(t("board.client"), { c: board.team.client })}</div>
          </div>
        </div>
      )}

      {taskForm && board?.can_manage && (
        <div
          className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50"
          role="dialog"
          aria-modal="true"
          aria-labelledby="task-dialog-title"
          data-testid="task-dialog"
        >
          <div className="bg-white rounded-card max-w-md w-full p-6 space-y-3 shadow-pop border border-line">
            <h3 id="task-dialog-title" className="text-base font-semibold text-ink">
              {taskForm.id ? t("board.edit_task") : t("board.add_task")}
            </h3>
            <label className="block text-xs font-semibold text-ink">
              {t("board.task_title")}
              <input
                value={taskForm.title}
                onChange={(e) => setTaskForm({ ...taskForm, title: e.target.value })}
                autoFocus
                maxLength={255}
                data-testid="task-title"
                className="mt-1 w-full px-3 py-2 border border-line rounded-tile bg-surface-2 font-normal focus:outline-none focus:border-brand"
              />
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="block text-xs font-semibold text-ink">
                {t("board.task_tag")}
                <select
                  value={taskForm.tag_type}
                  onChange={(e) => setTaskForm({ ...taskForm, tag_type: e.target.value })}
                  data-testid="task-tag"
                  className="mt-1 w-full px-2 py-2 border border-line rounded-tile bg-surface-2 font-normal"
                >
                  {["feature", "frontend", "backend", "ai", "qa", "devops"].map((k) => (
                    <option key={k} value={k}>
                      {t(`board.tag_${k}`)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-xs font-semibold text-ink">
                {t("board.story_points")}
                <select
                  disabled={!taskForm.canEstimate}
                  value={taskForm.story_points}
                  onChange={(e) => setTaskForm({ ...taskForm, story_points: Number(e.target.value) })}
                  data-testid="task-points"
                  className="mt-1 w-full px-2 py-2 border border-line rounded-tile bg-surface-2 font-normal"
                >
                  {[1, 2, 3, 5, 8, 13].map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <label className="block text-xs font-semibold text-ink">
              {t("board.assignee")}
              <select
                disabled={!taskForm.canAssign}
                value={taskForm.assignee}
                onChange={(e) => setTaskForm({ ...taskForm, assignee: e.target.value })}
                data-testid="task-assignee"
                className="mt-1 w-full px-2 py-2 border border-line rounded-tile bg-surface-2 font-normal"
              >
                <option value="">{t("board.unassigned")}</option>
                {board.member_list.map((mm) => (
                  <option key={mm.student_id} value={mm.student_id}>
                    {mm.name}
                    {mm.student_id === board.viewer_student_id ? " (You)" : ""}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-xs font-semibold text-ink">
              Priority
              <select
                className="w-full border border-line p-2 rounded-tile"
                value={taskForm.priority}
                onChange={(e) => setTaskForm({ ...taskForm, priority: e.target.value })}
              >
                {["low", "medium", "high", "urgent"].map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
            </label>
            <label className="block text-xs font-semibold text-ink">
              Due date
              <input
                type="date"
                value={taskForm.dueOn}
                onChange={(e) => setTaskForm({ ...taskForm, dueOn: e.target.value })}
                className="mt-1 w-full rounded-tile border border-line bg-surface-2 px-2 py-2 font-normal"
              />
            </label>
            <div className="flex gap-2 pt-1">
              <button
                onClick={() => setTaskForm(null)}
                className="flex-1 py-2 bg-line-soft text-ink font-semibold text-xs rounded-card"
              >
                {t("board.cancel")}
              </button>
              <button
                onClick={saveTask}
                disabled={savingTask || taskForm.title.trim().length < 3}
                className="flex-1 py-2 bg-brand text-white font-semibold text-xs rounded-card disabled:opacity-50"
                data-testid="task-save"
              >
                {t("board.save_task")}
              </button>
            </div>
          </div>
        </div>
      )}

      {delTask && board?.can_manage && (
        <ConfirmDelete
          itemName={delTask.title}
          onConfirm={async () => {
            await fetchApi(`/tasks/${delTask.id}`, { method: "DELETE" });
            setToast({ text: t("board.task_deleted"), ok: true });
            await load();
          }}
          onClose={() => setDelTask(null)}
        />
      )}

      {toast && (
        <div
          role="status"
          className={`fixed bottom-6 right-6 z-50 text-white text-xs font-semibold px-4 py-3 rounded-card shadow-pop flex items-center gap-2 max-w-sm ${toast.ok ? "bg-ink" : "bg-danger"}`}
          data-testid="toast"
        >
          {toast.ok ? (
            <CheckCircle2 className="w-4 h-4 text-teal flex-shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 flex-shrink-0" />
          )}{" "}
          {toast.text}
        </div>
      )}
    </>
  );
  if (embedded) return content;
  return (
    <AppShell
      pageTitle={board ? fill(t("board.title"), { t: board.team.name }) : t("board.loading")}
      pageActions={
        board?.viewer_student_id && (
          <Link
            className="text-label font-semibold text-brand"
            href={`/student/portfolio?team=${encodeURIComponent(board.team.id)}`}
          >
            Portfolio evidence
          </Link>
        )
      }
    >
      {content}
    </AppShell>
  );
}
