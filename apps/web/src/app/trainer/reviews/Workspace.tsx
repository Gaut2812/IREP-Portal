"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CircleCheck,
  Clock3,
  FileDiff,
  GitBranch,
  GitPullRequest,
  History,
  ListChecks,
  MessageSquare,
  RotateCcw,
  Save,
} from "lucide-react";
import { fetchApi } from "@/lib/api";
import {
  Badge,
  base,
  CheckStatus,
  criteria,
  events,
  errorText,
  field,
  origins,
  panel,
  primary,
  secondary,
  tabStyle,
  time,
  workspace,
  type Detail,
  type Feedback,
  type HistoryEntry,
} from "./model";
import Diff from "./Diff";
import SubmitCode from "@/components/SubmitCode";

const sections = [
  ["files", "Files Changed", FileDiff],
  ["checks", "Automated Checks", ListChecks],
  ["feedback", "Feedback", MessageSquare],
  ["history", "Review History", History],
] as const;
type Section = (typeof sections)[number][0];
type Action = "comment" | "approve" | "request_changes";
const empty: Feedback = { review_feedback: "", suggestions: "", score_percent: null, ratings: {} };

export default function ReviewWorkspace({ student = false }: { student?: boolean }) {
  const { prId } = useParams<{ prId: string }>();
  const query = useSearchParams().toString();
  const path = (student ? "/student/reviews" : base) + "/" + prId;
  const [data, setData] = useState<Detail>();
  const [section, setSection] = useState<Section>(student ? "feedback" : "files");
  const [version, setVersion] = useState<number>();
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [form, setForm] = useState<Feedback>(empty);
  const [action, setAction] = useState<Action>("comment");
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const refresh = useCallback(() => setReload((v) => v + 1), []);
  useEffect(() => {
    let live = true;
    fetchApi<Detail>(path + (version ? "?revision=" + version : ""))
      .then((d) => {
        if (!live) return;
        setData(d);
        setError("");
      })
      .catch((e) => {
        if (live) {
          setError(errorText(e));
          setData(undefined);
        }
      });
    return () => {
      live = false;
    };
  }, [path, version, reload]);
  const current = data?.pr;
  const identity = current && current.id + "-" + current.revision;
  useEffect(() => {
    if (identity) setForm(data?.draft || empty);
    // Refreshes after a line comment must preserve unsaved general feedback.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [identity]);

  const editable = !student && current?.status === "pending" && current.revision === data?.revision;
  async function submit(draft: boolean) {
    if (!editable || busy || !data) return;
    setError("");
    setMessage("");
    if (!draft && !form.review_feedback.trim()) return setError("Enter feedback before recording a decision.");
    setBusy(true);
    try {
      const result = await fetchApi<{ message: string }>(path + (draft ? "/draft" : "/action"), {
        method: draft ? "PUT" : "POST",
        body: JSON.stringify({ ...form, revision: data.revision, ...(draft ? {} : { action }) }),
      });
      setMessage(draft ? "Private draft saved." : result.message);
      if (!draft) {
        setForm(empty);
        setSection("history");
      }
      refresh();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  function decide(type: Action) {
    setAction(type);
    setSection("feedback");
    setMessage("");
    setError("");
  }
  const back = student
    ? data?.task?.team_id
      ? "/student/projects/" + data.task.team_id + "/board"
      : "/student/projects/board"
    : base + (query ? "?" + query : "");
  return (
    <div className={workspace}>
      <Link href={back} className="inline-flex gap-2 items-center font-semibold text-brand">
        <ArrowLeft size={16} />
        {student ? "Back to Sprint Board" : "Back to Reviews"}
      </Link>
      {error && (
        <p role="alert" className="text-danger">
          {error}{" "}
          <button className={secondary} onClick={refresh}>
            Reload
          </button>
        </p>
      )}
      {message && (
        <p className="font-semibold text-[var(--tr-text)]" role="status">
          {message}
        </p>
      )}
      {!data && !error && <p role="status">Loading review…</p>}
      {data && current && current.id === prId && (
        <>
          <header className={panel + " p-4 sm:p-5 space-y-3"}>
            <div className="flex flex-wrap gap-3 items-center">
              <div className="flex-1 min-w-[55%]">
                <div className="flex flex-wrap items-center gap-2 mb-1 text-xs text-ink-soft">
                  <GitPullRequest size={16} className="text-brand" />
                  <strong>{current.pr_number}</strong> · {origins[current.origin]} <Badge state={current.status} />
                </div>
                <h2 className="text-xl font-semibold tracking-tight">{current.title}</h2>
              </div>
              {editable && (
                <div className="flex gap-2 flex-wrap">
                  <button className={secondary} onClick={() => decide("request_changes")}>
                    <RotateCcw size={15} />
                    Request Changes
                  </button>
                  <button className={primary} onClick={() => decide("approve")}>
                    <Check size={16} />
                    Approve
                  </button>
                </div>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-ink-soft">
              <strong className="text-ink">{current.author_name}</strong>
              <span>{current.group}</span>
              <span>
                {current.project_name} · {current.team_name}
              </span>
              {current.story_points != null && <span>{current.story_points} pts</span>}
              <span className="inline-flex gap-1 items-center">
                <Clock3 size={14} />
                {time(current.submitted_at)}
              </span>
            </div>
            <div className="flex flex-wrap gap-2 items-center text-xs">
              {current.source_branch ? (
                <>
                  <GitBranch size={15} />
                  <code className="bg-[var(--tr-soft)] rounded px-2 py-1 text-brand">{current.source_branch}</code>
                  <ArrowRight size={14} />
                  <code className="rounded px-2 py-1 bg-surface-2">{current.target_branch}</code>
                </>
              ) : (
                <span>Direct code submission</span>
              )}
              {current.head_sha && <code title={current.head_sha}>{current.head_sha.slice(0, 10)}</code>}
              <label className="ml-auto font-semibold">
                Revision{" "}
                <select
                  className="p-1.5 border rounded-tile border-line"
                  value={data.revision}
                  onChange={(e) => {
                    setVersion(Number(e.target.value));
                    setSection("files");
                  }}
                >
                  {Array.from({ length: current.revision }, (_, i) => current.revision - i).map((r) => (
                    <option key={r} value={r}>
                      {r}
                      {r === current.revision ? " · Latest" : ""}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {data.revision !== current.revision && (
              <p className="text-warning">
                Viewing revision {data.revision}. Status and checks apply to the latest revision.
              </p>
            )}
            <div className="flex flex-wrap items-center gap-3 pt-3 border-t border-line">
              <button
                onClick={() => setSection("checks")}
                className="inline-flex items-center gap-2 font-semibold"
              >
                <ListChecks size={16} className="text-brand" />
                Automated checks <CheckStatus pr={current} />
              </button>
              <span className="text-xs text-ink-soft">{current.automated_checks_summary}</span>
              {data.task && !student && (
                <Link
                  className="ml-auto text-brand font-semibold"
                  href={"/trainer/projects/" + data.task.team_id + "?tab=board"}
                >
                  Open Sprint Board
                </Link>
              )}
            </div>
            {student &&
              current.status === "changes_requested" &&
              data.task &&
              data.revision === current.revision &&
              ((current.origin === "irep" || current.origin === "demo") && !current.head_sha ? (
                <SubmitCode
                  taskId={data.task.id}
                  review={data}
                  done={() => {
                    setVersion(undefined);
                    setSection("files");
                    refresh();
                  }}
                />
              ) : (
                <p>Push the requested changes to the linked repository.</p>
              ))}
          </header>
          <section className={panel + " overflow-clip"}>
            <nav
              aria-label="Review sections"
              className="grid grid-cols-2 md:flex flex-wrap gap-x-5 px-4 border-b border-line"
            >
              {sections.map(([key, name, Icon]) => (
                <button
                  key={key}
                  aria-pressed={section === key}
                  className={tabStyle(section === key)}
                  onClick={() => setSection(key)}
                >
                  <Icon size={16} />
                  {name}
                  {key === "files" && (
                    <span className="text-xs px-1.5 rounded-tile bg-surface-2">{data.files.length}</span>
                  )}
                </button>
              ))}
            </nav>
            {section === "files" && (
              <Diff key={data.revision} data={data} refresh={student ? undefined : refresh} />
            )}
            {section === "checks" && <Checks data={data} />}
            {section === "history" && (
              <Timeline
                data={data}
                view={(v) => {
                  setVersion(v);
                  setSection("files");
                }}
              />
            )}
            {section === "feedback" && (
              <>
                {editable && (
                  <div className="p-4 sm:p-5 space-y-4">
                    <div className="flex flex-wrap gap-2">
                      {(
                        [
                          ["comment", "Comment Only"],
                          ["request_changes", "Request Changes"],
                          ["approve", "Approve"],
                        ] as const
                      ).map(([key, name]) => (
                        <button
                          key={key}
                          aria-pressed={action === key}
                          className={action === key ? primary : secondary}
                          onClick={() => decide(key)}
                        >
                          {name}
                        </button>
                      ))}
                    </div>
                    <div className="grid md:grid-cols-2 gap-4">
                      <label className="font-semibold">
                        General feedback
                        <textarea
                          className={field + " mt-1.5"}
                          maxLength={8000}
                          rows={4}
                          value={form.review_feedback}
                          onChange={(e) => setForm({ ...form, review_feedback: e.target.value })}
                        />
                      </label>
                      <label className="font-semibold">
                        Suggested improvements
                        <textarea
                          className={field + " mt-1.5"}
                          maxLength={4000}
                          rows={4}
                          value={form.suggestions}
                          onChange={(e) => setForm({ ...form, suggestions: e.target.value })}
                        />
                      </label>
                    </div>
                    <h3 className="font-semibold">Individual evaluation · {current.author_name}</h3>
                    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                      {(Object.keys(criteria) as (keyof typeof criteria)[]).map((key) => (
                        <label className="text-xs font-semibold flex flex-col justify-between gap-1" key={key}>
                          {criteria[key]}
                          <select
                            className={field}
                            value={form.ratings[key] || ""}
                            onChange={(e) =>
                              setForm({
                                ...form,
                                ratings: { ...form.ratings, [key]: Number(e.target.value) || undefined },
                              })
                            }
                          >
                            <option value="">Not rated</option>
                            {[1, 2, 3, 4, 5].map((n) => (
                              <option key={n} value={n}>
                                {n} / 5
                              </option>
                            ))}
                          </select>
                        </label>
                      ))}
                      <label className="text-xs font-semibold flex flex-col justify-between gap-1">
                        Review score (%) · optional
                        <input
                          type="number"
                          min={0}
                          max={100}
                          className={field}
                          value={form.score_percent ?? ""}
                          onChange={(e) =>
                            setForm({
                              ...form,
                              score_percent: e.target.value === "" ? null : Number(e.target.value),
                            })
                          }
                        />
                      </label>
                    </div>
                    {action === "comment" && (
                      <p className="text-muted text-xs">
                        Comment Only leaves the review pending. Select a decision to record ratings.
                      </p>
                    )}
                    <div className="flex flex-wrap gap-2 justify-end">
                      <button className={secondary} disabled={busy} onClick={() => submit(true)}>
                        <Save size={15} />
                        Save draft
                      </button>
                      <button className={primary} disabled={busy} onClick={() => submit(false)}>
                        <CircleCheck size={16} />
                        {action === "approve"
                          ? "Approve review"
                          : action === "request_changes"
                            ? "Send revision request"
                            : "Send comment"}
                      </button>
                    </div>
                  </div>
                )}
                <Timeline
                  data={data}
                  feedback
                  view={(v) => {
                    setVersion(v);
                    setSection("files");
                  }}
                />
              </>
            )}
          </section>
        </>
      )}
    </div>
  );
}

function Checks({ data }: { data: Detail }) {
  const c = data.automated_checks;
  const results = [
    [
      "Automated unit tests",
      c.tests_run != null
        ? `${c.tests_passed}/${c.tests_run} passed`
        : c.tests_failed != null
          ? c.tests_failed + " failed"
          : null,
    ],
    ["Code complexity", c.cyclomatic_complexity],
    ["Lint violations", c.lint_errors],
    ["Security alerts", c.security_alerts],
    ["Maintainability score", c.maintainability_rating],
    ...Object.entries(c.runs || {}),
  ];
  return (
    <div className="p-5 space-y-2">
      {results.map(([name, value], i) => (
        <details key={i} className="border border-line rounded-tile p-3">
          <summary className="cursor-pointer font-semibold">
            {name}
            <span className="float-right text-ink-soft font-medium">{value ?? "Not Run"}</span>
          </summary>
          <p className="pt-2 text-ink-soft">
            {value == null
              ? "No result recorded for this revision."
              : origins[data.pr.origin] +
                " · Revision " +
                data.pr.revision +
                " · " +
                (i === 0 && c.tests_run != null
                  ? c.tests_run + " run, " + c.tests_failed + " failed"
                  : name + " · " + value)}
          </p>
        </details>
      ))}
    </div>
  );
}

function Timeline({ data, feedback, view }: { data: Detail; feedback?: boolean; view: (v: number) => void }) {
  const rows = data.history.filter((h) => !feedback || h.feedback).reverse();
  const existing = data.comments.filter(
    (c) =>
      !data.history.some(
        (h) => h.action === "inline" && h.feedback === c.comment_text && c.revision === h.revision,
      ),
  );
  return (
    <div className="px-5 py-3">
      {!rows.length && !existing.length && <p className="py-4 text-muted">No feedback yet.</p>}
      {rows.map((h: HistoryEntry, i) => (
        <article className="space-y-2 py-3 border-b border-line last:border-0" key={i}>
          <div className="flex gap-2 flex-wrap items-center">
            <strong>{events[h.action]}</strong>
            <span>{h.actor}</span>
            <time className="text-xs text-muted">{time(h.at)}</time>
            <button className="text-brand font-semibold ml-auto" onClick={() => view(h.revision)}>
              Revision {h.revision}
            </button>
          </div>
          {h.filename && (
            <code>
              {h.filename} · {h.side} line {h.line}
            </code>
          )}
          {h.head_sha && <code>{h.head_sha}</code>}
          {h.feedback && <p className="whitespace-pre-wrap">{h.feedback}</p>}
          {h.suggestions && (
            <p className="whitespace-pre-wrap">
              <strong>Suggested improvements</strong> · {h.suggestions}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {h.score != null && <strong>Review score {h.score}%</strong>}
            {Object.entries(h.ratings || {}).map(
              ([k, v]) =>
                v != null && (
                  <span key={k} className="bg-surface-2 rounded-tile px-2 py-1 text-xs">
                    {criteria[k as keyof typeof criteria]} · {v}/5
                  </span>
                ),
            )}
          </div>
        </article>
      ))}
      {existing.map((c) => (
        <article key={c.id} className="py-3 border-t border-line">
          <strong>{c.author_name}</strong> · {data.files.find((f) => f.id === c.file_id)?.filename} · Line{" "}
          {c.line_number} · Revision {c.revision}
          <p>{c.comment_text}</p>
        </article>
      ))}
    </div>
  );
}
