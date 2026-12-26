import { useEffect, useState } from "react";
import { Button, Input } from "@/components/ui";
import { access, type Weight } from "./access";
import { message } from "./model";

/** Whether approved lab assignments count in the readiness score of a college. Off until somebody sets it here. */
export default function ReadinessWeight() {
  const [rows, setRows] = useState<Weight[]>();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState("");
  useEffect(() => {
    let live = true;
    access.weights().then((r) => live && setRows(r), (e) => live && setText(message(e)));
    return () => { live = false; };
  }, []);
  async function save(row: Weight, percent: number) {
    setBusy(row.id);
    try {
      await access.weigh(row.id, percent);
      setRows((all) => all?.map((r) => (r.id === row.id ? { ...r, percent } : r)));
      setText(`${row.name}: ${percent ? `lab assignments count ${percent}% from the next calculation` : "lab assignments do not count"}. The change is in the audit log.`);
    } catch (e) {
      setText(message(e));
    } finally {
      setBusy("");
    }
  }
  return (
    <section className="space-y-3 rounded-card border border-line bg-surface p-5" data-testid="readiness-weight">
      <h2 className="text-heading font-semibold">Lab assignments in the readiness score</h2>
      <p className="text-muted">
        Only the newest submission of an assignment counts, and only after a trainer approved it. The other parts keep their
        proportions. A student without an approved assignment neither gains nor loses. Scores of the past do not change. 0 switches it off.
      </p>
      {text && <p role="status">{text}</p>}
      {rows?.map((row) => (
        <form key={row.id} className="flex flex-wrap items-center gap-3 border-t border-line-soft pt-3" onSubmit={(e) => {
          e.preventDefault();
          const percent = Number(new FormData(e.currentTarget).get("percent"));
          if (confirm(percent ? `Count lab assignments with ${percent}% in the readiness score of ${row.name}?` : `Switch off lab assignments in the readiness score of ${row.name}?`)) void save(row, percent);
        }}>
          <b className="mr-auto font-medium">{row.name}</b>
          <span>{row.percent ? `Counts ${row.percent}%` : "Off"}</span>
          <label className="flex items-center gap-2">Share in % <Input key={row.percent} className="w-20" aria-label={"Share for " + row.name} name="percent" type="number" min={0} max={30} step={1} required defaultValue={row.percent} /></label>
          <Button size="sm" type="submit" disabled={busy === row.id}>Save</Button>
        </form>
      ))}
    </section>
  );
}
