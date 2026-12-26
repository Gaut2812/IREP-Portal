"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { CodeXml, Plus, Trash2 } from "lucide-react";
import { Dialog } from "@/components/portfolio/Showcase";
import { fetchApi } from "@/lib/api";
import { errorText, field, primary, secondary, type Detail } from "@/app/trainer/reviews/model";

export default function SubmitCode({
  taskId,
  review,
  done,
}: {
  taskId: string;
  review?: Detail;
  done?: () => void;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [files, setFiles] = useState([{ filename: "", code: "" }]);
  const title = review ? "Submit corrected code" : "Submit code";
  function show() {
    const prior = review?.files
      .filter((f) => f.source_text !== null || review.pr.origin === "demo")
      .map((f) => ({ filename: f.filename, code: f.source_text || "" }));
    setFiles(prior?.length ? prior : [{ filename: "", code: "" }]);
    setError("");
    setOpen(true);
  }
  return (
    <>
      <button type="button" className={secondary} onClick={show}>
        <CodeXml size={15} />
        {title}
      </button>
      {open && (
        <Dialog wide title={title} busy={busy} close={() => setOpen(false)}>
          <form
            className="space-y-4"
            onSubmit={async (e) => {
              e.preventDefault();
              if (busy) return;
              setBusy(true);
              setError("");
              try {
                const result = await fetchApi<{ id: string }>("/student/tasks/" + taskId + "/code", {
                  method: "POST",
                  body: JSON.stringify({ files, revision: review?.revision || 0 }),
                });
                setOpen(false);
                if (done) done();
                else router.push("/student/projects/reviews/" + result.id);
              } catch (e) {
                setError(errorText(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            <p className="text-muted text-xs">
              Submit complete source files to your trainer in IREP. Keep credentials and private data out of your
              submission.
            </p>
            {files.map((file, i) => {
              function edit(key: string, value: string) {
                setFiles(files.map((f, j) => (j === i ? { ...f, [key]: value } : f)));
              }
              return (
                <fieldset key={i} className="space-y-2">
                  <div className="flex items-end gap-3">
                    <label className="flex-1 font-semibold">
                      File name
                      <input
                        required
                        className={field}
                        maxLength={255}
                        placeholder="src/main.py"
                        value={file.filename}
                        onChange={(e) => edit("filename", e.target.value)}
                      />
                    </label>
                    {files.length > 1 && (
                      <button
                        type="button"
                        aria-label="Remove file"
                        className={secondary}
                        onClick={() => setFiles(files.filter((_, j) => j !== i))}
                      >
                        <Trash2 size={16} />
                      </button>
                    )}
                  </div>
                  <label className="block font-semibold">
                    Source code
                    <textarea
                      className={field + " font-mono leading-5"}
                      rows={10}
                      required
                      spellCheck={false}
                      maxLength={50000}
                      value={file.code}
                      onChange={(e) => edit("code", e.target.value)}
                    />
                  </label>
                </fieldset>
              );
            })}
            {error && (
              <p role="alert" className="text-danger">
                {error}
              </p>
            )}
            <div className="flex flex-wrap gap-2 justify-between">
              {files.length < 10 && (
                <button
                  type="button"
                  className={secondary}
                  onClick={() => setFiles([...files, { filename: "", code: "" }])}
                >
                  <Plus size={14} />
                  Add file
                </button>
              )}
              <button disabled={busy} className={primary} type="submit">
                Send for code review
              </button>
            </div>
          </form>
        </Dialog>
      )}
    </>
  );
}
