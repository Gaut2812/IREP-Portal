import { useState } from "react";
import { Button, Field } from "@/components/ui";
import LabDialog from "../components/common/LabDialog";
import { date, id, message, type Entry, type Project, type Snapshot } from "./model";
import { download, encodeFiles, upload, validate } from "./storage";
import { assignments } from "./services";

export default function Submit({
  p,
  session,
  history,
  save,
  close,
}: {
  p: Project;
  session?: string;
  history: Snapshot[];
  save: (s: Snapshot) => Promise<void>;
  close: () => void;
}) {
  const [description, setDescription] = useState(p.description);
  const [outcomes, setOutcomes] = useState("");
  const [attachments, setAttachments] = useState<Entry[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const shared = p.assignment && !p.assignment.startsWith("sample-");
  const allowed =
    !history.length ||
    history[0].status === "Changes requested" ||
    (!shared && !["Approved", "Completed"].includes(history[0].status));
  async function send() {
    setBusy(true);
    setError("");
    try {
      const files = validate([...p.files, ...attachments]);
      const snapshot: Snapshot = {
        id: id(),
        assignment: p.assignment,
        project: p.id,
        name: p.name,
        description,
        outcomes,
        files,
        when: Date.now(),
        status: history.length ? "Resubmitted" : "Submitted",
      };
      if (shared) Object.assign(snapshot, await assignments.submit(snapshot, session));
      await save(snapshot);
      close();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <LabDialog
      title="Submit project"
      eyebrow={p.volume ? "Saved files · no readiness credit" : "Local draft · no readiness credit"}
      onClose={close}
      actions={
        <Button
          onClick={send}
          disabled={busy || !allowed || !outcomes.trim() || !description.trim() || !p.files.length}
        >
          {history.length ? "Resubmit" : "Submit snapshot"}
        </Button>
      }
    >
      <div className="space-y-3 max-h-[55dvh] overflow-auto">
        <p>
          {shared
            ? "Shares all project files with your assigned trainer. The trainer’s checks run if your workspace is open. Maximum 5 MB including encoding."
            : "This is your own project. It is kept in your submission history and is not sent to a trainer. Open an assignment to hand work in."}
        </p>
        {allowed && (
          <>
            <Field label="Project description">
              <textarea
                className="w-full border border-line rounded-tile p-2"
                maxLength={4000}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </Field>
            <Field label="Outcomes">
              <textarea
                className="w-full border border-line rounded-tile p-2"
                maxLength={4000}
                value={outcomes}
                onChange={(e) => setOutcomes(e.target.value)}
              />
            </Field>
            <Field label="Supporting files & screenshots">
              <input
                type="file"
                multiple
                onChange={(e) => {
                  setAttachments([]);
                  if (e.target.files) {
                    setBusy(true);
                    void upload(e.target.files, undefined, "attachments/")
                      .then(setAttachments)
                      .catch((e) => setError(message(e)))
                      .finally(() => setBusy(false));
                  }
                }}
              />
            </Field>
          </>
        )}
        <h3 className="font-semibold">Submission history</h3>
        {!history.length && <p>No snapshots yet.</p>}
        {history.map((h) => (
          <div className="border-t border-line pt-2" key={h.id}>
            <strong>
              {h.status} · {date(h.when)} {h.marks != null && " · " + h.marks + "/100"}
            </strong>
            <p>{h.outcomes}</p>
            <p>{h.feedback}</p>
            {!!h.results?.length && (
              <p>
                Checks: {h.results.map((c) => (c.ok ? "✓ " : "✗ ") + c.name).join(" · ")}
              </p>
            )}
            <button
              className="text-brand"
              onClick={async () =>
                download("submission.json", JSON.stringify({ ...h, files: await encodeFiles(h.files) }))
              }
            >
              Download snapshot
            </button>
          </div>
        ))}
        {error && (
          <p role="alert" className="text-danger">
            {error}
          </p>
        )}
      </div>
    </LabDialog>
  );
}
