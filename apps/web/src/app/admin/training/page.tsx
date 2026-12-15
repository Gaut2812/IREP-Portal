"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { AppShell } from "@/components/AppShell";
import { RoleGuard } from "@/components/RoleGuard";
import { Button, Card, Field, Input, Select } from "@/components/ui";
import { ApiError, fetchApi } from "@/lib/api";

type Program = { id: string; name: string; track: string };
type Trainer = { id: string; name: string };
type Batch = { id: string; name: string; semester: number; academic_year: string;
  capacity: number; enrolled: number; active: boolean; trainers: Trainer[] };
type Student = { id: string; name: string; college: string; register_no: string;
  semester: number; batch_id: string | null; batch: string };

const base = "/admin/training";
const errorMessage = (error: unknown) => error instanceof ApiError ? error.detail : "Unable to complete the request.";

function Training() {
  const [programs, setPrograms] = useState<Program[]>([]);
  const [legacy, setLegacy] = useState<{legacy_batches:number;legacy_students:number}|null>(null);
  const [trainers, setTrainers] = useState<Trainer[]>([]);
  const [programId, setProgramId] = useState("");
  const [batches, setBatches] = useState<Batch[]>([]);
  const [batchId, setBatchId] = useState("");
  const [students, setStudents] = useState<Student[]>();
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const selectedBatch = batches.find((batch) => batch.id === batchId);

  useEffect(() => {
    let current = true;
    Promise.all([fetchApi<{ programs: Program[] }>(`${base}/programs`),
      fetchApi<{ trainers: Trainer[] }>(`${base}/trainers`), fetchApi<{legacy_batches:number;legacy_students:number}>(`${base}/overview`)])
      .then(([programData, trainerData, overview]) => {
        if (!current) return;
        setPrograms(programData.programs);
        setTrainers(trainerData.trainers);
        setLegacy(overview);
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
    const body = Object.fromEntries(new FormData(form));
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
    const body = { ...Object.fromEntries(fields), semester: Number(fields.get("semester")),
      capacity: Number(fields.get("capacity")) };
    void run(async () => {
      const { id } = await fetchApi<{ id: string }>(`${base}/programs/${programId}/batches`,
        { method: "POST", body: JSON.stringify(body) });
      await refreshBatches(programId);
      setBatchId(id);
      form.reset();
      setNotice("Batch created.");
    });
  }

  return <div className="max-w-6xl space-y-4">
    {error && <p role="alert" className="text-body text-danger">{error}</p>}
    {notice && <p role="status" className="text-body text-success">{notice}</p>}
    <Card>
      <h2 className="mb-3 font-semibold">Training programs</h2>
      <p className="mb-3 text-body text-muted">Training is organized by the learner’s chosen program, not academic department. Create a program and named batches, assign trainers, then allocate learners from any eligible college.</p>
      {legacy&&legacy.legacy_students>0&&<p className="mb-3 text-body text-warning">{legacy.legacy_students} active learners in older department-based batches need confirmed program allocation. Their existing learning records remain intact.</p>}
      <form onSubmit={createProgram}>
        <fieldset disabled={busy || loading} className="grid items-end gap-3 sm:grid-cols-[1fr_1fr_auto]">
          <Field label="Program name"><Input name="name" required minLength={2} maxLength={128} /></Field>
          <Field label="Training track"><Input name="track" required minLength={2} maxLength={64} /></Field>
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
    {programId && <Card>
      <h2 className="mb-3 font-semibold">Program batches</h2>
      <form onSubmit={createBatch}>
        <fieldset disabled={busy} className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="Batch name"><Input name="name" required minLength={2} maxLength={128} /></Field>
          <Field label="Short name"><Input name="short_name" required minLength={2} maxLength={32} /></Field>
          <Field label="Semester"><Input name="semester" type="number" min={2} max={7} required /></Field>
          <Field label="Academic year" hint="Use the format 2026-27"><Input name="academic_year" required pattern="[0-9]{4}-[0-9]{2}" /></Field>
          <Field label="Capacity"><Input name="capacity" type="number" min={1} max={1000} required /></Field>
          <Button type="submit">Create batch</Button>
        </fieldset>
      </form>
      <div className="mt-4">
        <Field label="Manage batch"><Select value={batchId} disabled={busy} onChange={(event) => {
          setBatchId(event.target.value);
          setStudents(undefined);
        }}>
          <option value="">Select a batch</option>
          {batches.map((batch) => <option key={batch.id} value={batch.id}>{batch.name} · {batch.enrolled}/{batch.capacity} seats</option>)}
        </Select></Field>
      </div>
    </Card>}
    {selectedBatch && <Card className="space-y-4">
      <div>
        <h2 className="font-semibold">{selectedBatch.name}</h2>
        <p className="text-body text-muted">{selectedBatch.enrolled} of {selectedBatch.capacity} seats allocated · Semester {selectedBatch.semester}</p>
        <p className="text-body">{selectedBatch.trainers.length
          ? `Assigned trainers: ${selectedBatch.trainers.map((trainer) => trainer.name).join(", ")}`
          : "No active trainers assigned."}</p>
      </div>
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
              setLegacy(await fetchApi<{legacy_batches:number;legacy_students:number}>(`${base}/overview`));
              setStudents((rows) => rows?.map((row) => row.id === student.id
                ? { ...row, batch_id: batchId, batch: selectedBatch.name } : row));
              setNotice("Student allocated.");
            });
          }}>Allocate</Button>}
      </div>)}
    </Card>}
  </div>;
}

export default function TrainingAdministration() {
  return <RoleGuard allowedRoles={["admin"]}>
    <AppShell pageTitle="Programs and batches"><Training /></AppShell>
  </RoleGuard>;
}
