"use client";

/** Screen 11 · My courses (student): published library courses for my semester and track (link L12), with a
 *  thumbnail, a short description and "Continue" to the first lesson not done yet. */
import React, { useEffect, useState } from "react";
import Link from "next/link";
import { AppShell } from "@/components/AppShell";
import { RoleGuard } from "@/components/RoleGuard";
import { useLanguage } from "@/lib/LanguageContext";
import { ApiError, fetchApi, mediaSrc } from "@/lib/api";
import { BookOpen, PlayCircle, CheckCircle2 } from "lucide-react";

interface Row {
  id: string; title: string; track: string; skill_key: string; lessons: number; completed: number; pct: number;
  description: string | null; thumbnail_url: string | null; next_lesson: { id: string; position: number; title: string } | null;
}
interface Data { semester: number; track: string; courses: Row[]; continue_course_id: string | null }

export default function MyCoursesPage() {
  const { t, language } = useLanguage();
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<"all" | "not-started" | "in-progress" | "completed">("all");

  useEffect(() => {
    fetchApi<Data>(`/student/courses?lang=${language}`)
      .then(setData).catch((e) => setError(e instanceof ApiError ? e.detail : t("courses.load_failed")));
  }, [language, t]);

  const resume = data?.courses.find((c) => c.id === data.continue_course_id && c.next_lesson);

  const courses = data?.courses ?? [];
  const status = (c: Row) => c.lessons > 0 && c.completed >= c.lessons ? "completed" : c.completed > 0 ? "in-progress" : "not-started";
  const filtered = courses.filter((c) => filter === "all" || status(c) === filter);

  return (
    <RoleGuard allowedRoles={["student"]}>
      <AppShell pageTitle={t("courses.title")}>
        <div className="space-y-6 max-w-5xl">
          {error && <p className="text-xs text-danger" role="alert">{error}</p>}
          {data && <p className="text-xs text-muted">{t("courses.for")} {t("courses.sem")} {data.semester} · {data.track}</p>}

          {!data && !error && <p role="status" className="text-sm text-muted">Loading your courses…</p>}
          {data && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                {([["all", "Available"], ["not-started", "Not started"], ["in-progress", "In progress"], ["completed", "Completed"]] as const).map(([key, label]) => (
                  <button type="button" key={key} onClick={() => setFilter(key)} aria-pressed={filter === key}
                    className={`text-left rounded-card border bg-white p-4 ${filter === key ? "border-brand ring-1 ring-brand" : "border-line"}`}>
                    <span className="block text-xs text-muted">{label}</span>
                    <span className="block text-2xl font-semibold text-ink mt-1">{key === "all" ? courses.length : courses.filter((c) => status(c) === key).length}</span>
                  </button>
                ))}
              </div>
              <p className="text-xs text-muted">Learning progress tracks completed lessons. Skill proficiency is evaluated separately.</p>
              {filtered.length === 0 && courses.length > 0 && <p className="text-sm text-muted">No courses in this category.</p>}
            </div>
          )}
          {resume && resume.next_lesson && (
            <Link href={`/student/courses/${resume.id}?lesson=${resume.next_lesson.id}`} data-testid="continue-banner"
              className="flex items-center gap-3 bg-brand-soft border border-brand-line rounded-card p-4 hover:border-brand">
              <PlayCircle className="w-8 h-8 text-brand shrink-0" />
              <div className="min-w-0">
                <div className="text-caption text-muted">{t("courses.continue_where")}</div>
                <div className="text-sm font-semibold text-ink truncate">{resume.title} · {resume.next_lesson.position}. {resume.next_lesson.title}</div>
              </div>
            </Link>
          )}

          {data?.courses.length === 0 && <div className="bg-white rounded-card border border-dashed border-line-strong p-6 text-center text-xs text-muted" data-testid="courses-empty">{t("courses.empty")}</div>}
          <ul className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4" data-testid="course-cards">
            {filtered.map((c) => (
              <li key={c.id} className="bg-white rounded-card border border-line overflow-hidden flex flex-col" data-testid="course-card">
                <Link href={`/student/courses/${c.id}`} className="block">
                  {c.thumbnail_url
                    ? <img src={mediaSrc(c.thumbnail_url)} alt="" className="w-full aspect-video object-cover" data-testid="course-thumbnail" />
                    : <div className="w-full aspect-video bg-gradient-to-br from-brand-soft to-line-soft flex items-center justify-center"><BookOpen className="w-10 h-10 text-brand" /></div>}
                </Link>
                <div className="p-4 flex-1 flex flex-col gap-2">
                  <Link href={`/student/courses/${c.id}`} className="text-sm font-semibold text-ink hover:text-brand">{c.title}</Link>
                  {c.description && <p className="text-caption text-ink-soft line-clamp-3">{c.description}</p>}
                  <div className="mt-auto space-y-2">
                    <div className="flex justify-between text-caption text-muted"><span>{c.completed}/{c.lessons} {t("courses.lessons_done")}</span><span>{c.pct}%</span></div>
                    <div className="h-1.5 bg-line-soft rounded-full overflow-hidden" aria-label={`${c.pct}%`}><div className="h-full bg-teal" style={{ width: `${c.pct}%` }} /></div>
                    {c.next_lesson ? (
                      <Link href={`/student/courses/${c.id}?lesson=${c.next_lesson.id}`} data-testid="course-continue"
                        className="inline-flex items-center gap-1 px-3 py-1.5 bg-brand text-white text-xs font-semibold rounded-tile">
                        <PlayCircle className="w-3.5 h-3.5" />{c.completed ? t("courses.continue") : t("courses.start")}: {c.next_lesson.position}
                      </Link>
                    ) : c.lessons > 0 && (
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-success"><CheckCircle2 className="w-3.5 h-3.5" />{t("courses.all_done")}</span>
                    )}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </AppShell>
    </RoleGuard>
  );
}
