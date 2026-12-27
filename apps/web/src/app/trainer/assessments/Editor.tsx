import { useEffect, useState, type ReactNode } from "react";
import { ArrowLeft, ArrowRight, Eye, Plus, Save, Send, Trash2 } from "lucide-react";
import { Groups, Preview, SearchBox } from "./Controls";
import { type Assignment, type Bank, type Case, type Content, type Group, type Item, type Kind, type Question,
  base, card, endpoint, field, languages, levels, link, options, primary, secondary, send, toggle } from "./model";

const testSteps = ["Test information", "Questions", "Marks & duration", "Assignment", "Preview"];
const problemSteps = ["Basic information", "Test cases", "Execution settings", "Assignment", "Preview"];
const blankQuestion: Question = { question_text: "", topic: "", difficulty: null, section_name: "Quantitative", correct_option: "A",
  option_a: "", option_b: "", option_c: "", option_d: "", explanation: "" };
const sample = { name: "Sample", input_data: "", expected_output: "", is_hidden: false };
export const footer = "sticky bottom-0 flex flex-wrap items-center justify-end gap-2 px-4 sm:px-7 py-4 bg-surface border-t border-line";
export const pad = "space-y-5 p-4 sm:p-7";
const columns = "grid sm:grid-cols-2 gap-4";
function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block min-w-0 font-medium space-y-1.5"><span className="block">{label}</span>{children}</label>;
}
function Level({ value, set }: { value: string | null; set: (v: string) => void }) {
  return <Field label="Difficulty"><select className={field} value={value ?? ""} onChange={e => set(e.target.value)}>
    {value == null && <option value="">Unrated</option>}{levels.map(s => <option key={s}>{s}</option>)}</select></Field>;
}
function QuestionEditor({ questions, set, bank }: { questions: Question[]; set: (q: Question[]) => void; bank: Bank | null }) {
  const [query, search] = useState("");
  const library = bank?.tests.flatMap(t => t.library ?? []).filter(q =>
    (q.topic + " " + q.question_text).toLowerCase().includes(query.toLowerCase()));
  return <div className="space-y-4">
    <details className="rounded-tile bg-brand-soft p-3">
      <summary className="font-semibold text-side cursor-pointer">Choose from the IREP Question Bank</summary>
      <div className="mt-3"><SearchBox value={query} set={search} placeholder="Search questions" /></div>
      {!library?.length && <p className="py-2">{bank ? "No matching questions." : "Loading questions…"}</p>}
      {library?.map(q => <label key={q.id} className="flex items-baseline gap-2 py-2">
        <input type="checkbox" checked={questions.some(v => v.id === q.id)} onChange={e => {
          const existing = questions.length === 1 && questions[0] === blankQuestion ? [] : questions;
          set(e.target.checked ? [...existing, { ...q }] : existing.filter(v => v.id !== q.id));
        }} />{q.question_text}</label>)}
    </details>
    {questions.map((q, i) => {
      const change = (patch: Partial<Question>) => set(questions.map((v, j) => i === j ? { ...q, ...patch } : v));
      return <fieldset key={i} data-testid="t-question" className="min-w-0 space-y-3 border-t border-line pt-3">
        <div className="flex justify-between"><strong>Question {i + 1}</strong>
          <button className="text-danger" aria-label={"Remove question " + (i + 1)} onClick={() => set(questions.filter((_, j) => i !== j))}><Trash2 size={16} /></button></div>
        <Field label="Question text"><textarea className={field} maxLength={4000} data-testid="q-text" value={q.question_text} onChange={e => change({ question_text: e.target.value })} /></Field>
        <div className={columns}>{options.map(o => <Field label={"Option " + o.toUpperCase()} key={o}>
          <input className={field} data-testid={"q-opt-" + o} maxLength={255} value={q[`option_${o}`]} onChange={e => change({ ["option_" + o]: e.target.value })} />
        </Field>)}</div>
        <div className={columns}>
          <Field label="Correct answer"><select className={field} data-testid="q-correct" value={q.correct_option} onChange={e => change({ correct_option: e.target.value })}>
            {options.map(o => <option key={o}>{o.toUpperCase()}</option>)}</select></Field>
          <Level value={q.difficulty} set={v => change({ difficulty: v })} />
          <Field label="Question topic"><input className={field} maxLength={64} value={q.topic} onChange={e => change({ topic: e.target.value })} /></Field>
          <Field label="Section"><input className={field} maxLength={64} value={q.section_name} onChange={e => change({ section_name: e.target.value })} /></Field>
        </div>
        <Field label="Explanation"><textarea className={field} maxLength={4000} value={q.explanation ?? ""} onChange={e => change({ explanation: e.target.value })} /></Field>
      </fieldset>;
    })}
    <button className={link} onClick={() => set([...questions, blankQuestion])}><Plus size={16} /> Add question</button>
  </div>;
}

export function Editor({ kind, item, content, groups, bank, selected, busy, run, saved, error }: {
  kind: Kind; item?: Item; content: Content; groups: Group[]; bank: Bank | null; selected: Question[]; busy: boolean;
  run: (fn: () => Promise<void>) => void; saved: (item: Item, message: string) => Promise<void>; error: (s: string) => void;
}) {
  const test = kind === "test";
  const steps = test ? testSteps : problemSteps;
  const limited = item && (item.status !== "draft" || content.used);
  const [step, go] = useState(0);
  const [title, setTitle] = useState(item?.title ?? "");
  const [category, setCategory] = useState(item?.category ?? "Aptitude");
  const [minutes, setMinutes] = useState(item?.duration_min ?? 15);
  const [marks, setMarks] = useState(item?.marks_per_question ?? bank?.tests.find(t => t.library?.includes(selected[0]))?.marks_per_question ?? 1);
  const [questions, setQuestions] = useState<Question[]>([...(content.questions ?? []), ...selected].length ?
    [...(content.questions ?? []), ...selected] : [blankQuestion]);
  const [topic, setTopic] = useState(item?.topic ?? "");
  const [level, setLevel] = useState(item?.difficulty ?? "Easy");
  const [description, setDescription] = useState(content.statement ?? "");
  const [constraints, setConstraints] = useState(content.constraints ?? "");
  const [notes, setNotes] = useState(item?.trainer_notes ?? "");
  const [cases, setCases] = useState<Case[]>(content.cases?.length ? content.cases : [sample]);
  const [langs, setLangs] = useState(content.supported_languages ?? Object.keys(languages));
  const [starters, setStarters] = useState(content.starter_codes ?? {});
  const [time, setTime] = useState(content.time_limit_ms ?? 2000);
  const [memory, setMemory] = useState(content.memory_limit_mb ?? 256);
  const [assignment, assign] = useState<Assignment>({ batch_ids: item?.batch_ids ?? [], starts_at: item?.starts_at ?? null, due_at: item?.due_at ?? null });
  const stepsData = test ? {
    category: category.trim() || "General", duration_min: minutes, marks_per_question: marks,
    questions: questions.map(q => ({ ...q, topic: q.topic.trim() || "General", section_name: q.section_name.trim() || "General" })),
  } : {
    topic: topic.trim() || "General", difficulty: level, statement: description, constraints, trainer_notes: notes, cases,
    supported_languages: langs, starter_codes: Object.fromEntries(langs.map(k => [k, starters[k] ?? ""])),
    time_limit_ms: time, memory_limit_mb: memory,
  };
  const body = { title: title.trim(), ...assignment, ...stepsData };
  const [created, setCreated] = useState<Item>();
  useEffect(() => { document.querySelector("dialog")?.scrollTo(0, 0); }, [step]);
  const validate = (n: number) => {
    if (n === 0 && title.trim().length < 3) return "Add a title with at least three characters.";
    if (limited) return;
    if (!test) {
      if (n === 0 && description.trim().length < 10) return "Add a description of at least ten characters.";
      if (n === 1 && cases.some(c => !c.input_data || !c.expected_output)) return "Complete the input and output for every test case.";
      if (n === 2 && (!langs.length || !Number.isInteger(time) || !Number.isInteger(memory) || time < 500 || time > 10000 || memory < 16 || memory > 1024))
        return "Select at least one language and set valid time and memory limits.";
    } else {
      if (n === 1 && (!questions.length || questions.length > 100 || questions.some(q => q.question_text.trim().length < 5 || options.some(o => !q[`option_${o}`].trim()))))
        return "Include 1–100 questions, each with at least five characters and four answers.";
      if (n === 2 && (!Number.isInteger(minutes) || minutes < 5 || minutes > 180 || !Number.isInteger(marks) || marks < 1 || marks > 100))
        return "Set a duration of 5–180 minutes and 1–100 marks per question.";
    }
  };
  function next(target: number) {
    for (let i = 0; i < target; ++i) {
      const issue = validate(i);
      if (issue) { go(i); error(issue); return; }
    }
    error(""); go(target);
  }
  const submit = (publish: boolean) => run(async () => {
    for (let i = 0; i <= 3; ++i) {
      const issue = validate(i);
      if (issue) { go(i); throw Error(issue); }
    }
    if (publish && !assignment.batch_ids?.length) { go(3); throw Error("Select a learning group before publishing."); }
    const existing = item ?? created;
    const draft = existing ? await send(endpoint(existing), limited ? { title: title.trim(), trainer_notes: notes } : body, limited ? "PATCH" : "PUT")
      : await send(base + "/" + kind + "s", body);
    if (!existing) setCreated(draft);
    if (publish) {
      const live = await send(endpoint(draft) + "/publish", assignment);
      await saved(live, live.availability === "scheduled" ? "Assessment scheduled." : "Published successfully.");
    } else await saved(draft, limited ? "Changes saved." : "Draft saved.");
  });
  const note = <Field label="Trainer notes shown to students"><textarea className={field} data-testid="assess-notes" value={notes} maxLength={4000} onChange={e => setNotes(e.target.value)} /></Field>;
  return <div data-testid={test ? "test-form" : "problem-form"}>
    <div className={pad}>
      {!limited && <nav aria-label="Creation steps" className="grid grid-cols-5 gap-2">{steps.map((s, i) =>
        <button key={s} onClick={() => next(i)} aria-label={"Step " + (i + 1) + ", " + s} aria-current={step === i ? "step" : undefined}
          className={"text-left border-t-[3px] pt-2 text-xs font-semibold " + (step >= i ? "border-side text-side" : "border-line-strong text-muted")}>
          {i + 1}<span className="hidden sm:inline">. {s}</span></button>)}</nav>}
      <div className={card + " p-4 sm:p-6 space-y-4"}>
        <h3 className="text-base font-semibold">{limited ? "Edit details" : steps[step]}</h3>
        {step === 0 && <>
          {limited && <p className="text-muted">Grading content is locked while published or after an attempt. Duplicate this assessment to revise it.</p>}
          <Field label={test ? "Test title" : "Problem title"}><input className={field} data-testid={test ? "t-title" : "p-title"} maxLength={255} value={title} onChange={e => setTitle(e.target.value)} /></Field>
          {!limited && (test ? <Field label="Category"><input className={field} maxLength={128} value={category} onChange={e => setCategory(e.target.value)} /></Field> :
            <><div className={columns}><Field label="Topic"><input className={field} maxLength={64} value={topic} onChange={e => setTopic(e.target.value)} /></Field>
              <Level value={level} set={setLevel} /></div>
              <Field label="Description"><textarea className={field} rows={5} data-testid="p-statement" maxLength={20000} value={description} onChange={e => setDescription(e.target.value)} /></Field>
              <Field label="Constraints"><textarea className={field} maxLength={4000} value={constraints} onChange={e => setConstraints(e.target.value)} /></Field></>)}
          {!test && note}
        </>}
        {step === 1 && (test ? <QuestionEditor questions={questions} set={setQuestions} bank={bank} /> :
          <>{cases.map((c, i) => {
            const change = (patch: Partial<Case>) => setCases(cases.map((v, j) => i === j ? { ...c, ...patch } : v));
            return <fieldset key={i} className="space-y-3 border-t border-line pt-3">
              <div className="flex justify-between"><strong>{c.name}</strong>
                {c.is_hidden && <button aria-label="Remove hidden test case" onClick={() => setCases(cases.filter((_, j) => i !== j))}><Trash2 size={16} /></button>}</div>
              <div className={columns}>{(["input_data", "expected_output"] as const).map((key, k) => <Field key={key} label={(c.is_hidden ? "Hidden" : "Sample") + (k ? " output" : " input")}>
                <textarea className={field + " font-mono"} rows={3} data-testid={"p-" + (c.is_hidden ? "hidden" : "sample") + (k ? "-out" : "-in")} value={c[key]} maxLength={20000} onChange={e => change({ [key]: e.target.value })} />
              </Field>)}</div>
              {!c.is_hidden && <Field label="Explanation"><textarea className={field} maxLength={4000} value={c.explanation ?? ""} onChange={e => change({ explanation: e.target.value })} /></Field>}
            </fieldset>;
          })}<button className={link} disabled={cases.length >= 50} onClick={() => setCases([...cases, { ...sample, name: "Hidden case " + cases.length, is_hidden: true }])}><Plus size={16} /> Add hidden test case</button></>)}
        {step === 2 && (test ? <><div className={columns}>
          <Field label="Duration (minutes)"><input className={field} type="number" min={5} max={180} value={minutes || ""} onChange={e => setMinutes(+e.target.value)} /></Field>
          <Field label="Marks per question"><input className={field} type="number" min={1} max={100} value={marks || ""} onChange={e => setMarks(+e.target.value)} /></Field>
        </div><p>{questions.length} questions · <strong>{questions.length * marks} total marks</strong> · {item?.single_attempt === false ? "Retakes allowed" : "Single attempt"}</p>
          <p className="text-muted">Each correct answer earns the same number of marks. Incorrect and unanswered questions earn zero.</p></> :
          <><div className={columns}>
            <Field label="Time limit (500–10,000 ms)"><input className={field} type="number" value={time || ""} onChange={e => setTime(+e.target.value)} /></Field>
            <Field label="Memory limit (16–1,024 MB)"><input className={field} type="number" value={memory || ""} onChange={e => setMemory(+e.target.value)} /></Field>
          </div><strong className="block">Supported languages</strong>
          <div className="flex flex-wrap gap-4">{Object.entries(languages).map(([k, name]) => <label key={k} className="flex gap-2">
            <input type="checkbox" disabled={content.io_mode === "function"} checked={langs.includes(k)} onChange={() => setLangs(toggle(langs, k))} />{name}</label>)}</div>
          {langs.map(k => <Field key={k} label={languages[k] + " starter code"}><textarea placeholder="Use the standard template" rows={3} maxLength={20000} className={field + " font-mono"}
            value={starters[k] ?? ""} onChange={e => setStarters({ ...starters, [k]: e.target.value })} /></Field>)}</>)}
        {step === 3 && <Groups groups={groups} value={assignment} set={assign} />}
        {step === 4 && <><h4 className="font-semibold">{title}</h4><Preview item={{ ...item, ...body, kind, questions: questions.length }} content={stepsData} groups={groups} /></>}
      </div>
    </div>
    <div className={footer}>
      {step > 0 && <button className={secondary + " mr-auto"} onClick={() => next(step - 1)}><ArrowLeft size={15} /> Back</button>}
      <button disabled={busy} className={secondary} data-testid={test ? "t-save" : "p-save"} onClick={() => submit(false)}><Save size={15} />{limited || item ? "Save changes" : "Save as Draft"}</button>
      {!limited && (step < 4 ? <button className={primary} onClick={() => next(step + 1)}>{step === 3 ? <><Eye size={16} /> Preview</> : <>Next <ArrowRight size={15} /></>}</button> :
        <button disabled={busy} className={primary} data-testid="assess-publish" onClick={() => submit(true)}><Send size={15} />Publish</button>)}
    </div>
  </div>;
}
