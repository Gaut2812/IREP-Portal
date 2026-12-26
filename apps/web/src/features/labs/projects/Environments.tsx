import { useEffect, useState } from "react";
import { Badge, Button } from "@/components/ui";
import { access, type EnvironmentInfo, type Rule } from "./access";
import { message } from "./model";

/** Choose the lab environments of a batch (trainer) or a training program (IREP staff). */
export default function Environments({ scope }: { scope: "batches" | "programs" }) {
  const [all, setAll] = useState<EnvironmentInfo[]>([]);
  const [rows, setRows] = useState<Rule[]>();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let live = true;
    access
      .environments()
      .then((r) => {
        if (!live) return;
        setAll(r.environments);
        setRows(r[scope] ?? []);
      })
      .catch((e) => live && setError(message(e)));
    return () => {
      live = false;
    };
  }, [scope, retry]);
  async function save(row: Rule, environments: string[] | null) {
    setBusy(row.id);
    setError("");
    // Show the choice at once; the reload puts the server's answer in place, also after a failure.
    if (environments) setRows((all) => all?.map((r) => (r.id === row.id ? { ...r, environments, custom: true } : r)));
    try {
      await access.assign(scope, row.id, environments);
    } catch (e) {
      setError(message(e));
    } finally {
      setRetry((n) => n + 1);
      setBusy("");
    }
  }
  return (
    <section className="p-5 space-y-3 bg-white rounded-card border border-line" data-testid="lab-environments">
      <h2 className="text-heading font-semibold">
        Lab environments per {scope === "batches" ? "batch" : "training program"}
      </h2>
      <p className="text-muted">
        Students can open only the selected environments. An assignment also opens its own lab for its batch.
        {scope === "programs" && " A trainer’s choice for a batch replaces the program’s."}
      </p>
      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
      {rows?.length === 0 && <p>{scope === "batches" ? "No batch is assigned to you." : "No training programs yet."}</p>}
      {rows?.map((row) => (
        <fieldset key={row.id} disabled={busy === row.id} className="border-t border-line pt-3">
          <legend className="sr-only">{row.name}</legend>
          <div className="flex flex-wrap items-center gap-2 mb-2">
            <strong>{row.name}</strong>
            <Badge tone={row.custom ? "brand" : "neutral"}>{row.custom ? "Limited" : "Default"}</Badge>
            {row.custom && (
              <Button size="sm" variant="ghost" onClick={() => void save(row, null)}>
                Use default
              </Button>
            )}
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            {all.map((e) => {
              const on = row.environments.includes(e.key);
              return (
                <label key={e.key} className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={on}
                    // At least one environment must stay.
                    disabled={on && row.environments.length === 1}
                    onChange={() =>
                      void save(
                        row,
                        on ? row.environments.filter((k) => k !== e.key) : [...row.environments, e.key],
                      )
                    }
                  />
                  {e.name}
                </label>
              );
            })}
          </div>
        </fieldset>
      ))}
    </section>
  );
}
