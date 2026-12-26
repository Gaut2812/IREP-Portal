"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { AppShell } from "@/components/AppShell";
import { RoleGuard } from "@/components/RoleGuard";
import { Button, Card, Field, Input, Select } from "@/components/ui";
import { ApiError, fetchApi } from "@/lib/api";

type Dates = { start_date: string | null; end_date: string | null };
type Program = Dates & { id: string; name: string; track: string; description: string | null };
type Trainer = { id: string; name: string };
type Batch = Dates & { id: string; name: string; semester: number; academic_year: string;
  capacity: number; enrolled: number; active: boolean; trainers: Trainer[]; cohort_reference?: string | null; platform_group: boolean };
type ExistingGroup = { id: string; name: string; college: string };
type Student = { id: string; name: string; college: string; register_no: string;
  semester: number; batch_id: string | null; batch: string };

const base = "/admin/training";
const errorMessage = (error: unknown) => {
  if (!(error instanceof ApiError)) return "Unable to complete the request.";
  if (error.detail.includes("End date must be on or after start date")) return "End date must be on or after start date.";
  return error.detail;
};

function PlanningFields({ value, batch = false }: { value?: Dates & { description?: string | null }; batch?: boolean }) {
  return <>
    {!batch && <Field label="Description"><Input name="description" maxLength={4000} defaultValue={value?.description ?? ""} /></Field>}
    <Field label={batch ? "Batch start date" : "Program start date"}><Input name="start_date" type="date" defaultValue={value?.start_date ?? ""} /></Field>
    <Field label={batch ? "Expected completion date" : "Program end date"}><Input name="end_date" type="date" defaultValue={value?.end_date ?? ""} /></Field>
  </>;
}

function formValues(form: HTMLFormElement) {
  return Object.fromEntries(Array.from(new FormData(form), ([key, value]) => [key, value || null]));
}

function Training() {
  const [programs, setPrograms] = useState<Program[]>([]);
  const [trainers, setTrainers] = useState<Trainer[]>([]);
  const [programId, setProgramId] = useState("");
  const [batches, setBatches] = useState<Batch[]>([]);
  const [batchId, setBatchId] = useState("");
  const [students, setStudents] = useState<Student[]>();
  const [existing, setExisting] = useState<ExistingGroup[]>();
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const selectedBatch = batches.find((batch) => batch.id === batchId);
  const selectedProgram = programs.find((program) => program.id === programId);

  useEffect(() => {
    let current = true;
    Promise.all([fetchApi<{ programs: Program[] }>(`${base}/programs`),
      fetchApi<{ trainers: Trainer[] }>(`${base}/trainers`)])
      .then(async ([programData, trainerData]) => {
        if (!current) return;
        setPrograms(programData.programs);
        setTrainers(trainerData.trainers);
        const params = new URLSearchParams(window.location.search);
        const program = programData.programs.find((p) => p.id === params.get("program"));
        if (program) {
          setProgramId(program.id);
          await refreshBatches(program.id);
          if (current) setBatchId(params.get("batch") ?? "");
        }
      })
      .catch((reason) => { if (current) setError(errorMessage(reason)); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, []);

  async function run(work: () => Promise<void>) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await work();
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  }

  async function refreshBatches(id: string) {
    const data = await fetchApi<{ batches: Batch[] }>(`${base}/programs/${id}/batches`);
    setBatches(data.batches);
  }

  function createProgram(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const body = formValues(form);
    void run(async () => {
      const { id } = await fetchApi<{ id: string }>(`${base}/programs`, { method: "POST", body: JSON.stringify(body) });
      setPrograms((await fetchApi<{ programs: Program[] }>(`${base}/programs`)).programs);
      setProgramId(id);
      setBatchId("");
      setBatches([]);
      form.reset();
      setNotice("Program created.");
    });
  }

  function createBatch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const body = { ...formValues(form), semester: Number(fields.get("semester")),
      capacity: Number(fields.get("capacity")) };
    void run(async () => {
      const { id } = await fetchApi<{ id: string }>(`${base}/programs/${programId}/batches`,
        { method: "POST", body: JSON.stringify(body) });
      await refreshBatches(programId);
      setBatchId(id);
      form.reset();
      setNotice("Learning group created.");
    });
  }

  return <div className="max-w-6xl space-y-4">
    <nav aria-label="Training navigation" className="flex flex-wrap gap-4 text-body font-medium text-brand">
      <Link href="/admin">Administration</Link>
      <Link href="/admin/training/programs">Program directory</Link>
      <Link href="/admin/training/batches">Batch directory</Link>
    </nav>
    {error && <p role="alert" className="text-body text-danger">{error}</p>}
    {notice && <p role="status" className="text-body text-success">{notice}</p>}
    <Card>
      <h2 className="mb-3 font-semibold">Training programs</h2>
      <form onSubmit={createProgram}>
        <fieldset disabled={busy || loading} className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="Program name"><Input name="name" required minLength={2} maxLength={128} /></Field>
          <Field label="Training track"><Input name="track" required minLength={2} maxLength={64} /></Field>
          <PlanningFields />
          <Button type="submit">Create program</Button>
        </fieldset>
      </form>
      <div className="mt-4">
        <Field label="Manage program">
          <Select value={programId} disabled={busy || loading} onChange={(event) => {
            const id = event.target.value;
            setProgramId(id);
            setBatches([]);
            setBatchId("");
            setStudents(undefined);
            if (id) void run(() => refreshBatches(id));
          }}>
            <option value="">{loading ? "Loading programs…" : "Select a program"}</option>
            {programs.map((program) => <option key={program.id} value={program.id}>{program.name}</option>)}
          </Select>
        </Field>
      </div>
    </Card>
    {selectedProgram && <Card key={programId}>
      <details>
        <summary className="cursor-pointer font-semibold">Edit {selectedProgram.name}</summary>
        <form className="mt-3" onSubmit={(event) => {
          event.preventDefault();
          const body = formValues(event.currentTarget);
          void run(async () => {
            await fetchApi(`${base}/programs/${programId}/details`, { method: "PUT", body: JSON.stringify(body) });
            setPrograms((await fetchApi<{ programs: Program[] }>(`${base}/programs`)).programs);
            setNotice("Program details saved.");
          });
        }}>
          <fieldset disabled={busy} className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <PlanningFields value={selectedProgram} />
            <Button type="submit">Save program details</Button>
          </fieldset>
        </form>
      </details>
    </Card>}
    {programId && <Card>
      <h2 className="mb-3 font-semibold">Program learning groups</h2>
      <form onSubmit={createBatch}>
        <fieldset disabled={busy} className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="Learning group name" hint="Leave as IREP Learning Group to generate the next number automatically."><Input name="name" defaultValue="IREP Learning Group" required minLength={2} maxLength={128} /></Field>
          <Field label="Short name" hint="Keep IREP Learning Group for automatic naming."><Input name="short_name" defaultValue="IREP Learning Group" required minLength={2} maxLength={32} /></Field>
          <Field label="Semester"><Input name="semester" type="number" min={2} max={7} required /></Field>
          <Field label="Academic year" hint="Use the format 2026-27"><Input name="academic_year" required pattern="[0-9]{4}-[0-9]{2}" /></Field>
          <Field label="Capacity"><Input name="capacity" type="number" min={1} max={1000} required /></Field>
          <PlanningFields batch />
          <Button type="submit">Create learning group</Button>
        </fieldset>
      </form>
      <div className="mt-4">
        <Field label="Manage learning group"><Select value={batchId} disabled={busy} onChange={(event) => {
          setBatchId(event.target.value);
          setStudents(undefined);
        }}>
          <option value="">Select a learning group</option>
          {batches.map((batch) => <option key={batch.id} value={batch.id}>{batch.name}{batch.cohort_reference ? ` · ${batch.cohort_reference}` : ""} · {batch.enrolled}/{batch.capacity} seats</option>)}
        </Select></Field>
      </div>
      <details className="mt-4" onToggle={(event) => {
        if (event.currentTarget.open && !existing) void run(async () => {
          const result = await fetchApi<{ groups: ExistingGroup[] }>(`${base}/unlinked-learning-groups`);
          setExisting(result.groups);
        });
      }}>
        <summary className="cursor-pointer text-xs font-semibold text-brand">Link an existing learning group</summary>
        <form className="mt-3 flex flex-wrap items-end gap-3" onSubmit={(event) => {
          event.preventDefault();
          const form = event.currentTarget;
          const values = new FormData(form);
          const id = String(values.get("group"));
          const capacity = Number(values.get("capacity"));
          void run(async () => {
            await fetchApi(`${base}/programs/${programId}/existing-groups/${id}`, { method: "PUT", body: JSON.stringify({ capacity }) });
            setExisting((previous) => previous?.filter((group) => group.id !== id));
            await refreshBatches(programId);
            setBatchId(id);
            form.reset();
            setNotice("Learning group linked to the program.");
          });
        }}>
          <Field label="Existing learning group"><Select required name="group">
            <option value="">Select an existing learning group</option>
            {existing?.map((group) => <option key={group.id} value={group.id}>{group.name} · {group.college}</option>)}
          </Select></Field>
          <Field label="Existing group capacity"><Input name="capacity" type="number" min={1} max={1000} required /></Field>
          <Button type="submit" disabled={busy || !existing?.length}>Link group</Button>
        </form>
      </details>
    </Card>}
    {selectedBatch && <Card className="space-y-4">
      <div>
        <h2 className="font-semibold">{selectedBatch.name}</h2>
        {selectedBatch.cohort_reference && <p className="text-caption text-muted">{selectedBatch.cohort_reference}</p>}
        <p className="text-body text-muted">{selectedBatch.enrolled} of {selectedBatch.capacity} seats allocated · Semester {selectedBatch.semester}</p>
        <p className="text-body">{selectedBatch.trainers.length
          ? `Assigned trainers: ${selectedBatch.trainers.map((trainer) => trainer.name).join(", ")}`
          : "No active trainers assigned."}</p>
      </div>
      <details key={batchId}>
        <summary className="cursor-pointer font-medium">Edit batch dates</summary>
        <form className="mt-3" onSubmit={(event) => {
          event.preventDefault();
          const body = formValues(event.currentTarget);
          void run(async () => {
            await fetchApi(`${base}/batches/${batchId}/dates`, { method: "PUT", body: JSON.stringify(body) });
            await refreshBatches(programId);
            setNotice("Batch dates saved.");
          });
        }}>
          <fieldset disabled={busy} className="grid items-end gap-3 sm:grid-cols-3">
            <PlanningFields batch value={selectedBatch} />
            <Button type="submit">Save batch dates</Button>
          </fieldset>
        </form>
      </details>
      {selectedBatch.platform_group ? <>
      <form onSubmit={(event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const trainer = String(new FormData(form).get("trainer"));
        void run(async () => {
          await fetchApi(`${base}/batches/${batchId}/trainers/${trainer}`, { method: "PUT" });
          await refreshBatches(programId);
          form.reset();
          setNotice("Trainer assigned.");
        });
      }}>
        <fieldset disabled={busy || !selectedBatch.active} className="flex flex-wrap items-end gap-3">
          <Field label="Trainer"><Select name="trainer" aria-label="Trainer" required defaultValue="">
            <option value="">Select a trainer</option>
            {trainers.filter((trainer) => !selectedBatch.trainers.some((assigned) => assigned.id === trainer.id))
              .map((trainer) => <option key={trainer.id} value={trainer.id}>{trainer.name}</option>)}
          </Select></Field>
          <Button type="submit">Assign trainer</Button>
        </fieldset>
      </form>
      <Link href="/admin/student-applications" className="text-body font-semibold text-brand hover:underline">
        Verify and allocate new applicants
      </Link>
      <form onSubmit={(event) => {
        event.preventDefault();
        const search = String(new FormData(event.currentTarget).get("search") ?? "").trim();
        setStudents(undefined);
        void run(async () => {
          setStudents((await fetchApi<{ students: Student[] }>(`${base}/students?search=${encodeURIComponent(search)}`)).students);
        });
      }}>
        <fieldset disabled={busy || !selectedBatch.active} className="flex flex-wrap items-end gap-3">
          <Field label="Find an existing student"><Input name="search" minLength={2} maxLength={100} required placeholder="Name or register number" /></Field>
          <Button type="submit" variant="secondary">Search</Button>
        </fieldset>
      </form>
      {students?.length === 0 && <p className="text-body text-muted">No students match this search.</p>}
      {students?.map((student) => <div key={student.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-2 text-body">
        <div><p className="font-medium">{student.name} · {student.register_no}</p>
          <p className="text-muted">{student.college} · Semester {student.semester}{student.batch ? ` · ${student.batch}` : ""}</p></div>
        {student.batch_id === batchId ? <span>Allocated</span> : <Button
          disabled={busy || !selectedBatch.trainers.length || selectedBatch.enrolled >= selectedBatch.capacity ||
            student.semester !== selectedBatch.semester}
          onClick={() => {
            if (student.batch_id && !window.confirm(`Move ${student.name} to ${selectedBatch.name}?`)) return;
            void run(async () => {
              await fetchApi(`${base}/batches/${batchId}/students/${student.id}`, { method: "PUT" });
              await refreshBatches(programId);
              setStudents((rows) => rows?.map((row) => row.id === student.id
                ? { ...row, batch_id: batchId, batch: selectedBatch.name } : row));
              setNotice("Student allocated.");
            });
          }}>Allocate</Button>}
      </div>)}
      </> : <p className="text-body text-muted">Manage the trainers and enrollment for this group in its college structure.</p>}
    </Card>}
  </div>;
}

export default function TrainingAdministration() {
  return <RoleGuard allowedRoles={["admin"]}>
    <AppShell pageTitle="Programs and learning groups"><Training /></AppShell>
  </RoleGuard>;
}
