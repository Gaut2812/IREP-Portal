import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { Badge, Card, CardHeader, ProgressBar } from "@/components/ui";

export const titles = { students: "Students", trainers: "Trainers", programs: "Training programs", batches: "Program batches" };
export type Kind = keyof typeof titles;
export const base = "/admin/training";
export type Named = { id: string; name: string };
type Trainer = Named & { email: string; specialization: string; status: string };
type Group = Named & { program: string; enrolled: number; capacity: number; progress: number | null; reference: string };
type Round = { title: string; status: string; date?: string; score: number | null; max_score?: number; feedback: string | null };
type Snapshot = { date: string; band: string; delta: number; breakdown: {
  key: string; label_en?: string; label?: string; weight: number; value: number; contribution: number;
}[] };
export type Entry = Named & {
  status: string; missing_profile?: boolean; email?: string; college?: string; register_no?: string;
  batch?: string; program?: string; program_id?: string; reference?: string; trainers?: Trainer[];
  readiness?: number | null; attendance?: number | null; assessment?: number | null; progress?: number | null;
  specialization?: string; programs?: string[]; batches?: Group[]; enrolled?: number; scheduled?: number; completed?: number;
  capacity?: number; start_date?: string; end_date?: string; duration_days?: number; track?: string;
  description?: string; modules?: string[]; syllabus?: { id: string; title: string; topics: { id: string; title: string }[] }[];
  team_projects?: { title: string; assigned: number; done: number }[];
  classes?: { title: string; batch: string; start: string; end: string; trainer: string; status: string }[];
  assessments?: { title: string; kind: string; status: string }[];
  phone?: string; department?: string; semester?: number; academic_year?: string; date_of_birth?: string;
  snapshot?: Snapshot; coding?: { submissions: number; accepted: number; solved: number };
  interviews?: Round[]; projects?: Round[];
};

const pct = (n?: number | null) => n == null ? "No data" : n + "%";
const score = (n?: number | null) => n == null ? "Not yet assessed" : n + " / 100";
const date = (s?: string) => s ? new Date(s + "T00:00:00").toLocaleDateString("en-IN", { dateStyle: "medium" }) : "Not set";
const linkStyle = "font-semibold text-brand hover:underline";
export const detailPath = (kind: Kind, id: string) => base + "/" + kind + "/" + encodeURIComponent(id);

function Facts({ values }: { values: Record<string, React.ReactNode> }) {
  return <dl className="grid grid-cols-2 gap-x-5 gap-y-3 text-body md:grid-cols-3 xl:grid-cols-4">
    {Object.entries(values).map(([key, value]) => <div key={key} className="min-w-0">
      <dt className="text-label text-muted">{key}</dt>
      <dd className="mt-0.5 font-medium tabular-nums">{value ?? "—"}</dd>
    </div>)}
  </dl>;
}

function summary(kind: Kind, row: Entry) {
  const trainers = row.trainers?.map(t => t.name + (t.status === "Inactive" ? " (inactive)" : "")).join(", ") || "Unassigned";
  switch (kind) {
    case "students": return {
      College: row.college, "Training program": row.program || "Unassigned", Batch: row.batch || "Unassigned",
      "Assigned trainers": trainers, Readiness: score(row.readiness), Attendance: pct(row.attendance),
      "Test accuracy": pct(row.assessment), "Course progress": pct(row.progress),
    };
    case "trainers": return {
      Specialization: row.specialization, Programs: row.programs?.join(", ") || "Unassigned",
      Batches: row.batches?.map(b => b.name).join(", ") || "Unassigned", Students: row.enrolled,
      "Scheduled classes": row.scheduled, "Completed classes": row.completed,
    };
    case "programs": return {
      Duration: row.duration_days ? row.duration_days + " days" : "Not set",
      "Start date": date(row.start_date), "End date": date(row.end_date), Batches: row.batches?.length,
      "Enrolled students": row.enrolled, "Assigned trainers": trainers, Syllabus: row.modules?.join(", ") || "No modules",
    };
    case "batches": return {
      "Assigned trainers": trainers, "Enrolled students": row.enrolled, Capacity: row.capacity,
      "Average readiness": score(row.readiness), Attendance: pct(row.attendance),
      "Start date": date(row.start_date), "Expected completion": date(row.end_date), "Class progress": pct(row.progress),
    };
  }
}

export function RecordCard({ kind, row, href }: { kind: Kind; row: Entry; href?: string }) {
  const subtitle = { students: row.register_no || row.email, trainers: row.email, programs: row.track,
    batches: [row.program, row.reference].join(" · ") }[kind];
  return <Card as="article" className={"relative min-w-0 [overflow-wrap:anywhere] " + (href ? "transition hover:border-brand focus-within:border-brand" : "")}>
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-heading font-semibold">{row.name}</h2>
          <Badge tone={row.status === "Active" ? "success" : "neutral"}>{row.status}</Badge>
          {row.missing_profile && <Badge tone="warning">Profile missing</Badge>}
        </div>
        <p className="text-label text-muted">{subtitle}</p>
      </div>
      {href && <Link href={href} prefetch={false} aria-label={"View Details for " + row.name}
        className="inline-flex items-center gap-1 text-body font-semibold text-brand after:absolute after:inset-0 after:rounded-card">
        View Details <ArrowRight size={16} aria-hidden />
      </Link>}
    </div>
    {kind === "programs" && <p className="mb-4 whitespace-pre-line text-body">{row.description || "No description provided."}</p>}
    <Facts values={summary(kind, row)} />
  </Card>;
}

function Section({ title, children, empty }: { title: string; children: React.ReactNode; empty?: string }) {
  return <Card className="min-w-0 [overflow-wrap:anywhere]">
    <CardHeader title={title} />
    <div className="divide-y divide-line text-body [&>*]:py-2">
      {empty ? <p className="text-muted">{empty}</p> : children}
    </div>
  </Card>;
}

function Performance({ title, results }: { title: string; results?: Round[] }) {
  return <Section title={title} empty={results?.length ? undefined : "No records yet."}>
    {results?.map((item, i) => <div key={i}>
      <p className="font-medium capitalize">{item.title} · {item.status.replaceAll("_", " ")}</p>
      <p className="text-muted">{item.date?.replace(/^(\d{4}-\d\d-\d\d)T(\d\d:\d\d).*/, "$1 $2")} {item.score == null ? "Not graded" : item.score + (item.max_score ? " / " + item.max_score : "%")}</p>
      {item.feedback && <p>{item.feedback}</p>}
    </div>)}
  </Section>;
}

function StudentProfile({ row }: { row: Entry }) {
  const snap = row.snapshot;
  return <>
    <Section title="Student profile">
      <Facts values={{ Email: row.email, Phone: row.phone, "Date of birth": date(row.date_of_birth), Department: row.department,
        Semester: row.semester, "Academic year": row.academic_year, Track: row.track, "Registration number": row.register_no }} />
    </Section>
    <Section title="Readiness breakdown" empty={!snap ? "Not yet assessed" : undefined}>
      {snap && <p className="text-muted">{snap.band} · {date(snap.date)} · Change {snap.delta > 0 ? "+" : ""}{snap.delta}</p>}
      {snap?.breakdown.map(part => <div key={part.key}>
        <div className="mb-2 flex flex-wrap justify-between gap-2">
          <span className="font-medium">{part.label_en || part.label || part.key} · {part.value}/100</span>
          <span className="text-muted">{Math.round(part.weight * 100)}% weight · {part.contribution} points</span>
        </div>
        <ProgressBar label={part.label_en || part.key} value={part.value} />
      </div>)}
      {snap && !snap.breakdown.length && <p>No component scores recorded.</p>}
    </Section>
    <Section title="Coding performance" empty={row.coding ? undefined : "No records yet."}>
      <Facts values={{ Submissions: row.coding?.submissions, Accepted: row.coding?.accepted, "Problems solved": row.coding?.solved }} />
    </Section>
    <Performance title="Project progress" results={row.projects} />
    {!!row.team_projects?.length && <Section title="Team projects">
      {row.team_projects.map((project, i) => <div key={i}>
        <h3 className="font-medium">{project.title}</h3>
        <p className="mb-2 text-muted">{project.done} of {project.assigned} assigned tasks completed</p>
        {project.assigned > 0 && <ProgressBar label={project.title} value={100 * project.done / project.assigned} />}
      </div>)}
    </Section>}
    <Performance title="Mock interviews" results={row.interviews} />
  </>;
}

export function Details({ kind, row }: { kind: Kind; row: Entry }) {
  if (kind === "students") return <StudentProfile row={row} />;
  return <>
    {row.syllabus && <Section title="Syllabus" empty={row.syllabus.length ? undefined : "No modules yet."}>
      {row.syllabus.map(module => <div key={module.id}>
        <h3 className="font-semibold">{module.title}</h3>
        <ol className="mt-1 list-decimal space-y-1 pl-5 text-ink-soft">{module.topics.map(t => <li key={t.id}>{t.title}</li>)}</ol>
      </div>)}
    </Section>}
    {row.trainers && <Section title="Assigned trainers" empty={row.trainers.length ? undefined : "No trainers assigned."}>
      {row.trainers.map(t => <div key={t.id}>
        <Link className={linkStyle} href={detailPath("trainers", t.id)}>{t.name}</Link> · {t.status}
        <p>{t.specialization} · {t.email}</p>
      </div>)}
    </Section>}
    {row.batches && <Section title="Batches and training progress" empty={row.batches.length ? undefined : "No batches assigned."}>
      {row.batches.map(b => <div key={b.id}>
        <Link className={linkStyle} href={detailPath("batches", b.id)}>{b.name}</Link> · {b.program}
        <p className="my-1 text-muted">{b.enrolled} of {b.capacity} seats · Classes completed {pct(b.progress)}</p>
        {b.progress != null && <ProgressBar value={b.progress} label={b.name} />}
      </div>)}
    </Section>}
    {row.classes && <Section title="Live class schedule" empty={row.classes.length ? undefined : "No classes yet."}>
      {row.classes.map((c, i) => <div key={i}>
        <p className="font-medium">{c.title} · {c.status}</p>
        <p>{c.batch} · {c.trainer}</p>
        <p className="text-muted">{date(c.start.slice(0, 10))} · {c.start.slice(11, 16)} – {c.end.slice(11, 16)}</p>
      </div>)}
    </Section>}
    {row.assessments && <Section title="Assessments" empty={row.assessments.length ? undefined : "No assessments assigned."}>
      {row.assessments.map((a, i) => <p key={i}>{a.title} · {a.kind} · {a.status}</p>)}
    </Section>}
  </>;
}
