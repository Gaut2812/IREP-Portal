"use client";

import { useEffect, useState } from "react";
import { Button, Card, Field, Input } from "@/components/ui";
import { ApiError, fetchApi } from "@/lib/api";

type Department = { id: string; code: string; name: string; track: string };
type Directory = { enabled: boolean; can_enable: boolean; departments: Department[] };

export function CollegeDirectory({ collegeId }: { collegeId: string }) {
  const [data, setData] = useState<Directory>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const path = `/admin/colleges/${encodeURIComponent(collegeId)}/directory`;

  useEffect(() => {
    let current = true;
    fetchApi<Directory>(path)
      .then((directory) => { if (current) setData(directory); })
      .catch(() => { if (current) setError("Unable to load the college directory."); });
    return () => { current = false; };
  }, [path]);

  async function save(endpoint: string, method: string, body: object) {
    setBusy(true);
    setError("");
    try {
      await fetchApi(endpoint, { method, body: JSON.stringify(body) });
      setData(await fetchApi<Directory>(path));
      return true;
    } catch (reason) {
      setError(reason instanceof ApiError ? reason.detail : "Unable to save the directory.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  return <Card className="space-y-3">
    <h2 className="font-semibold">Affiliation directory</h2>
    {error && <p role="alert" className="text-body text-danger">{error}</p>}
    {!data && !error && <p role="status" className="text-body">Loading departments…</p>}
    {data && <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p role="status" className="text-body">{data.enabled ? "Open for student registration" : "Closed for student registration"}</p>
        <Button variant="secondary" disabled={busy || (!data.enabled && (!data.can_enable || !data.departments.length))}
          onClick={() => void save(path, "PUT", { enabled: !data.enabled })}>
          {data.enabled ? "Close registration" : "Open registration"}
        </Button>
      </div>
      {data.departments.length > 0 ? <ul className="divide-y divide-line-soft">
        {data.departments.map((item) => <li key={item.id} className="py-2 text-body">
          <span className="font-semibold">{item.name}</span> · {item.code} · {item.track}
        </li>)}
      </ul> : <p className="text-body text-muted">Add a department to open registration.</p>}
      <form onSubmit={async (event) => {
        event.preventDefault();
        const form = event.currentTarget;
        if (await save(`${path}/departments`, "POST", Object.fromEntries(new FormData(form)))) form.reset();
      }}>
        <fieldset disabled={busy} className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_1fr_auto]">
          <Field label="Department name"><Input name="name" required minLength={2} maxLength={64} /></Field>
          <Field label="Department code"><Input name="code" required minLength={2} maxLength={32} /></Field>
          <Field label="Track"><Input name="track" required minLength={2} maxLength={64} /></Field>
          <Button type="submit">Add department</Button>
        </fieldset>
      </form>
    </>}
  </Card>;
}
