import { useState } from "react";
import { bytes, ext, pretty, type Project } from "./model";
import { databases, duration, online } from "./runtime";
import { checkBook } from "./storage";
import { DataTable } from "./DataView";
import type { Engine } from "./useRuntime";
import s from "./studio.module.css";

export function Panels({
  panel,
  p,
  engine,
  open,
  database,
  choose,
  active,
}: {
  panel: string;
  p: Project;
  engine: Engine;
  open: (path: string) => void;
  database: string;
  choose: (v: string) => void;
  active: string;
}) {
  const [prompt, setPrompt] = useState("");
  const [model, setModel] = useState("Small");
  const [temperature, setTemp] = useState("0.7");
  const { session, m, metrics, policy } = engine;
  const nb = p.files.find((f) => f.path === active && ext(f.path) === "ipynb");
  if (panel === "Resources")
    return (
      <div className="space-y-3">
        <p>
          {m?.name || "No runtime selected"} · {session.phase}
        </p>
        {m && (
          <p>
            {m.cpu} vCPU · {m.ram} GB RAM · {m.gpu || "No GPU"}
          </p>
        )}
        {(
          [
            ["CPU", metrics.cpu, 100, "%"],
            ["RAM", metrics.ram, m?.ram ?? 0, "GB"],
            ["GPU", metrics.gpu, 100, "%"],
            ["VRAM", metrics.memory, m?.memory ?? 0, "GB"],
          ] as const
        ).map(([label, n, total, unit]) => (
          <div key={label}>
            {label} · {+n.toFixed(1)} / {total} {unit}
            <progress className="w-full" value={n} max={total || 1} />
          </div>
        ))}
        <p>Local storage · {pretty(bytes(p.files))}</p>
        <p>Session · {duration(session.elapsed)}</p>
        {session.position > 0 && (
          <p>
            Queue #{session.position} · about {session.position * 2}s
          </p>
        )}
        {(["gpu", "cpu"] as const).map((k) => (
          <div key={k} className="font-mono text-caption">
            <b>
              {k.toUpperCase()} · {policy.period}
            </b>
            <p>Allocated {duration(policy[k] * 60)}</p>
            <p>Used {duration(session.usage[k])}</p>
            <p>Remaining {duration(policy[k] * 60 - session.usage[k])}</p>
          </div>
        ))}
        <button disabled={engine.requested} className={s.tool + " border"} onClick={engine.request}>
          {engine.requested ? "Request saved locally" : "Request extra GPU time"}
        </button>
        <p>Simulation only · requests stay on this device.</p>
      </div>
    );
  if (panel === "Database")
    return (
      <div className="space-y-3">
        <p>Demo databases · public</p>
        {Object.entries(databases).map(([name, rows]) => (
          <details key={name} open={database === name}>
            <summary className="cursor-pointer">{name}</summary>
            <p>Tables / {name}</p>
            {rows[0].map((column, i) => (
              <div key={column}>
                ↳ {column} · {Number.isFinite(+rows[1][i]) ? "INTEGER" : "TEXT"}
              </div>
            ))}
            <p>Views / {name}_summary</p>
            <button className={s.tool} onClick={() => choose(name)}>
              Use database
            </button>
            <DataTable rows={rows} />
          </details>
        ))}
      </div>
    );
  if (panel === "Prompts")
    return (
      <div className="space-y-3">
        <label>
          Demo model{" "}
          <select className={s.field} value={model} onChange={(e) => setModel(e.target.value)}>
            <option>Small</option>
            <option>Large</option>
          </select>
        </label>
        <label>
          Temperature {temperature}
          <input
            type="range"
            min="0"
            max="2"
            step="0.1"
            value={temperature}
            onChange={(e) => setTemp(e.target.value)}
          />
        </label>
        <textarea
          className={s.field + " w-full"}
          placeholder="Prompt"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
        />
        <button
          className={s.tool + " border"}
          onClick={() => void engine.execute({ kind: "prompt", source: prompt, input: model + " " + temperature })}
        >
          Test prompt
        </button>
        <p>{engine.result?.text}</p>
      </div>
    );
  if (panel === "Contents")
    return nb ? (
      <div>
        {checkBook(nb.text).cells.map((c, i) => (
          <button
            key={i}
            className={s.tool + " !block max-w-full truncate"}
            onClick={() => document.getElementById("cell-" + i)?.scrollIntoView({ block: "center" })}
          >
            {i + 1}. {c.source.slice(0, 42) || c.cell_type}
          </button>
        ))}
      </div>
    ) : (
      <p>Open a notebook to see its outline.</p>
    );
  if (panel === "Model files") {
    const models = p.files.filter((f) => /\.(onnx|h5|pt|pkl|safetensors|keras|bin)$/i.test(f.path));
    return models.length ? (
      models.map((f) => (
        <button className={s.tool} key={f.path} onClick={() => open(f.path)}>
          {f.path}
        </button>
      ))
    ) : (
      <p>Upload model files from Explorer.</p>
    );
  }
  if (panel === "History")
    return (
      <pre className="whitespace-pre-wrap">{engine.history.join("\n") || "No executions in this session."}</pre>
    );
  if (panel === "Packages")
    return (
      <p>
        Demo environment · {p.tech}
        <br />
        {p.lab.gpu ? "numpy · pandas · torch · matplotlib" : "Standard library"}
      </p>
    );
  if (panel === "Variables")
    return <p>{engine.result ? "Demo · df (4 × 3) · accuracy (0.934)" : "Run a cell for example variables."}</p>;
  if (panel === "Infrastructure")
    return (
      <p>
        Demo cluster · {online(session.phase) ? "2 pods ready" : "Offline"}
        <br />
        No cloud account connected.
      </p>
    );
  return (
    <div className="space-y-3">
      <p>
        {p.lab.name} · {p.mode} · {p.tech}
      </p>
      <p>{p.description}</p>
      <p>
        {p.program} · {p.batch}
      </p>
      <p>
        {p.category} · {p.status}
      </p>
      {p.team && <a href={"/student/projects/" + p.team + "/board"}>Team board ↗</a>}
    </div>
  );
}
