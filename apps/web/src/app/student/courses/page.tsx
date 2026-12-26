"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { BookOpen, CheckCircle2, ChevronDown, GraduationCap, PlayCircle } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { RoleGuard } from "@/components/RoleGuard";
import { StudentSyllabus } from "@/components/StudentSyllabus";
import { RecordingLibrary, type RecordingData } from "@/components/RecordingLibrary";
import { Card, CardHeader, ProgressBar, buttonClass } from "@/components/ui";
import { fetchApi, mediaSrc } from "@/lib/api";

interface Lesson { id: string; position: number; title: string; completed: boolean }
interface Course {
  id: string; title: string; lessons: number; completed: number; pct: number;
  description: string | null; thumbnail_url: string | null; next_lesson: Lesson | null; outline: Lesson[];
}
interface Courses {
  group: string | null; semester: number; track: string; courses: Course[]; continue_course_id: string | null;
}

function CourseList({ data }: { data: Courses }) {
  const courses = [...data.courses].sort((a, b) =>
    Number(b.id === data.continue_course_id) - Number(a.id === data.continue_course_id));
  return <div className="space-y-3" data-testid="course-cards">
    {!courses.length && <p className="text-label text-muted" data-testid="courses-empty">No lessons have been published for your group yet.</p>}
    {courses.map((course, index) => {
      const url = `/student/courses/${course.id}`;
      const next = course.next_lesson;
      return <article key={course.id} data-testid="course-card" className="rounded-tile border border-line p-4 space-y-3">
        <div className="flex items-start gap-3">
          {course.thumbnail_url && <Image unoptimized width={64} height={64} src={mediaSrc(course.thumbnail_url)} alt="" data-testid="course-thumbnail" className="w-16 aspect-square rounded-tile object-cover" />}
          <div className="min-w-0">
            <Link href={url} className="font-semibold text-sm hover:text-brand">{course.title}</Link>
            {course.description && <p className="text-label text-muted line-clamp-2 mt-1">{course.description}</p>}
          </div>
        </div>
        <div className="flex items-center gap-3 text-caption text-muted">
          <span>{course.completed}/{course.lessons} {course.lessons === 1 ? "lesson" : "lessons"}</span>
          <ProgressBar className="flex-1" value={course.pct} label={course.title} />
          <strong className="text-ink">{course.pct}%</strong>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {next ? <Link href={`${url}?lesson=${next.id}`} className={buttonClass("primary", "sm")} data-testid="course-continue">
            <PlayCircle size={16} />{course.completed ? "Continue" : "Start"} lesson {next.position}
          </Link> : course.lessons > 0 && <span className="text-label text-success">All lessons done</span>}
          {next && <span className="text-label text-muted min-w-0 flex-1 truncate" title={next.title}>{next.title}</span>}
        </div>
        {course.outline.length > 0 && <details open={index === 0} className="group border-t border-line-soft pt-2">
          <summary className="cursor-pointer flex items-center justify-between text-label font-medium text-brand">
            Lesson outline <ChevronDown size={16} className="group-open:rotate-180" />
          </summary>
          {course.outline.map(lesson => <Link key={lesson.id} href={`${url}?lesson=${lesson.id}`}
            className="flex gap-2 items-center py-2 text-label hover:text-brand">
            {lesson.completed ? <CheckCircle2 className="shrink-0 text-success" size={16} aria-label="Completed" /> :
              <PlayCircle className="shrink-0 text-brand" size={16} />}
            {lesson.position}. {lesson.title}
          </Link>)}
        </details>}
      </article>;
    })}
  </div>;
}

export default function MyCoursesPage() {
  const [data, setData] = useState<Courses | null>();
  const [classes, setClasses] = useState<RecordingData | null>();
  useEffect(() => {
    const controller = new AbortController();
    const options = { signal: controller.signal };
    fetchApi<Courses>("/student/courses?lang=en", options).then(setData)
      .catch(() => { if (!controller.signal.aborted) setData(null); });
    fetchApi<RecordingData>("/student/syllabus", options).then(setClasses)
      .catch(() => { if (!controller.signal.aborted) setClasses(null); });
    return () => controller.abort();
  }, []);

  const syllabus = classes?.syllabus;
  const total = data?.courses.reduce((n, c) => n + c.lessons, 0) ?? 0;
  const done = data?.courses.reduce((n, c) => n + c.completed, 0) ?? 0;
  const pct = total ? Math.round(100 * done / total) : null;
  const loading = data === undefined || classes === undefined;
  const outline = data && <Card>
    <CardHeader title={<span className="flex gap-2 items-center"><BookOpen size={19} className="text-brand" />
      {syllabus ? "Course lessons" : "Training syllabus"}</span>}
      subtitle={syllabus ? undefined : "Lesson outlines for your assigned courses"} />
    <CourseList data={data} />
  </Card>;

  return <RoleGuard allowedRoles={["student"]}>
    <AppShell pageTitle="My Courses">
      <div className="space-y-6 [overflow-wrap:anywhere]">
        {data === null && <p role="alert" className="text-danger text-sm">Could not load your course lessons. Refresh to try again.</p>}
        {classes === null && <p role="alert" className="text-danger text-sm">Could not load your syllabus and recordings. Refresh to try again.</p>}
        {loading ? <p role="status" className="text-label text-muted">Loading your courses…</p> : <>
          {(data || syllabus) && <Card className="grid gap-4 grid-cols-2 xl:grid-cols-[1.5fr_1fr_1fr] items-center bg-gradient-to-r from-brand-soft to-surface border-brand-line">
            <div className="flex items-center gap-3 col-span-2 xl:col-span-1">
              <span className="p-3 bg-brand text-white rounded-card"><GraduationCap size={25} /></span>
              <div className="min-w-0">
                <p className="text-label text-muted">{syllabus ? "Enrolled training program" : "Training track"}</p>
                <h2 className="text-heading font-semibold">{syllabus?.program || data?.track || "No program assigned"}</h2>
                <p className="text-label text-ink-soft">{syllabus?.group || data?.group || "No active learning group"}
                  {data?.semester ? ` · Semester ${data.semester}` : ""}</p>
              </div>
            </div>
            <div>
              <p className="text-label text-muted">Completed lessons</p>
              <p className="text-kpi font-semibold tabular">{data ? done : "—"}{data && <span className="text-heading text-muted font-medium"> / {total}</span>}</p>
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-1 justify-between text-label text-muted">Learning progress
                <strong className="text-heading text-brand">{pct == null ? "—" : `${pct}%`}</strong>
              </div>
              {pct != null ? <ProgressBar className="mt-2 h-2 bg-brand-line" label="Completed course lessons" value={pct} /> :
                <p className="text-caption text-muted mt-1">No course lessons to measure yet.</p>}
            </div>
          </Card>}
          <div className="grid items-start gap-5 lg:grid-cols-2">
            <div className="min-w-0 space-y-5">
              {syllabus && <StudentSyllabus data={syllabus} />}
              {outline}
            </div>
            {classes && <RecordingLibrary data={classes} />}
          </div>
        </>}
      </div>
    </AppShell>
  </RoleGuard>;
}
