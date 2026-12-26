import { useEffect, useState } from "react";
import { ChartColumn, Users, Inbox } from "lucide-react";
import { fetchApi } from "@/lib/api";
import { type Item, card, date, endpoint, failure, field, link, primary, send } from "./model";

interface Student {
  student_id: string; name: string; batch: string; attempts: number;
  result: string; score: string; submitted_at: string; attempt_id: string; feedback?: string;
  language?: string; runtime_ms?: number; memory_mb?: number; hints?: number;
  answers?: Record<number, string>; tab_switches?: number; paused_min?: number; time_taken?: number;
}
interface Results {
  students: Student[]; summary: { students: number; attempted: number; done: number };
  performance: { number: number; title: string; topic: string; key: string; correct: number; skipped: number }[];
}

export function Performance({ item, questions }: { item: Item; questions: boolean }) {
  const [data, set] = useState<Results>();
  const [byQuestion, change] = useState(questions);
  const [error, report] = useState("");
  const [message, notify] = useState("");
  const [saving, save] = useState(false);
  const test = item.kind === "test";
  useEffect(() => {
    const controller = new AbortController();
    fetchApi<Results>(endpoint(item) + "/results", { signal: controller.signal }).then(set)
      .catch(e => { if (!controller.signal.aborted) report(failure(e)); });
    return () => controller.abort();
  }, [item]);
  if (!data) return <p role="status">{error || "Loading results…"}</p>;
  const { attempted, students, done } = data.summary;
  return <div className="space-y-4">
    <div className="flex gap-3 flex-wrap items-center justify-between">
      <strong>{attempted} of {students} students submitted{!test && " · " + done + " solved"}</strong>
      {test && <button className={link} onClick={() => change(!byQuestion)}>{byQuestion ? <><Users size={16} /> Student results</> : <><ChartColumn size={16} /> Question-wise performance</>}</button>}
    </div>
    {error && <p role="alert" className="text-danger">{error}</p>}
    {!attempted ? <div className={card + " text-center py-12 px-3"}><Inbox className="text-side mx-auto mb-2" /><strong>No submissions yet</strong>
      <p className="text-muted">{students ? "Results will appear here when students submit." : "No students in your learning groups are assigned to this assessment."}</p></div> :
      <div className="space-y-3" data-testid="assess-results">
        <p className="text-muted">Based on each student’s best submission.</p>
        {byQuestion ? data.performance.map(q => <section key={q.number} className={card + " p-4 space-y-2"}>
          <p className="font-semibold break-words">{q.number}. {q.title}</p>
          <p className="text-muted">{q.topic} · Correct answer {q.key}</p>
          <progress className="w-full accent-side" max={done} value={q.correct} />
          <p>{q.correct}/{done} correct ({Math.round(100 * q.correct / done)}%) · {done - q.correct - q.skipped} incorrect · {q.skipped} skipped</p>
        </section>) : data.students.filter(s => s.attempts).map(s => <section className={card + " p-4 space-y-2"} key={s.student_id} data-testid="result-row">
          <div className="flex justify-between flex-wrap gap-2"><div><strong>{s.name}</strong> · {s.batch}</div>
            <strong className="text-side">{s.result} · {s.score}{test ? " marks" : " cases"}</strong></div>
          <div className="text-muted">Submitted {date(s.submitted_at)} · Attempts {s.attempts}</div>
          {test ? <><p>Time taken {s.time_taken ?? "—"} s · Tab switches <span data-testid="result-tab-switches">{s.tab_switches ?? 0}</span> · Paused {s.paused_min ?? 0} min</p>
            <details><summary className="cursor-pointer text-side">Evaluation details</summary>
              {data.performance.map(q => <div className="py-2 border-t border-line break-words" key={q.number}>{q.number}. {q.title}
                <p className="text-muted">Selected {s.answers?.[q.number] || "—"} · Correct answer {q.key}</p></div>)}</details></> :
            <p>{s.language} · {s.runtime_ms ?? "—"} ms · {s.memory_mb ?? "—"} MB · Hints used {s.hints}</p>}
          {item.status === "published" ? <details>
            <summary className="cursor-pointer text-side">Feedback for {s.name}</summary>
            <form className="mt-2 space-y-2" onSubmit={async e => {
              e.preventDefault();
              const feedback = new FormData(e.currentTarget).get("feedback");
              save(true); report(""); notify("");
              try {
                await send(endpoint(item) + "/feedback/" + s.attempt_id, { feedback }, "PUT");
                notify(s.attempt_id);
              } catch (e) { report(failure(e)); } finally { save(false); }
            }}>
              <textarea className={field} name="feedback" aria-label={"Feedback for " + s.name} maxLength={2000} defaultValue={s.feedback ?? ""} />
              <button className={primary} disabled={saving}>Save feedback</button>
              {message === s.attempt_id && <span role="status" className="ml-3 text-success">Feedback saved</span>}
            </form></details> : <p>Feedback · {s.feedback || "None"}</p>}
        </section>)}
      </div>}
  </div>;
}
