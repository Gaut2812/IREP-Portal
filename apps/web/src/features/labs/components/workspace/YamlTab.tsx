"use client";

/**
 * YAML tab (UI reference p5): pick a YAML file from the home folder, edit it with Kubernetes completion and hover
 * (monaco-yaml, yamlLanguage.ts), Validate (server-side, the cluster's own rules) with the errors marked on their lines,
 * and save. Applying stays in the terminal (kubectl apply).
 */
import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { editor } from "monaco-editor";
import { CheckCircle2, AlertCircle, Save } from "lucide-react";
import { fill, labsCopy } from "@/components/labs/copy";
import { cn } from "@/lib/cn";
import { labsApi } from "../../api/endpoints";
import { labsKeys } from "../../api/queries";
import type { YamlValidation } from "../../api/schemas";
import { listHomeFiles } from "./homeFiles";
import { EDITOR_OPTIONS, MonacoEditor } from "./monaco";

const t = labsCopy.tools;
const w = labsCopy.workspace;
type Monaco = typeof import("monaco-editor");

export default function YamlTab({ sessionId, onMessage }: { sessionId: string; onMessage: (text: string, tone?: "info" | "error") => void }) {
  const qc = useQueryClient();
  const files = useQuery({
    queryKey: [...labsKeys.session(sessionId), "yaml-files"],
    queryFn: async () => (await listHomeFiles(sessionId)).filter((p) => /\.ya?ml$/i.test(p)),
    refetchInterval: 15_000,
  });
  const [path, setPath] = useState<string>();
  const current = path ?? files.data?.[0];
  const file = useQuery({
    queryKey: labsKeys.file(sessionId, current ?? ""), queryFn: () => labsApi.readFile(sessionId, current!), enabled: !!current, staleTime: Infinity,
  });
  const [text, setText] = useState<string | null>(null);
  const [result, setResult] = useState<YamlValidation | null>(null);
  const [checking, setChecking] = useState(false);
  const ed = useRef<{ editor: editor.IStandaloneCodeEditor; monaco: Monaco } | null>(null);
  const value = text ?? file.data ?? "";

  useEffect(() => {
    const m = ed.current;
    const model = m?.editor.getModel();
    if (!m || !model) return;
    m.monaco.editor.setModelMarkers(model, "lab-yaml", (result?.errors ?? []).map((e) => ({
      startLineNumber: Math.max(1, e.line), endLineNumber: Math.max(1, e.line), startColumn: 1, endColumn: model.getLineMaxColumn(Math.max(1, Math.min(e.line, model.getLineCount()))),
      message: e.message, severity: m.monaco.MarkerSeverity.Error,
    })));
  }, [result]);

  const choose = (p: string) => { setPath(p); setText(null); setResult(null); };
  const validate = async () => {
    setChecking(true);
    try { setResult(await labsApi.validateYaml(sessionId, value)); } catch { onMessage(labsCopy.common.something_wrong, "error"); } finally { setChecking(false); }
  };
  const save = async () => {
    if (!current || text === null) return;
    try {
      await labsApi.writeFile(sessionId, current, text);
      qc.setQueryData(labsKeys.file(sessionId, current), text);
      setText(null);
      onMessage(fill(w.saved, { name: current }));
    } catch { onMessage(fill(w.save_failed, { name: current }), "error"); }
  };

  if (files.data && !files.data.length) return <p className="p-6 text-body text-term-text">{t.yaml_none}</p>;
  return (
    <div className="flex h-full flex-col bg-term-bg" data-testid="yaml-tab">
      <div className="flex flex-wrap items-center gap-2 border-b border-term-line px-3 py-2 text-label text-term-text">
        <label htmlFor="yaml-file" className="opacity-70">{t.yaml_file}</label>
        <select id="yaml-file" value={current ?? ""} onChange={(e) => choose(e.target.value)}
          className="rounded-tile border border-term-line bg-term-chrome px-2 py-1 font-mono text-label text-term-text">
          {(files.data ?? []).map((p) => <option key={p} value={p}>~/{p}</option>)}
        </select>
        <div className="ml-auto flex gap-2">
          <button type="button" onClick={save} disabled={text === null || text === file.data} className="flex items-center gap-1 rounded-tile px-2 py-1 hover:bg-term-line disabled:opacity-40">
            <Save className="h-3.5 w-3.5" aria-hidden />{w.save}
          </button>
          <button type="button" onClick={validate} disabled={checking || !current} className="rounded-tile bg-action px-3 py-1 text-white hover:bg-action-hover disabled:opacity-50" data-testid="yaml-validate">
            {checking ? t.validating : t.validate}
          </button>
        </div>
      </div>
      <div className="min-h-0 flex-1">
        {current && file.data !== undefined && (
          <MonacoEditor height="100%" path={`lab://${sessionId}/${current}`} language="yaml" value={value} theme="vs-dark" options={EDITOR_OPTIONS}
            onChange={(v) => { setText(v ?? ""); setResult(null); }}
            onMount={(editor, monaco) => {
              ed.current = { editor, monaco };
              import("./yamlLanguage").then((m) => m.setupYaml(monaco)).catch(() => undefined);   // completion is a help, not a must
            }} />
        )}
      </div>
      {result && (
        <div className={cn("max-h-40 overflow-y-auto border-t border-term-line px-3 py-2 text-label", result.ok ? "text-term-prompt" : "text-danger-line")} role="status" data-testid="yaml-result">
          {result.ok ? (
            <p className="flex items-center gap-1.5"><CheckCircle2 className="h-4 w-4" aria-hidden />{fill(t.valid, { path: current ?? "" })}</p>
          ) : (
            <ul className="space-y-1">
              {result.errors.map((e, i) => (
                <li key={i} className="flex items-start gap-1.5">
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" aria-hidden />
                  <button type="button" className="text-left hover:underline" onClick={() => { ed.current?.editor.revealLineInCenter(e.line); ed.current?.editor.setPosition({ lineNumber: e.line, column: 1 }); ed.current?.editor.focus(); }}>
                    {fill(t.line, { n: e.line })}: {e.message}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
