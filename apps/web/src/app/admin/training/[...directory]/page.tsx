"use client";

import { Suspense, useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { notFound, useParams, useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, ChevronRight } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { RoleGuard } from "@/components/RoleGuard";
import { Button, Card, Field, Input, Select, buttonClass } from "@/components/ui";
import { ApiError, fetchApi } from "@/lib/api";
import { base, detailPath, Details, RecordCard, titles, type Entry, type Kind, type Named } from "./records";

type Options = { colleges: Named[]; programs: Named[]; batches: (Named & { program_id: string })[] };
type Page = { total: number; items: Entry[] };
const size = 20;
const link = "text-brand font-medium hover:underline";

function Load<T>({ path, children }: { path: string; children: (data: T) => ReactNode }) {
  const [result, setResult] = useState<{ data?: T; error?: string }>();
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    fetchApi<T>(path, { signal: controller.signal }).then(data => {
      if (!controller.signal.aborted) setResult({ data });
    }).catch(reason => {
      if (!controller.signal.aborted) setResult({ error: reason instanceof ApiError ? reason.detail : "Unable to load records." });
    });
    return () => controller.abort();
  }, [path, retry]);
  if (result?.error) return <Card><p role="alert" className="mb-3 text-danger">{result.error}</p>
    <Button variant="secondary" onClick={() => { setResult(undefined); setRetry(retry + 1); }}>Retry</Button></Card>;
  if (!result?.data) return <p role="status" className="text-body text-muted">Loading records…</p>;
  return children(result.data);
}

function Filters({ kind, options }: { kind: Kind; options?: Options }) {
  const params = useSearchParams();
  const router = useRouter();
  const [program, setProgram] = useState(params.get("program_id") ?? "");
  const [unassessed, setUnassessed] = useState(params.get("unassessed") === "true");
  const root = base + "/" + kind;
  return <Card>
    <form className="grid items-end gap-3 sm:grid-cols-2 xl:grid-cols-4" onSubmit={event => {
      event.preventDefault();
      const next = new URLSearchParams();
      new FormData(event.currentTarget).forEach((value, key) => {
        if (String(value).trim()) next.set(key, String(value).trim());
      });
      router.push(root + (next.size ? "?" + next : ""));
    }}>
      <Field label="Search" className={options ? "" : "sm:col-span-2"}>
        <Input type="search" name="search" defaultValue={params.get("search") ?? ""} maxLength={100}
          placeholder={{ students: "Name, email or register number", trainers: "Name, email or specialization",
            programs: "Program, track or description", batches: "Batch or program" }[kind]} />
      </Field>
      {options && <>
        <Field label="College"><Select className="w-full" name="college_id" defaultValue={params.get("college_id") ?? ""}>
          <option value="">All colleges</option>{options.colleges.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
        </Select></Field>
        <Field label="Training program"><Select className="w-full" name="program_id" value={program} onChange={e => setProgram(e.target.value)}>
          <option value="">All programs</option>{options.programs.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
        </Select></Field>
        <Field label="Batch"><Select key={program} className="w-full" name="batch_id" defaultValue={params.get("batch_id") ?? ""}>
          <option value="">All batches</option>{options.batches.filter(b => !program || b.program_id === program)
            .map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
        </Select></Field>
        {["min", "max"].map(bound => <Field key={bound} label={bound === "min" ? "Minimum readiness" : "Maximum readiness"}>
          <Input type="number" min={0} max={100} name={bound + "_score"} disabled={unassessed}
            defaultValue={params.get(bound + "_score") ?? ""} placeholder={bound === "min" ? "0" : "100"} />
        </Field>)}
        <label className="flex h-9 items-center gap-2 text-body">
          <input type="checkbox" name="unassessed" value="true" checked={unassessed} onChange={e => setUnassessed(e.target.checked)} />
          Not yet assessed
        </label>
      </>}
      <div className="flex h-9 items-center gap-4 text-body"><Button type="submit">Search</Button>
        <button type="button" className={link} onClick={event => {
          event.currentTarget.form?.reset();
          setProgram(""); setUnassessed(false); router.push(root);
        }}>Clear</button>
      </div>
    </form>
  </Card>;
}

function Listing({ kind, roster }: { kind: Kind; roster?: { kind: Exclude<Kind, "students">; id: string } }) {
  const params = useSearchParams();
  const pageKey = roster ? "roster" : "page";
  const page = Math.max(1, Number.parseInt(params.get(pageKey) ?? "1", 10) || 1);
  const offset = (page - 1) * size;
  const query = new URLSearchParams({ offset: String(offset), limit: String(size) });
  if (roster) {
    const key = { batches: "batch_id", trainers: "trainer_id", programs: "program_id" }[roster.kind];
    query.set(key, roster.id);
  } else {
    for (const key of ["search", "college_id", "program_id", "batch_id", "min_score", "max_score", "unassessed"]) {
      const value = params.get(key);
      if (value) query.set(key, value);
    }
  }
  function changePage(n: number) {
    const next = new URLSearchParams(params);
    next.set(pageKey, String(n));
    return "?" + next + (roster ? "#enrollment" : "");
  }
  const path = base + "/directory/" + kind + "?" + query;
  return <Load<Page> key={path} path={path}>{({ items, total }) => <>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="font-semibold">{roster ? "Enrolled students" : titles[kind]} ({total})</h2>
      <span className="text-label text-muted" role="status">{items.length ? (offset + 1) + "–" + (offset + items.length) + " of " + total : "No results"}</span>
    </div>
    {!items.length && <Card>{roster ? "No students enrolled." : "No records found. Try changing your search or filters."}</Card>}
    {items.map(row => <RecordCard key={row.id} kind={kind} row={row}
      href={detailPath(kind, row.id) + (!roster && params.size ? "?" + params : "")} />)}
    {(page > 1 || total > size) && <nav aria-label="Pagination" className="flex items-center justify-center gap-4 text-body">
      {page > 1 && <Link className={buttonClass("secondary")} href={changePage(page - 1)}>Previous</Link>}
      Page {page} of {Math.ceil(total / size)}
      {offset + size < total && <Link className={buttonClass("secondary")} href={changePage(page + 1)}>Next</Link>}
    </nav>}
  </>}</Load>;
}

function Directory({ kind, id }: { kind: Kind; id?: string }) {
  const params = useSearchParams();
  const back = new URLSearchParams(params);
  back.delete("roster");
  const list = base + "/" + kind + (back.size ? "?" + back : "");
  const path = base + "/directory/" + kind + "/" + encodeURIComponent(id ?? "");
  return <div className="max-w-6xl space-y-4">
    <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-2 text-body">
      <Link className={link} href="/admin">Administration</Link><ChevronRight size={14} aria-hidden />
      {id ? <><Link className={link} href={list}>{titles[kind]}</Link><ChevronRight size={14} aria-hidden />Details</> : titles[kind]}
    </nav>
    <div className="flex flex-wrap items-center justify-between gap-3 text-body">
      <Link className={link + " inline-flex items-center gap-2"} href={id ? list : "/admin"}>
        <ArrowLeft size={16} aria-hidden />Back to {id ? titles[kind] : "dashboard"}
      </Link>
      {!id && <Link className={buttonClass("secondary")} href={base}>Manage training</Link>}
    </div>
    {id ? <Load<Entry> key={path} path={path}>{row => <>
      <RecordCard kind={kind} row={row} />
      {(kind === "programs" || kind === "batches") && <Link className={buttonClass("secondary")}
        href={base + "?program=" + encodeURIComponent(row.program_id ?? row.id) + (kind === "batches" ? "&batch=" + encodeURIComponent(id) : "")}>
        {kind === "programs" ? "Manage program" : "Manage batch"}
      </Link>}
      <Details kind={kind} row={row} />
      {kind !== "students" && <section id="enrollment" className="scroll-mt-24 space-y-4">
        <Listing kind="students" roster={{ kind, id }} />
      </section>}
    </>}</Load> : <>
      {kind === "students" ? <Load<Options> path={base + "/directory-options"}>
        {options => <Filters key={params.toString()} kind={kind} options={options} />}
      </Load> : <Filters key={params.toString()} kind={kind} />}
      <Listing kind={kind} />
    </>}
  </div>;
}

export default function TrainingDirectory() {
  const { directory } = useParams<{ directory: string[] }>();
  const [kind, id] = directory;
  if (directory.length > 2 || !Object.hasOwn(titles, kind)) notFound();
  return <RoleGuard allowedRoles={["admin"]}>
    <AppShell pageTitle={titles[kind as Kind]}>
      <Suspense fallback={<p role="status">Loading directory…</p>}>
        <Directory kind={kind as Kind} id={id} />
      </Suspense>
    </AppShell>
  </RoleGuard>;
}
