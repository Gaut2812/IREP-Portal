import { useEffect, useRef, useState } from "react";
import { Button, Field, Input, Select } from "@/components/ui";
import LabDialog from "../components/common/LabDialog";
import {
  id,
  machineImages,
  message,
  samples,
  starter,
  VM,
  type Assignment,
  type Entry,
  type Environment,
  type Lab,
  type Project,
} from "./model";
import { assignments, starterFiles, suggest, type Context } from "./services";
import { decodeFiles, limits, upload, MB } from "./storage";

import { discover, isGpu, profile, label, lightweight, queueReason, runtimeBlock, type Discovery } from "./workspaces";
const steps = [
  "Project details",
  "Development environment",
  "Technology",
  "Runtime",
  "Project template",
  "Review and create",
];
/** What the environment behind a technology contains, so that nobody has to try an import first. */
const contents: Record<string, string> = {
  torch: "PyTorch, torchvision, Transformers, scikit-learn, pandas and Matplotlib. The only choice that can use the GPU.",
  tensorflow: "TensorFlow with Keras, scikit-learn, pandas and Matplotlib. Without PyTorch.",
  notebook: "scikit-learn, pandas, NumPy, SciPy and Matplotlib. Without PyTorch and TensorFlow, so it starts quickly.",
  python: "Python 3.11 with Flask, FastAPI and pytest. Install more with pip.",
  web: "Node.js 22 with Vite, React, Next.js and Express, and Python 3.11.",
  java: "OpenJDK 17 and Maven.", cpp: "GCC, G++, CMake, GDB and clangd.", database: "PostgreSQL, MariaDB and SQLite.",
};
export default function Create({
  ctx,
  updateHost,
  lab: initial,
  task,
  importing,
  onClose,
  onCreate,
}: {
  ctx: Context;
  updateHost: (result: Discovery) => void;
  lab?: Lab;
  task?: Assignment;
  importing?: boolean;
  onClose: () => void;
  onCreate: (p: Project) => Promise<void>;
}) {
  const [lab, setLab] = useState(initial ?? ctx.labs[0]);
  const [name, setName] = useState(task?.title ?? "");
  const [description, setDescription] = useState(task?.instructions ?? "");
  const [category, setCategory] = useState(task ? "Assignment" : "Practice");
  const [mode, setMode] = useState<Environment>(task?.mode ?? lab?.modes[0]);
  const [tech, setTech] = useState(task?.tech ?? (lab && suggest(ctx, lab).tech));
  const usual = (l?: Lab) => (ctx.demo || !l ? "" : suggest(ctx, l).runtime);
  const [runtime, setRuntime] = useState(
    !ctx.demo && lab && machineImages[lab.id] ? VM : task?.runtime || usual(lab),
  );
  const [template, setTemplate] = useState(
    task ? "Trainer-provided template" : importing ? "Upload existing files" : "Starter template",
  );
  const [files, setFiles] = useState<Entry[]>([]);
  const [step, setStep] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const lock = useRef(false);
  const { policy, machines } = ctx.config;
  const [refresh, setRefresh] = useState(0);
  const [completed, setCompleted] = useState(-1);
  useEffect(() => {
    if (ctx.demo) return;
    let current = true;
    void discover().then((result) => {
      if (current) {
        updateHost(result);
        setCompleted(refresh);
      }
    });
    return () => { current = false; };
  }, [ctx.demo, refresh, updateHost]);
  const loading = !ctx.demo && completed !== refresh;
  const host = loading ? null : ctx.host;
  const image = profile(tech, lab?.id, mode);
  const blocked = host ? runtimeBlock(host, image, runtime, lightweight(mode)) : ctx.discoveryError;
  const needsRuntime = !ctx.demo && !lightweight(mode);
  const size = host?.sizes?.[image];
  const machine = machines.find((m) => m.name === runtime);
  function choose(l: Lab) {
    setLab(l);
    setMode(l.modes[0]);
    setTech(suggest(ctx, l).tech);
    setRuntime(usual(l));
    if (!importing) setTemplate("Starter template");
  }
  async function importFiles(input: FileList) {
    setBusy(true);
    setError("");
    setFiles([]);
    try {
      const first = input[0];
      if (!first) return;
      if (first.name.toLowerCase().endsWith(".irep")) {
        if (input.length !== 1 || first.size > 145 * MB)
          throw new Error("Choose one project archive under 145 MB.");
        const data = await first.text().then(JSON.parse).catch(() => {
          throw new Error(first.name + " is damaged, or it is not a project archive of the Virtual Labs.");
        });
        const match = ctx.labs.find((l) => l.id === data?.lab);
        if (!match || data.version !== 1 || typeof data.name !== "string")
          throw new Error("Unsupported archive or unavailable lab.");
        const entries = decodeFiles(data.files);
        choose(match);
        setName(data.name.slice(0, 100));
        setDescription(String(data.description ?? "").slice(0, 4000));
        if (match.tech.includes(data.tech)) setTech(data.tech);
        if (match.modes.includes(data.mode)) setMode(data.mode);
        setFiles(entries);
      } else {
        const entries = await upload(input, setProgress);
        setFiles(entries);
        if (!name) setName(first.name.replace(/\.[^.]+$/, "").slice(0, 100));
        if (entries.some((e) => e.path.endsWith(".ipynb"))) {
          const notebook = ctx.labs.find((l) => l.modes.includes("Notebook"));
          if (notebook) {
            choose(notebook);
            setMode("Notebook");
          }
        }
      }
      setTemplate("Upload existing files");
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  async function next() {
    if (lock.current || busy) return;
    setError("");
    if (!name.trim() || name.trim().length > 100) return setError("Enter a project name of 1–100 characters.");
    if (step === 4 && template === "Upload existing files" && !files.length)
      return setError("Choose files to upload.");
    if (step === 3 && needsRuntime && (!host || blocked)) return;
    if (step === 2 && !ctx.demo) setRefresh((n) => n + 1);
    if (step < 5) {
      setStep(step + 1);
      return;
    }
    lock.current = true;
    setBusy(true);
    try {
      const p: Project = {
        id: id(),
        name: name.trim(),
        description,
        category,
        program: ctx.program,
        batch: ctx.batch,
        lab,
        mode,
        tech,
        runtime,
        opened: Date.now(),
        updated: Date.now(),
        status: "Draft",
        bytes: 0,
        assignment: task?.id,
        team: category === "Team project" ? (ctx.team ?? undefined) : undefined,
        files: [],
      };
      const provided = task && !task.sample ? await assignments.start(task.id) : [];
      p.files =
        template === "Upload existing files"
          ? files
          : provided.length
            ? provided
            : template === "Starter template" && !task && !ctx.demo
              ? await starterFiles(p)
              : starter(
                  p,
                  template === "Blank project",
                  template === "Starter template" || task ? p.name : template,
                );
      await onCreate(p);
    } catch (e) {
      lock.current = false;
      setBusy(false);
      setError(message(e));
    }
  }
  const picker = (
    <Field label="Project archive (.irep) or files" hint={limits}>
      <Input
        type="file"
        multiple
        disabled={busy}
        onChange={(e) => e.target.files && void importFiles(e.target.files)}
      />
      {busy && <progress value={progress} max={100} />}
      {files.length > 0 && <span>{files.length} files ready</span>}
    </Field>
  );
  if (!lab)
    return (
      <LabDialog title="No available labs" onClose={onClose}>
        Contact your trainer to check your program.
      </LabDialog>
    );
  return (
    <LabDialog
      title={steps[step]}
      eyebrow={(importing ? "Import project" : "Create project") + " · Step " + (step + 1) + " of 6"}
      onClose={onClose}
      actions={
        <>
          {step > 0 && (
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => {
                setStep(step - 1);
                setError("");
              }}
            >
              Back
            </Button>
          )}
          <Button disabled={busy || (step === 3 && needsRuntime && (!host || !!blocked))} onClick={next}>
            {step === 5 ? "Create & open" : "Next"}
          </Button>
        </>
      }
    >
      <div className="h-1 bg-line rounded-full mb-4">
        <div className="h-full bg-brand rounded-full" style={{ width: ((step + 1) * 100) / 6 + "%" }} />
      </div>
      <div className="grid gap-3 max-h-[54dvh] overflow-auto p-1">
        {step === 0 && (
          <>
            {importing && picker}
            <Field label="Project name">
              <Input
                data-autofocus
                maxLength={100}
                placeholder="Name your project"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </Field>
            <Field label="Description">
              <textarea
                maxLength={4000}
                rows={2}
                className="block w-full border border-line rounded-tile p-2"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </Field>
            <Field label="Training program & assigned batch">
              <Select disabled className="w-full">
                <option>
                  {ctx.program} · {ctx.batch}
                </option>
              </Select>
            </Field>
            <Field label="Project category">
              <Select disabled={!!task} value={category} onChange={(e) => setCategory(e.target.value)}>
                {(task ? ["Assignment"] : ["Practice", "Capstone", ...(ctx.team ? ["Team project"] : [])]).map(
                  (v) => (
                    <option key={v}>{v}</option>
                  ),
                )}
              </Select>
            </Field>
            <Field label="Lab type">
              <Select
                className="w-full"
                value={lab.id}
                disabled={!!task}
                onChange={(e) => choose(ctx.labs.find((l) => l.id === e.target.value)!)}
              >
                {ctx.labs.map((l) => (
                  <option value={l.id} key={l.id}>
                    {l.name}
                  </option>
                ))}
              </Select>
            </Field>
          </>
        )}
        {step === 1 &&
          lab.modes.map((v) => (
            <Button
              key={v}
              disabled={!!task?.mode}
              variant={mode === v ? "primary" : "secondary"}
              onClick={() => {
                setMode(v);
                if (!task && !importing) setTemplate("Starter template");
              }}
            >
              {ctx.demo ? v : label(v)}
            </Button>
          ))}
        {step === 2 &&
          lab.tech.map((v) => (
            <Button
              key={v}
              disabled={!!task}
              variant={tech === v ? "primary" : "secondary"}
              onClick={() => {
                setTech(v);
                if (isGpu(runtime) && profile(v, lab.id, mode) !== "torch") setRuntime(usual(lab));
              }}
            >
              {v}
            </Button>
          ))}
        {step === 2 && !ctx.demo && <p className="text-muted">{contents[image]}</p>}
        {step === 3 &&
          !ctx.demo &&
          (
            <>
              {lightweight(mode) && <p>Monaco editor · CPU required only when running code.</p>}
              <div role="status" aria-busy={loading}>
                {loading ? "Checking runtime availability…" : host ? (
                  <>
                    <p>Manager online · {host.gpu ? (host.gpuName ?? "GPU ready") : "GPU unavailable"} ·{" "}
                      {Math.floor(host.remaining / 60)} CPU minutes left</p>
                    <p>Installed profiles · {host.profiles.join(", ") || "None"}</p>
                  </>
                ) : <p>Image availability unknown.</p>}
              </div>
              {!loading && blocked && <p role="alert">{blocked}</p>}
              {needsRuntime && host && host.profiles.includes(image) &&
                Object.entries(host.machines)
                  .filter(([name]) => (name === VM) === !!machineImages[lab.id] && (!isGpu(name) || (lab.gpu && image === "torch")))
                  .map(([name, usualSize]) => [name, name === VM && size ? [size.cpu, size.ram] : usualSize] as const)
                  .map(([name, [cpu, ram]]) => (
                  <Button
                    key={name}
                    disabled={(!!task?.runtime && name !== VM) || !!runtimeBlock(host, image, name)}
                    variant={name === runtime ? "primary" : "secondary"}
                    onClick={() => setRuntime(name)}
                  >
                    {name} · {cpu} vCPU · {ram} GB RAM ·{" "}
                    {runtimeBlock(host, image, name) ? "Unavailable" : queueReason(host, image, name) ? "Queue" : "Available now"}
                  </Button>
                ))}
              {needsRuntime && host && !blocked && queueReason(host, image, runtime) && (
                <p>{queueReason(host, image, runtime)} You can create the project now. The workspace waits in a queue and starts by itself.</p>
              )}
              {lab.gpu && host?.gpu && image !== "torch" && (
                <p className="text-muted">The GPU needs the technology PyTorch. {tech} runs on the processor here.</p>
              )}
              {runtime === VM && (
                <p className="text-muted">
                  Your own Ubuntu machine with administrator rights. It starts in about 15 to 45 seconds.
                </p>
              )}
              <Button variant="secondary" disabled={loading} onClick={() => setRefresh((n) => n + 1)}>
                {host || loading ? "Refresh runtime availability" : "Retry connection"}
              </Button>
            </>
          )}
        {step === 3 && ctx.demo && (
          <>
            <p>
              Simulation · {policy.storage} MB storage · Connect inside the workspace. Editing offline uses no
              compute time.
            </p>
            <Button
              variant={!runtime ? "primary" : "secondary"}
              disabled={!!task?.runtime}
              onClick={() => setRuntime("")}
            >
              Start without runtime
            </Button>
            {machines
              .filter((m) => !m.gpu || lab.gpu)
              .map((m) => (
                <button
                  key={m.name}
                  disabled={!!task?.runtime || !m.seats}
                  className={
                    "text-left p-3 border rounded-tile " +
                    (m.name === runtime ? "border-brand bg-brand-soft" : "border-line")
                  }
                  onClick={() => setRuntime(m.name)}
                >
                  <strong>{m.name}</strong> · {!m.seats ? "Unavailable" : m.gpu ? "Queue" : "Available"}
                  <br />
                  {m.cpu} vCPU · {m.ram} GB RAM {m.gpu && " · " + m.gpu + " " + m.memory + " GB"} ·{" "}
                  {Math.max(
                    0,
                    Math.ceil(m.gpu ? policy.gpu - ctx.usage.gpu / 60 : policy.cpu - ctx.usage.cpu / 60),
                  )}{" "}
                  min left
                </button>
              ))}
          </>
        )}
        {step === 4 && (
          <>
            {(task
              ? ["Trainer-provided template"]
              : [
                  "Blank project",
                  "Starter template",
                  "Upload existing files",
                  ...(mode === "Notebook"
                    ? samples
                        .map((s) => s[0])
                        .filter((_, i) => ["ai", "ml", "gen", "deep", "data", "analytics"].includes(samples[i][1]))
                    : []),
                ]
            ).map((v) => (
              <Button variant={template === v ? "primary" : "secondary"} key={v} onClick={() => setTemplate(v)}>
                {v}
              </Button>
            ))}
            {template === "Upload existing files" && picker}
            {!task && <p className="text-caption">Open a trainer assignment to use its template.</p>}
          </>
        )}
        {step === 5 && (
          <>
            <h3 className="font-semibold break-words">{name}</h3>
            <p>{description}</p>
            <p>
              {ctx.program} · {ctx.batch} · {category}
            </p>
            <p>
              {lab.name} · {mode} · {tech}
            </p>
            <p>
              {ctx.demo ? machine?.name ?? "Offline" : lightweight(mode) ? "Monaco" : runtime} · {template}
            </p>
            <p className="text-muted">
              {ctx.demo || lightweight(mode)
                ? "Draft saved on this device."
                : "Project files are kept in your private workspace storage on the IREP server."}
            </p>
          </>
        )}
      </div>
      {error && (
        <p className="text-danger mt-2" role="alert">
          {error}
        </p>
      )}
    </LabDialog>
  );
}
