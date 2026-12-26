"use client";

/** Trainer courses: create batch courses, add lessons to drafts, publish, and follow student progress. */
import React, { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { BookOpen, BookPlus, CheckCircle2, Clock3, FilePlus2, Send, Users } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { RoleGuard } from "@/components/RoleGuard";
import { fetchApi, ApiError } from "@/lib/api";
import { cn } from "@/lib/cn";
import { AREA, BTN, BTN_SOFT, E_OUT, Empty, FIELD, FyCard, Page, Pill, SectionHead, cardV } from "@/components/trainer/fernly";

type Course = { id: string; title: string; description: string; batch_id: string; skill_key: string; status: string; lessons: number };
type Detail = Course & {
  items: { id: string; title: string; body: string; position: number; duration_min: number }[];
  progress: { id: string; name: string; completed: number }[];
};
type Data = { batches: { id: string; name: string; track: string }[]; courses: Course[]; skills: { key: string; label: string }[] };

const LABEL = "grid gap-1.5 text-label font-medium text-ink-soft";

export default function TrainerCourses() {
  const [data, setData] = useState<Data>({ batches: [], courses: [], skills: [] });
  const [current, setCurrent] = useState<Detail | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const base = "/trainer/courses";
  const msg = (e: unknown) => (e instanceof ApiError ? e.detail : "Request failed.");

  async function load(id?: string) {
    const d = await fetchApi<Data>(base);
    setData(d);
    if (id) setCurrent(await fetchApi<Detail>(base + "/" + encodeURIComponent(id)));
    else setCurrent(null);
  }
  useEffect(() => {
    let live = true;
    fetchApi<Data>(base)
      .then((d) => { if (live) { setData(d); setBusy(false); } })
      .catch((e) => { if (live) { setError(msg(e)); setBusy(false); } });
    return () => { live = false; };
  }, []);
  async function perform(work: () => Promise<void>) {
    if (busy) return;
    setBusy(true); setError(""); setNotice("");
    try { await work(); } catch (e) { setError(msg(e)); } finally { setBusy(false); }
  }
  const post = <T,>(url: string, body: object = {}) => fetchApi<T>(url, { method: "POST", body: JSON.stringify(body) });
  const batchName = (id: string) => data.batches.find((b) => b.id === id)?.name;

  return (
    <RoleGuard allowedRoles={["trainer"]}>
      <AppShell pageTitle="Course management">
        <Page>
          <p className="max-w-3xl text-body text-ink-soft">Create batch-specific courses using the original learning library. Existing IREP library content remains available to students. Published lessons appear in My Courses.</p>
          {error && <p role="alert" className="rounded-tile bg-danger-soft px-4 py-2.5 text-label text-danger">{error}</p>}
          {notice && <p role="status" className="rounded-tile bg-success-soft px-4 py-2.5 text-label text-success">{notice}</p>}

          <div className="grid gap-4 xl:grid-cols-[380px_minmax(0,1fr)]">
            <FyCard labelledBy="course-create-h" className="self-start">
              <SectionHead icon={BookPlus} id="course-create-h" title="Create course" />
              <form className="mt-4" onSubmit={(e) => {
                e.preventDefault();
                const form = e.currentTarget;
                const f = new FormData(form);
                void perform(async () => { const c = await post<Course>(base, Object.fromEntries(f.entries())); form.reset(); await load(c.id); setNotice("Draft created."); });
              }}>
                <fieldset disabled={busy} className="grid gap-3">
                  <label className={LABEL}>Assigned batch
                    <select required name="batch_id" className={FIELD}><option value="">Select batch</option>{data.batches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>
                  </label>
                  <label className={LABEL}>Course title<input required name="title" maxLength={255} className={FIELD} /></label>
                  <label className={LABEL}>Description<textarea required name="description" maxLength={5000} rows={3} className={AREA} /></label>
                  <label className={LABEL}>Skill
                    <select required name="skill_key" className={FIELD}><option value="">Select skill</option>{data.skills.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}</select>
                  </label>
                  <button className={cn(BTN, "mt-1 justify-self-start")}><FilePlus2 className="h-4 w-4" />Create draft</button>
                </fieldset>
              </form>
            </FyCard>

            <div className="min-w-0 space-y-4">
              <div className="grid gap-3 sm:grid-cols-2 2xl:grid-cols-3">
                {data.courses.map((c) => {
                  const on = current?.id === c.id;
                  return (
                    <motion.section key={c.id} variants={cardV} whileHover={{ y: -3, transition: { duration: 0.35, ease: E_OUT } }}
                      className={cn("flex min-w-0 flex-col rounded-[20px] bg-surface p-5 shadow-card", on && "shadow-[inset_0_0_0_2px_var(--tr-600)]")}>
                      <div className="flex items-center justify-between gap-2">
                        <Pill tone={c.status === "published" ? "success" : "warning"}>{c.status}</Pill>
                        <span className="text-caption text-muted">{c.lessons} lessons</span>
                      </div>
                      <h2 className="mt-3 text-[17px] font-semibold tracking-[-0.02em]">{c.title}</h2>
                      {batchName(c.batch_id) && <p className="text-caption text-muted">{batchName(c.batch_id)}</p>}
                      <p className="mt-2 line-clamp-3 text-label text-ink-soft">{c.description}</p>
                      <button className={cn(BTN_SOFT, "mt-auto self-start")} style={{ marginTop: 16 }} disabled={busy} onClick={() => void perform(() => load(c.id))}>
                        <BookOpen className="h-4 w-4" />Manage course
                      </button>
                    </motion.section>
                  );
                })}
              </div>
              {!busy && !data.courses.length && <FyCard><Empty icon={BookOpen} title="No trainer-created courses yet." body="Create a draft on the left, add lessons, then publish it to the batch." /></FyCard>}

              <AnimatePresence mode="wait">
                {current && (
                  <motion.section key={current.id} initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.45, ease: E_OUT }}
                    aria-labelledby="course-detail-h" className="rounded-[20px] bg-surface p-5 shadow-card">
                    <SectionHead icon={BookOpen} id="course-detail-h" title={current.title}
                      sub={`${current.items.length} lessons · ${current.items.reduce((n, l) => n + l.duration_min, 0)} min`}
                      actions={<Pill tone={current.status === "published" ? "success" : "warning"}>{current.status}</Pill>} />

                    <ol className="mt-4 grid gap-2">
                      {current.items.map((l) => (
                        <li key={l.id} className="grid grid-cols-[36px_minmax(0,1fr)] gap-3 rounded-[14px] bg-surface-2 p-3">
                          <span className="grid h-9 w-9 place-items-center rounded-full bg-[var(--tr-soft)] text-label font-semibold text-[var(--tr-text)]">{l.position}</span>
                          <div className="min-w-0">
                            <p className="flex flex-wrap items-center gap-2 text-body font-semibold">{l.title}<span className="inline-flex items-center gap-1 text-caption font-normal text-muted"><Clock3 className="h-3.5 w-3.5" />{l.duration_min} min</span></p>
                            <p className="mt-1 whitespace-pre-wrap text-label text-ink-soft">{l.body}</p>
                          </div>
                        </li>
                      ))}
                    </ol>

                    {current.status === "published" && (
                      <div className="mt-5 border-t border-line pt-4">
                        <h3 className="flex items-center gap-2 text-body font-semibold"><Users className="h-4 w-4 text-[var(--tr-text)]" />Student progress</h3>
                        {current.progress.length ? (
                          <ul className="mt-2 grid gap-1.5">
                            {current.progress.map((student) => {
                              const pct = current.lessons ? Math.round((student.completed / current.lessons) * 100) : 0;
                              return (
                                <li key={student.id} className="grid grid-cols-[minmax(0,1fr)_120px_auto] items-center gap-3 rounded-[12px] px-2 py-1.5 text-label hover:bg-surface-2">
                                  <span className="truncate">{student.name}</span>
                                  <span className="h-1.5 overflow-hidden rounded-full bg-surface-2"><span className="block h-full rounded-full bg-[var(--tr-600)]" style={{ width: `${pct}%` }} /></span>
                                  <span className="text-muted">{student.completed} / {current.lessons} lessons</span>
                                </li>
                              );
                            })}
                          </ul>
                        ) : <p className="mt-2 text-label text-muted">No active students in this batch.</p>}
                      </div>
                    )}

                    {current.status === "draft" && (
                      <div className="mt-5 border-t border-line pt-4">
                        <form onSubmit={(e) => {
                          e.preventDefault();
                          const form = e.currentTarget;
                          const f = new FormData(form);
                          void perform(async () => {
                            await post(base + "/" + current.id + "/lessons", { title: f.get("title"), body: f.get("body"), duration_min: Number(f.get("duration_min")) });
                            form.reset(); await load(current.id); setNotice("Lesson added.");
                          });
                        }}>
                          <fieldset disabled={busy} className="grid gap-3 md:grid-cols-[minmax(0,1fr)_180px]">
                            <label className={LABEL}>Lesson title<input name="title" required maxLength={255} className={FIELD} /></label>
                            <label className={LABEL}>Duration (minutes)<input name="duration_min" type="number" min={1} max={180} defaultValue={20} required className={FIELD} /></label>
                            <label className={cn(LABEL, "md:col-span-2")}>Lesson content<textarea name="body" required maxLength={20000} rows={5} className={AREA} /></label>
                            <div className="flex flex-wrap gap-2 md:col-span-2">
                              <button className={BTN_SOFT}><FilePlus2 className="h-4 w-4" />Add lesson</button>
                              <button type="button" className={BTN} disabled={busy || !current.items.length}
                                onClick={() => { if (window.confirm("Publish this course to the assigned batch?")) void perform(async () => { await post(base + "/" + current.id + "/publish"); await load(current.id); setNotice("Course published."); }); }}>
                                <Send className="h-4 w-4" />Publish course
                              </button>
                            </div>
                          </fieldset>
                        </form>
                      </div>
                    )}
                    {current.status === "published" && (
                      <p className="mt-4 inline-flex items-center gap-1.5 text-label text-success"><CheckCircle2 className="h-4 w-4" />Published to the assigned batch.</p>
                    )}
                  </motion.section>
                )}
              </AnimatePresence>
            </div>
          </div>
        </Page>
      </AppShell>
    </RoleGuard>
  );
}
