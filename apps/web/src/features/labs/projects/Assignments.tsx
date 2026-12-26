"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Badge, Button, Field, Input, Select } from "@/components/ui";
import { fetchApi } from "@/lib/api";
import { date, ext, message, type Assignment, type Config, type Snapshot } from "./model";
import { limitText } from "./Assigned";
import AssignmentForm from "./AssignmentForm";
import Environments from "./Environments";
import { assignments, configuration, exchangeEnabled, type Batch, type Board, type Revision } from "./services";
import { checkBook, download } from "./storage";
import { DataView } from "./DataView";

const box = "p-5 space-y-4 bg-white rounded-card border border-line";
export default function Assignments() {
  const [config, setConfig] = useState<Config>();
  const [batches, setBatches] = useState<Batch[]>([]);
  const [board, setBoard] = useState<Board>();
  const [editing, setEditing] = useState<Assignment>();
  const [archived, setArchived] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [create, setCreate] = useState(false);
  const [review, setReview] = useState<{ key: string; s: Snapshot; latest: boolean }>();
  const [selected, setSelected] = useState(0);
  const [notice, setNotice] = useState("");
  const [filter, setFilter] = useState("");
  const [rules, setRules] = useState(false);
  const refresh = useCallback(async () => {
    const [c, r, b] = await Promise.all([
      configuration.get(),
      fetchApi<{ batches: Batch[] }>("/trainer/batches"),
      assignments.board(),
    ]);
    setConfig(c);
    setBatches(r.batches);
    setBoard(b);
  }, []);
  useEffect(() => {
    Promise.resolve()
      .then(refresh)
      .catch((e) => setError(message(e)));
  }, [refresh]);
  async function mutate(fn: () => Promise<void>) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await fn();
      await refresh();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  const group = batches[0];
  const tasks = board?.assignments ?? [];
  const rows = board?.progress ?? [];
  const latest = rows.flatMap((p) => p.versions.slice(-1));
  const scored = latest.filter((v) => v.marks != null);
  const completed = latest.filter((v) => ["Approved", "Completed"].includes(v.status)).length;
  const total = tasks.reduce((v, a) => v + (a.students?.length ?? batches.find((b) => b.id === a.batch)?.students ?? 0), 0);
  const stats = {
    "Assigned labs": tasks.length,
    Active: tasks.filter((t) => t.status !== "closed" && t.status !== "archived" && new Date(t.due + "T23:59:59") >= new Date()).length,
    "Students started": new Set(rows.map((r) => r.student)).size,
    Completed: completed,
    "Pending submissions": Math.max(0, total - latest.length),
    "Pending reviews": latest.filter((v) => ["Submitted", "Resubmitted", "Under review"].includes(v.status))
      .length,
    "Average score": scored.length
      ? Math.round(scored.reduce((n, v) => n + v.marks!, 0) / scored.length) + "%"
      : "—",
  };
  const entry = review?.s.files[selected];
  return (
    <section className="space-y-5 text-body text-ink max-w-7xl mx-auto">
      <div className="flex flex-wrap items-center gap-3">
        <Link className="text-brand" href="/trainer/labs">
          ← Lab board
        </Link>
        <Link className="text-brand" href="/trainer/labs/problems">Coding problems</Link>
        <Button className="ml-auto" variant="secondary" onClick={() => void mutate(async () => {})}>
          Refresh
        </Button>
        <Button variant="secondary" disabled={!exchangeEnabled} onClick={() => setRules(!rules)}>
          {rules ? "Hide environments" : "Batch environments"}
        </Button>
        <Button
          disabled={!group || !exchangeEnabled}
          onClick={() => {
            setCreate(!create);
            setEditing(undefined);
            setReview(undefined);
          }}
        >
          {create ? "Cancel" : "Create assignment"}
        </Button>
      </div>
      {error && (
        <p role="alert" className="p-3 rounded-card bg-danger-soft text-danger">
          {error}
        </p>
      )}
      {rules && <Environments scope="batches" />}
      {!exchangeEnabled && <p>Assignment sharing is available on the local demo server.</p>}
      {notice && (
        <p role="status" className="p-3 rounded-card bg-success-soft text-success">
          {notice}
        </p>
      )}
      {!board && !error && <div aria-busy className="h-36 animate-pulse rounded-card bg-white" />}
      <div className="grid grid-cols-2 lg:grid-cols-4 xl:grid-cols-7 bg-white rounded-card border border-line">
        {Object.entries(stats).map(([label, value]) => (
          <div key={label} className="p-4">
            <p className="text-label text-muted">{label}</p>
            <strong className="text-title">{value}</strong>
          </div>
        ))}
      </div>
      {(create || editing) && group && config && (
        <AssignmentForm
          key={editing?.id ?? "new"}
          task={editing}
          batches={batches}
          config={config}
          busy={busy}
          cancel={() => { setCreate(false); setEditing(undefined); }}
          save={(work, text) => mutate(async () => {
            await work();
            setCreate(false);
            setEditing(undefined);
            setNotice(text);
          })}
        />
      )}
      {review && (
        <article className={box}>
          <div className="flex justify-between">
            <h2 className="font-semibold">
              {review.s.name} · {review.s.status}
            </h2>
            <Button variant="secondary" onClick={() => setReview(undefined)}>
              Close review
            </Button>
          </div>
          <p>{review.s.description}</p>
          <p>Outcomes · {review.s.outcomes}</p>
          {review.s.results === null && !!tasks.find((t) => t.id === review.s.assignment)?.checks?.length && (
            <p className="text-muted">Checks were not run, because the workspace was closed at submission.</p>
          )}
          {review.s.results?.map((c) => (
            <details key={c.name}>
              <summary>
                <Badge tone={c.ok ? "success" : "danger"}>{c.ok ? "Passed" : "Failed"}</Badge> {c.name} · exit code {c.code}
              </summary>
              <pre className="p-3 bg-surface-2 rounded-tile whitespace-pre-wrap break-all">{c.output || "(no output)"}</pre>
            </details>
          ))}
          <Select value={selected} aria-label="Review file" onChange={(e) => setSelected(+e.target.value)}>
            {review.s.files.map((f, i) => (
              <option key={f.path} value={i}>
                {f.path}
              </option>
            ))}
          </Select>
          {entry && (
            <div className="bg-surface-2 rounded-tile max-h-80 overflow-auto">
              {ext(entry.path) === "ipynb" ? (
                checkBook(entry.text).cells.map((c) => (
                  <pre className="p-3 border-b border-line whitespace-pre-wrap break-all" key={c.id}>
                    {c.source}
                  </pre>
                ))
              ) : (
                <DataView entry={entry} />
              )}
              <Button variant="secondary" onClick={() => download(entry.path, entry.data ?? entry.text)}>
                Download file
              </Button>
            </div>
          )}
          {review.latest && !["Completed", "Changes requested"].includes(review.s.status) ? (
            <form
              className="space-y-2"
              key={review.key}
              onSubmit={(e) => {
                e.preventDefault();
                const data = new FormData(e.currentTarget);
                void mutate(async () => {
                  await assignments.review(
                    review.key,
                    String(data.get("status")),
                    String(data.get("feedback")),
                    Number(data.get("marks")),
                  );
                  setNotice("Review saved. Feedback is available in the student’s submission history.");
                  setReview(undefined);
                });
              }}
            >
              <Field label="Decision">
                <Select aria-label="Decision" name="status">
                  {review.s.status !== "Approved" && (
                    <>
                      <option>Under review</option>
                      <option>Changes requested</option>
                      <option>Approved</option>
                    </>
                  )}
                  <option>Completed</option>
                </Select>
              </Field>
              <Field label="Marks out of 100">
                <Input required name="marks" type="number" min="0" max="100" defaultValue={review.s.marks ?? ""} />
              </Field>
              <Field label="Feedback">
                <textarea name="feedback" className="p-2 rounded-tile border border-line w-full text-body" required defaultValue={review.s.feedback ?? ""} />
              </Field>
              <Button disabled={busy} type="submit">
                Save review
              </Button>
            </form>
          ) : (
            <p>
              {review.s.marks}/100 · {review.s.feedback}
            </p>
          )}
        </article>
      )}
      <Select value={filter} aria-label="Filter batch" onChange={(e) => setFilter(e.target.value)}>
        <option value="">All assigned batches</option>
        {batches.map((b) => (
          <option key={b.id} value={b.id}>
            {b.name}
          </option>
        ))}
      </Select>
      <label className="ml-3 inline-flex items-center gap-2"><input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} /> Show archived</label>
      {!tasks.length && (
        <p className={box}>No practical labs published yet. Create an assignment to start tracking submissions.</p>
      )}
      {tasks
        .filter((t) => (!filter || filter === t.batch) && (archived || t.status !== "archived"))
        .map((a) => (
          <article key={a.id} className={box}>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-semibold text-heading mr-auto">
                {a.title} · {batches.find((b) => b.id === a.batch)?.name}
              </h2>
              <Badge tone={a.status === "open" ? "success" : "neutral"}>{{ open: "Open", closed: "Closed", archived: "Archived" }[a.status ?? "open"]}</Badge>
              {(a.revision ?? 1) > 1 && <Badge>Revision {a.revision}</Badge>}
            </div>
            <p>
              {a.program} · {a.tech} · Due {date(a.due)} · {a.criteria}
            </p>
            <p className="text-muted">
              {a.students ? a.students.length + " selected students" : "Whole batch"}
              {limitText(a.limits) && " · " + limitText(a.limits)}
              {!!a.checks?.length && " · " + a.checks.length + " automatic checks"}
            </p>
            <Actions
              task={a}
              submitted={rows.some((r) => r.assignment === a.id && r.versions.length)}
              busy={busy}
              edit={() => { setEditing(a); setCreate(false); setReview(undefined); scrollTo({ top: 0, behavior: "smooth" }); }}
              act={(work, text) => void mutate(async () => { await work(); setNotice(text); })}
            />
            {rows
              .filter((r) => r.assignment === a.id)
              .map((r) => (
                <div className="flex gap-2 items-center flex-wrap" key={r.student}>
                  <span className="mr-auto">
                    {r.name} · {r.versions.at(-1)?.status ?? "In progress"}
                  </span>
                  {r.versions.map((v, i) => (
                    <Button
                      key={v.id}
                      variant="secondary"
                      disabled={busy}
                      onClick={() =>
                        void mutate(async () => {
                          const key = [a.id, r.student, v.id].map(encodeURIComponent).join("/");
                          const snapshot = await assignments.snapshot(key);
                          setSelected(0);
                          setReview({ key, s: snapshot, latest: i === r.versions.length - 1 });
                          setCreate(false);
                        })
                      }
                    >
                      Review v{i + 1}
                    </Button>
                  ))}
                </div>
              ))}
          </article>
        ))}
    </section>
  );
}

/** What a trainer can do with a published assignment. Deleting is offered only while nobody has submitted. */
function Actions({ task, submitted, busy, edit, act }: {
  task: Assignment; submitted: boolean; busy: boolean; edit: () => void; act: (work: () => Promise<unknown>, done: string) => void;
}) {
  const [history, setHistory] = useState<Revision[]>();
  const [error, setError] = useState("");
  const [reopen, setReopen] = useState(false);
  const status = task.status ?? "open";
  const late = task.due < new Date().toISOString().slice(0, 10);
  const today = new Date().toISOString().slice(0, 10);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-end gap-2">
        {status !== "archived" && <Button size="sm" variant="secondary" disabled={busy} onClick={edit}>Edit</Button>}
        {status === "open" && <Button size="sm" variant="secondary" disabled={busy} onClick={() => confirm("Close this assignment? Students can no longer start or submit it. Requested changes can still be handed in.") && act(() => assignments.state(task.id, "closed"), "Assignment closed.")}>Close</Button>}
        {status === "closed" && !reopen && <Button size="sm" variant="secondary" disabled={busy} onClick={() => (late ? setReopen(true) : act(() => assignments.state(task.id, "open"), "Assignment open again."))}>Reopen</Button>}
        {reopen && (
          <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); const due = String(new FormData(e.currentTarget).get("due")); setReopen(false); act(() => assignments.state(task.id, "open", due), "Assignment open again."); }}>
            <Field label="New deadline"><Input name="due" type="date" min={today} required /></Field>
            <Button size="sm" type="submit" disabled={busy}>Reopen</Button>
          </form>
        )}
        {status !== "archived" && <Button size="sm" variant="secondary" disabled={busy} onClick={() => act(() => assignments.state(task.id, "archived"), "Assignment archived. Submissions and marks are kept.")}>Archive</Button>}
        {status === "archived" && <Button size="sm" variant="secondary" disabled={busy} onClick={() => act(() => assignments.state(task.id, "closed"), "Assignment restored. It is closed. Reopen it to accept work.")}>Restore</Button>}
        {!submitted && <Button size="sm" variant="ghost" disabled={busy} onClick={() => confirm(`Delete “${task.title}”? Nobody has submitted work. The projects of students who started it stay with them.`) && act(() => assignments.remove(task.id), "Assignment deleted.")}>Delete</Button>}
        {(task.revision ?? 1) > 1 && <Button size="sm" variant="ghost" onClick={() => (history ? setHistory(undefined) : void assignments.history(task.id).then(setHistory, (e) => setError(message(e))))}>{history ? "Hide earlier versions" : "Earlier versions"}</Button>}
      </div>
      {error && <p role="alert">{error}</p>}
      {history && (
        <ol data-testid="revisions" className="divide-y divide-line-soft rounded-tile border border-line px-3">
          {[...history].reverse().map((r) => (
            <li key={r.revision} className="py-2"><b className="font-medium">Revision {r.revision}</b> · until {new Date(r.until).toLocaleString("en-GB")} · due {date(r.due)}<br />{r.brief.title} · {r.brief.criteria}<p className="whitespace-pre-line text-muted">{r.brief.instructions}</p></li>
          ))}
        </ol>
      )}
    </div>
  );
}
