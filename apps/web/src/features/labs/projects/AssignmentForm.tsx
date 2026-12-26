import { useEffect, useState } from "react";
import { Button, Field, Input, Select } from "@/components/ui";
import { available, machineImages, message, type Assignment, type Check, type Config } from "./model";
import { assignments, type Batch, type Member } from "./services";
import { upload } from "./storage";

const blankCheck: Check = { name: "", command: "", expected: "" };
const area = "p-2 rounded-tile border border-line w-full text-body";
const programOf = (b?: Batch) => b?.program ?? b?.track ?? "Independent practice";
const number = (v: FormDataEntryValue | null) => (v ? Number(v) : null);

/** Publish an assignment, or change one. Batch, lab and technology stay fixed after publishing: students have projects of that kind. */
export default function AssignmentForm({ task, batches, config, busy, save, cancel }: {
  task?: Assignment; batches: Batch[]; config: Config; busy: boolean; save: (work: () => Promise<unknown>, done: string) => void; cancel: () => void;
}) {
  const [batch, setBatch] = useState(task?.batch ?? "");
  const [labId, setLab] = useState(task?.lab ?? "");
  const [checks, setChecks] = useState<Check[]>((task?.checks ?? []).filter((c): c is Check => typeof c !== "string"));
  const [members, setMembers] = useState<Member[]>([]);
  const [chosen, setChosen] = useState<string[] | null>(task?.students ?? null);
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");
  const group = batches.find((b) => b.id === batch) ?? batches[0];
  const program = programOf(group);
  const labs = available(config, program);
  const lab = config.labs.find((l) => l.id === labId) ?? labs[0];
  const machine = !!lab && !!machineImages[lab.id];
  const some = chosen !== null;
  useEffect(() => {
    if (!some || !group) return;
    let live = true;
    assignments.members(group.id).then((rows) => live && setMembers(rows), (e) => live && setError(message(e)));
    return () => { live = false; };
  }, [some, group]);
  const change = (id: string) => { setBatch(id); setChosen(chosen && []); };
  const found = members.filter((m) => (m.name + " " + (m.register ?? "")).toLowerCase().includes(search.trim().toLowerCase()));
  return (
    <form
      className="p-5 space-y-4 bg-white rounded-card border border-line"
      aria-label={task ? "Edit assignment" : "New assignment"}
      onSubmit={(e) => {
        e.preventDefault();
        const fields = new FormData(e.currentTarget);
        const get = (k: string) => String(fields.get(k) ?? "").trim();
        if (chosen && !chosen.length) return setError("Choose at least one student, or the whole batch.");
        const [cpu, ram, minutes, gpu] = [number(fields.get("cpu")), number(fields.get("ram")), number(fields.get("minutes")), !fields.get("nogpu")];
        const limits = cpu || ram || minutes || !gpu ? { cpu, ram, minutes, gpu } : null;
        const edit = { title: get("title"), due: get("due"), difficulty: get("difficulty"), instructions: get("instructions"), criteria: get("criteria"), checks, students: chosen, limits };
        const picked = (fields.getAll("files") as File[]).filter((f) => f.name);
        save(async () => {
          const files = await upload(picked);
          if (task) return assignments.change(task.id, edit, files);
          return assignments.publish({ ...edit, batch: group.id, program, lab: lab.id, tech: get("tech"), runtime: machine ? "" : get("runtime"), mode: lab.modes.find((v) => v === get("mode")) }, files);
        }, task ? "Changes published. The students were told. Earlier versions are kept." : "Published to " + (chosen ? chosen.length + " students of " : "") + group.name + ". Students will see the assignment in Virtual Lab.");
      }}
    >
      <h2 className="text-heading font-semibold">{task ? "Edit " + task.title : "Practical assignment"}</h2>
      {error && <p role="alert" className="text-danger">{error}</p>}
      <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
        <Field label="Title"><Input required name="title" maxLength={100} defaultValue={task?.title} /></Field>
        {task ? (
          <p className="self-end pb-2 text-muted lg:col-span-2">{group.name} · {lab.name} · {task.tech}. These cannot change, because students already have projects of this kind.</p>
        ) : (
          <>
            <Field label="Training program">
              <Select className="w-full" value={program} onChange={(e) => change(batches.find((b) => programOf(b) === e.target.value)!.id)}>
                {[...new Set(batches.map(programOf))].map((t) => <option key={t}>{t}</option>)}
              </Select>
            </Field>
            <Field label="Assigned batch">
              <Select aria-label="Assigned batch" className="w-full" value={group.id} onChange={(e) => change(e.target.value)}>
                {batches.filter((b) => programOf(b) === program).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </Select>
            </Field>
            <Field label="Lab type">
              <Select className="w-full" value={lab?.id ?? ""} onChange={(e) => setLab(e.target.value)}>
                {labs.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
              </Select>
            </Field>
            <Field label="Workspace type"><Select name="mode" key={"mode-" + lab?.id}>{lab?.modes.map((m) => <option key={m}>{m}</option>)}</Select></Field>
            <Field label="Programming language"><Select name="tech" key={lab?.id} required>{lab?.tech.map((t) => <option key={t}>{t}</option>)}</Select></Field>
            <Field label="Required runtime">
              <Select name="runtime" disabled={machine}>
                <option value="">{machine ? "Own Ubuntu machine" : "Optional"}</option>
                {config.machines.filter((m) => !m.gpu || lab?.gpu).map((m) => <option key={m.name}>{m.name}</option>)}
              </Select>
            </Field>
          </>
        )}
        <Field label="Deadline"><Input name="due" type="date" required defaultValue={task?.due} /></Field>
        <Field label="Difficulty">
          <Select name="difficulty" defaultValue={task?.difficulty}><option>Beginner</option><option>Intermediate</option><option>Advanced</option></Select>
        </Field>
        <Field label="Starter code, notebooks & datasets" hint={task ? "Leave empty to keep the present files. New files replace them for students who have not started." : "5 MB including encoding"}>
          <input className="max-w-full" name="files" type="file" multiple />
        </Field>
      </div>
      <fieldset className="space-y-2">
        <legend className="font-semibold">Students</legend>
        <label className="mr-4 inline-flex items-center gap-2"><input type="radio" name="for" checked={!some} onChange={() => setChosen(null)} /> Whole batch</label>
        <label className="inline-flex items-center gap-2"><input type="radio" name="for" checked={some} onChange={() => setChosen([])} /> Selected students</label>
        {some && (
          <div className="rounded-tile border border-line p-3">
            <div className="flex items-center gap-3"><Input aria-label="Search students" placeholder="Name or register number" value={search} onChange={(e) => setSearch(e.target.value)} /><span role="status">{chosen.length} selected</span></div>
            <ul className="mt-2 grid max-h-48 gap-1 overflow-auto sm:grid-cols-2 lg:grid-cols-3">
              {found.map((m) => (
                <li key={m.id}><label className="flex items-center gap-2"><input type="checkbox" checked={chosen.includes(m.id)} onChange={(e) => setChosen(e.target.checked ? [...chosen, m.id] : chosen.filter((i) => i !== m.id))} /> {m.name} <span className="text-caption text-muted">{m.register}</span></label></li>
              ))}
            </ul>
          </div>
        )}
      </fieldset>
      <Field label="Instructions"><textarea maxLength={4000} className={area} name="instructions" required defaultValue={task?.instructions} /></Field>
      <Field label="Evaluation criteria"><textarea maxLength={2000} className={area} name="criteria" required defaultValue={task?.criteria} /></Field>
      <fieldset className="space-y-2">
        <legend className="font-semibold">Limits (optional)</legend>
        <p className="text-muted">Empty: the usual size of the lab. They apply when a student opens the workspace the next time.{machine && " This lab is a virtual machine of a fixed size, so only the time applies."}</p>
        <div className="grid items-end gap-3 sm:grid-cols-4">
          <Field label="Processors (vCPU)"><Input name="cpu" type="number" min={1} max={4} disabled={machine} defaultValue={task?.limits?.cpu ?? ""} /></Field>
          <Field label="Memory (GB)"><Input name="ram" type="number" min={1} max={8} disabled={machine} defaultValue={task?.limits?.ram ?? ""} /></Field>
          <Field label="Session length (minutes)"><Input name="minutes" type="number" min={10} max={480} defaultValue={task?.limits?.minutes ?? ""} /></Field>
          <label className="flex items-center gap-2 pb-2"><input type="checkbox" name="nogpu" defaultChecked={task?.limits ? !task.limits.gpu : false} /> No GPU for this work</label>
        </div>
      </fieldset>
      <fieldset className="space-y-2">
        <legend className="font-semibold">Automatic checks (optional)</legend>
        <p className="text-muted">
          Each command runs in the student’s open workspace, in /workspace, for up to 30 seconds. It passes when it exits
          with 0 and prints the expected text. Students see the names only. A student controls their own machine, so
          treat the results as a help for your review and not as proof.
        </p>
        {checks.map((c, i) => (
          <div key={i} className="grid gap-2 sm:grid-cols-[1fr_2fr_1fr_auto]">
            {([["name", "Check name", 100], ["command", "Command", 1000], ["expected", "Expected text", 500]] as const).map(([k, label, max]) => (
              <Input key={k} aria-label={label + " " + (i + 1)} placeholder={label} required={k !== "expected"} maxLength={max} value={c[k]}
                onChange={(e) => setChecks(checks.map((r, j) => (j === i ? { ...r, [k]: e.target.value } : r)))} />
            ))}
            <Button variant="ghost" onClick={() => setChecks(checks.filter((_, j) => j !== i))}>Remove</Button>
          </div>
        ))}
        <Button variant="secondary" disabled={checks.length >= 10} onClick={() => setChecks([...checks, blankCheck])}>Add check</Button>
      </fieldset>
      <div className="flex gap-2">
        <Button disabled={busy || !lab} type="submit">{task ? "Publish changes" : "Publish assignment"}</Button>
        {task && <Button variant="secondary" onClick={cancel}>Cancel</Button>}
      </div>
    </form>
  );
}
