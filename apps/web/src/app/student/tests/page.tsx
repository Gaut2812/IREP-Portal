"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, ChartNoAxesCombined, Clock3, ClipboardList, FileCheck2, MessageSquareText, Target, Trophy } from "lucide-react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { AppShell } from "@/components/AppShell";
import { RoleGuard } from "@/components/RoleGuard";
import { Badge, Card, CardHeader, ProgressBar, StatTile, Tabs, buttonClass } from "@/components/ui";
import { fetchApi } from "@/lib/api";

interface Test {
  id: string; title: string; category: string; questions: number; duration_min: number; due_at: string | null;
  total_marks: number; best_score: string | null; best_pct: number | null; attempts: number; completed: boolean; single_attempt: boolean;
  action: "start" | "resume" | "retake" | "limit" | "closed";
}
interface Attempt {
  id: string; test_id: string; title: string; status: "submitted" | "in_progress" | "expired"; date: string;
  score: number | null; total: number; percentage: number | null; feedback: string | null; feedback_by: string | null;
}
interface Topic { section: string; topic: string; score: number; total: number; percentage: number }
interface Overview { tests: Test[]; attempts: Attempt[]; topics: Topic[] }
const actions = { start: "Start Test", resume: "Resume Test", retake: "Retake Test", limit: "Attempt limit reached", closed: "Closed" };
const tabs = ["Available Tests", "Completed Tests", "Attempt History"] as const;
type Tab = typeof tabs[number];
const available = (test: Test) => test.action !== "limit" && test.action !== "closed";
const date = (iso: string) => new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });

function TestCard({ test }: { test: Test }) {
  const content = <>
    <div className="flex gap-2 items-center flex-wrap justify-between text-caption">
      <span className="font-medium text-brand">{test.category}</span>
      <Badge tone={test.action === "resume" ? "brand" : "neutral"}>
        {test.action === "resume" ? "In progress" : test.single_attempt ? "Single attempt" : "Retakes allowed"}
      </Badge>
    </div>
    <h3 className="text-heading font-semibold">{test.title}</h3>
    <div className="flex gap-x-4 gap-y-2 items-center flex-wrap text-label text-muted">
      <span className="flex gap-1.5 items-center"><ClipboardList size={15} />{test.questions} {test.questions === 1 ? "question" : "questions"}</span>
      <span className="flex gap-1.5 items-center"><Clock3 size={15} />{test.duration_min} min</span>
      <span>{test.total_marks} marks</span>
      {test.due_at && <span>Due {date(test.due_at)}</span>}
    </div>
    <div className="flex items-center justify-between gap-3 flex-wrap pt-3 border-t border-line-soft">
      <p className="text-label text-muted">Previous best <strong className="text-ink">{test.best_pct == null ? "—" : `${test.best_pct}% (${test.best_score})`}</strong></p>
      {available(test) ? <span className={buttonClass("primary", "sm")}>{actions[test.action]}<ArrowRight size={15} /></span>
        : <span className="text-label text-muted">{actions[test.action]}</span>}
    </div>
  </>;
  const style = "block bg-surface border border-line rounded-card shadow-card p-5 space-y-3";
  return available(test) ? <Link href={`/student/tests/${test.id}`} className={style + " hover:border-brand"} data-testid="student-test">{content}</Link>
    : <article className={style} data-testid="student-test">{content}</article>;
}

function AttemptHistory({ attempts }: { attempts: Attempt[] }) {
  return <Card className="divide-y divide-line-soft py-1">
    {attempts.map(a => <article key={a.id} className="flex flex-wrap items-center justify-between gap-3 py-4">
      <div className="min-w-0">
        <h3 className="font-semibold text-sm">{a.title}</h3>
        <p className="text-label text-muted mt-1">{a.status === "submitted" ? "Submitted" : "Started"} {date(a.date)}</p>
      </div>
      {a.status === "submitted" ? <span className="text-label text-muted tabular">
        {a.percentage == null ? "Score unavailable" : <>{a.score}/{a.total} <strong className="ml-2 text-brand text-heading">{a.percentage}%</strong></>}
      </span> : a.status === "expired" ? <Badge>Expired</Badge> :
        <Link className={buttonClass("secondary", "sm")} href={`/student/tests/${a.test_id}`}>Resume Test</Link>}
    </article>)}
  </Card>;
}

function TestList({ data }: { data: Overview }) {
  const [tab, setTab] = useState<Tab>(tabs[0]);
  const tests = data.tests.filter(t => tab === tabs[0] ? available(t) : t.completed);
  const closed = data.tests.filter(t => !available(t) && !t.completed);
  return <section className="space-y-4 min-w-0">
    <Tabs<Tab> label="Practice tests" items={tabs.map(value => ({ value, label: value }))} value={tab}
      onChange={setTab} className="flex w-full [&>button]:flex-1 [&>button]:h-auto [&>button]:py-2 [&>button]:px-1" />
    <div role="tabpanel" aria-label={tab} className="space-y-3">
      {tab === tabs[2] ? data.attempts.length ? <AttemptHistory attempts={data.attempts} /> :
        <Card className="text-label text-muted">Your attempts will appear here when you start a test.</Card> : <>
        <ul className="space-y-3" data-testid="student-tests">
          {tests.map(test => <li key={test.id}><TestCard test={test} /></li>)}
        </ul>
        {!tests.length && <Card className="text-label text-muted">{tab === tabs[1]
          ? "You haven’t submitted a test yet. Completed tests and your best scores will appear here."
          : !data.tests.length ? "Your trainer hasn’t published any tests for your learning group yet."
            : "No tests are open for another attempt. Check Completed Tests or Attempt History for past results."}</Card>}
        {tab === tabs[0] && closed.length > 0 && <details className="space-y-3">
          <summary className="cursor-pointer text-label text-muted">Unavailable tests ({closed.length})</summary>
          {closed.map(test => <TestCard key={test.id} test={test} />)}
        </details>}
      </>}
    </div>
  </section>;
}

function TrainerFeedback({ attempts }: { attempts: Attempt[] }) {
  const feedback = attempts.filter(a => a.feedback);
  return (
    <Card>
      <CardHeader title={<span className="flex gap-2 items-center"><MessageSquareText size={18} className="text-brand" />Trainer feedback</span>} />
      {!feedback.length && <p className="text-label text-muted">Your trainer’s comments on submitted tests will appear here.</p>}
      <div className="max-h-72 overflow-y-auto space-y-4">
        {feedback.map(a => <div key={a.id} className="text-label border-l-2 border-brand-line pl-3">
          <p className="font-semibold">{a.title}</p><p className="text-caption text-muted">{a.feedback_by} · Attempt on {date(a.date)}</p>
          <p className="mt-1 whitespace-pre-wrap">{a.feedback}</p>
        </div>)}
      </div>
    </Card>
  );
}

function Performance({ attempts, topics }: Overview) {
  const scores = attempts.filter(a => a.percentage != null).slice(0, 10).reverse()
    .map((a, i) => ({ ...a, index: i + 1 }));
  const review = topics.filter(t => t.score < t.total).slice(0, 3);
  return <aside className="space-y-4 min-w-0">
    <Card>
      <CardHeader title={<span className="flex gap-2 items-center"><ChartNoAxesCombined size={19} className="text-brand" />Performance trend</span>}
        subtitle={scores.length === 1 ? "First score recorded. Submit another test to see the change."
          : scores.length ? "Recent scores in submission order · Up to 10 attempts" : undefined} />
      {scores.length ? <div className={scores.length > 1 ? "h-44 text-caption" : "h-28 text-caption"} data-testid="performance-chart">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={scores} margin={{ left: 0, top: 10, right: 14, bottom: 0 }}>
            <CartesianGrid stroke="var(--color-line)" vertical={false} />
            <XAxis dataKey="index" tickLine={false} axisLine={false} tickFormatter={n => `#${n}`} />
            <YAxis width={42} domain={[0, 100]} unit="%" axisLine={false} tickLine={false} />
            <Tooltip content={({ active, payload }) => {
              const attempt = payload?.[0]?.payload as Attempt | undefined;
              return active && attempt ? <div className="bg-surface rounded-tile p-3 shadow-card border border-line max-w-48">
                <p className="font-semibold">{attempt.title}</p><p>{date(attempt.date)}</p>
                <p className="text-brand">{attempt.score}/{attempt.total} · {attempt.percentage}%</p>
              </div> : null;
            }} />
            <Line dataKey="percentage" name="Score" unit="%" stroke="var(--color-brand)" strokeWidth={3}
              dot={{ r: 4, strokeWidth: 2, fill: "white" }} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div> : <p className="text-label text-muted">Submit a test to see how your scores change over time.</p>}
    </Card>
    <Card>
      <CardHeader title="Topic performance" subtitle={topics.length ? "Correct answers across all graded attempts" : undefined} />
      {!topics.length && <p className="text-label text-muted">No graded topic results are available yet.</p>}
      <div className="space-y-4 max-h-72 overflow-y-auto">
        {topics.map(t => <div key={JSON.stringify([t.section, t.topic])}>
          <div className="flex items-end justify-between gap-2 text-label mb-1.5">
            <div><p className="text-caption text-muted">{t.section}</p><strong className="font-medium">{t.topic}</strong></div>
            <p className="shrink-0 tabular text-muted">{t.score}/{t.total} · <strong className="text-ink">{t.percentage}%</strong></p>
          </div>
          <ProgressBar label={t.topic} value={t.percentage} />
        </div>)}
      </div>
      {!!topics.length && <div className="mt-5 rounded-tile p-3 text-label bg-brand-soft space-y-2">
        <h3 className="font-semibold flex gap-2 items-center text-brand"><Target size={16} />Recommended practice</h3>
        {!review.length && <p>All recorded answers were correct. No topics need review based on these results.</p>}
        {review.map(t => <p key={JSON.stringify([t.section, t.topic])}>Review <strong>{t.topic}</strong> in {t.section}. You missed {t.total - t.score} of {t.total} {t.total === 1 ? "question" : "questions"}.</p>)}
      </div>}
    </Card>
  </aside>;
}

export default function StudentTestsPage() {
  const [data, setData] = useState<Overview | null>();
  useEffect(() => {
    const controller = new AbortController();
    fetchApi<Overview>("/student/tests", { signal: controller.signal }).then(setData)
      .catch(() => { if (!controller.signal.aborted) setData(null); });
    return () => controller.abort();
  }, []);
  const scores = data?.tests.flatMap(t => t.best_pct == null ? [] : [t.best_pct]) ?? [];
  return <RoleGuard allowedRoles={["student"]}>
    <AppShell pageTitle="Practice Tests">
      {data === undefined ? <p role="status" className="text-label text-muted">Loading your tests…</p> :
        data === null ? <p role="alert" className="text-danger text-label">Could not load your practice tests. Refresh to try again.</p> :
        <div className="space-y-5">
          <div className="grid grid-cols-3 gap-2 sm:gap-4 [&>div>div:first-child]:min-h-10 sm:[&>div>div:first-child]:min-h-0">
            <StatTile className="p-3 sm:p-5 bg-brand-soft border-brand-line" tone="brand"
              label={<span className="flex gap-2 items-center"><ClipboardList size={17} className="hidden sm:block" />Available tests</span>}
              value={data.tests.filter(available).length} />
            <StatTile className="p-3 sm:p-5" label={<span className="flex gap-2 items-center"><FileCheck2 size={17} className="hidden sm:block text-brand" />Tests attempted</span>}
              value={data.tests.filter(t => t.attempts > 0).length} />
            <StatTile className="p-3 sm:p-5" tone="brand" label={<span className="flex gap-2 items-center"><Trophy size={17} className="hidden sm:block" />Best score</span>}
              value={scores.length ? `${Math.max(...scores)}%` : "—"} />
          </div>
          <div className="grid gap-5 items-start lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)] [overflow-wrap:anywhere]">
            <div className="min-w-0 space-y-4">
              <TestList data={data} />
              <TrainerFeedback attempts={data.attempts} />
            </div>
            <Performance {...data} />
          </div>
        </div>}
    </AppShell>
  </RoleGuard>;
}
