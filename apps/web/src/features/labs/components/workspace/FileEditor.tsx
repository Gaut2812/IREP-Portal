"use client";

/**
 * A file tab of the workspace: Monaco (served by this app from /monaco/vs, loaded only when a file is opened),
 * reading and writing through the files API. Ctrl+S saves; the tab shows "Unsaved" until then.
 */
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Save } from "lucide-react";
import { fill, labError, labsCopy } from "@/components/labs/copy";
import { LabsApiError } from "../../api/client";
import { labsApi } from "../../api/endpoints";
import { labsKeys } from "../../api/queries";
import { EDITOR_OPTIONS, MonacoEditor } from "./monaco";

const c = labsCopy.workspace;

const LANG: Record<string, string> = {
  sh: "shell", bash: "shell", py: "python", js: "javascript", ts: "typescript", json: "json", md: "markdown",
  yaml: "yaml", yml: "yaml", csv: "plaintext", txt: "plaintext", html: "html", css: "css", sql: "sql", conf: "ini",
  // Terraform (Cloud Lab, plan §5.5): Monaco's own HCL grammar
  tf: "hcl", tfvars: "hcl", hcl: "hcl", tfstate: "json",
};
export function languageFor(path: string): string {
  const base = path.split("/").pop() ?? "";
  if (base === "Dockerfile") return "dockerfile";
  if (base.startsWith(".bash")) return "shell";
  return LANG[base.split(".").pop()?.toLowerCase() ?? ""] ?? "plaintext";
}

export default function FileEditor({ sessionId, path, active, onDirty, onMessage, readOnly = false }: {
  sessionId: string; path: string; active: boolean; onDirty: (dirty: boolean) => void; readOnly?: boolean;
  onMessage: (text: string, tone?: "info" | "error") => void;
}) {
  const qc = useQueryClient();
  const file = useQuery({ queryKey: labsKeys.file(sessionId, path), queryFn: () => labsApi.readFile(sessionId, path), staleTime: Infinity });
  const [text, setText] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const value = text ?? file.data ?? "";
  const dirty = text !== null && text !== file.data;
  useEffect(() => { onDirty(dirty); }, [dirty, onDirty]);

  const save = async () => {
    if (text === null) return;
    setSaving(true);
    try {
      await labsApi.writeFile(sessionId, path, text);
      qc.setQueryData(labsKeys.file(sessionId, path), text);
      setText(null);
      onMessage(fill(c.saved, { name: path }));
    } catch (e) {
      onMessage(e instanceof LabsApiError && e.code ? labError(e.code) : fill(c.save_failed, { name: path }), "error");
    } finally {
      setSaving(false);
    }
  };

  useEffect(() => {
    if (!active || readOnly) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") { e.preventDefault(); save(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (file.isError) {
    const err = file.error;
    return <p className="p-4 text-body text-term-text">{err instanceof LabsApiError && err.code === "FILE_TOO_LARGE" ? c.binary_file : labsCopy.common.something_wrong}</p>;
  }
  return (
    <div className="flex h-full flex-col bg-term-bg" data-testid={`editor-${path}`}>
      <div className="flex items-center justify-between border-b border-term-line px-3 py-1.5 font-mono text-label text-term-text">
        <span className="truncate">~/{path}{dirty && <span className="ml-2 text-warning">● {c.unsaved}</span>}</span>
        {!readOnly && <button type="button" onClick={save} disabled={!dirty || saving} className="flex items-center gap-1 rounded-tile px-2 py-1 hover:bg-term-line disabled:opacity-40" data-testid="save-file">
          <Save className="h-3.5 w-3.5" aria-hidden />{c.save}
        </button>}
      </div>
      <div className="min-h-0 flex-1">
        {file.isPending ? <p className="p-4 text-label text-term-text">{c.loading_editor}</p> : (
          <MonacoEditor height="100%" path={`lab://${sessionId}/${path}`} language={languageFor(path)} value={value} theme="vs-dark"
            onChange={(v) => setText(v ?? "")} options={{ ...EDITOR_OPTIONS, readOnly }} />
        )}
      </div>
    </div>
  );
}
