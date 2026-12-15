"use client";

/**
 * The editor of the selected cell: one Monaco instance for the whole notebook, as Colab does, so a 60-cell notebook
 * does not create 60 editors. It grows with its content. Jupyter's keys run the cell (Shift+Enter, Ctrl+Enter,
 * Alt+Enter) and Esc leaves edit mode. Python completion (Tab after a name, as in Jupyter) and hover help come from the
 * kernel (`complete_request`, `inspect_request`). Other cells show `Colorized` code.
 */
import { useEffect, useRef, useState } from "react";
import type { editor as MonacoEditorNs } from "monaco-editor";
import type { KernelClient } from "../../transport/kernel";
import { type MonacoApi, loadMonaco, MonacoEditor } from "../workspace/monaco";

export type RunKind = "stay" | "next" | "insert";

const LINE_HEIGHT = 20;
const PADDING = 8;

const OPTIONS: MonacoEditorNs.IStandaloneEditorConstructionOptions = {
  fontSize: 14,
  lineHeight: LINE_HEIGHT,
  fontFamily: "'JetBrains Mono', 'Cascadia Code', Consolas, monospace",
  minimap: { enabled: false },
  scrollBeyondLastLine: false,
  automaticLayout: true,
  wordWrap: "on",
  lineNumbers: "off",
  glyphMargin: false,
  folding: false,
  lineDecorationsWidth: 8,
  renderLineHighlight: "none",
  overviewRulerLanes: 0,
  hideCursorInOverviewRuler: true,
  padding: { top: PADDING, bottom: PADDING },
  scrollbar: { vertical: "hidden", horizontal: "auto", alwaysConsumeMouseWheel: false },
  tabSize: 4,
  fixedOverflowWidgets: true,
  // Completion as in Jupyter: on Tab (or Ctrl+Space), never popping up while typing, so Enter always starts a new line
  quickSuggestions: false,
  suggestOnTriggerCharacters: false,
  wordBasedSuggestions: "off",
  acceptSuggestionOnEnter: "off",
};

/** Kernels by Monaco model URI, so one set of language providers serves every notebook. */
const kernelsByModel = new Map<string, KernelClient>();
let providersFor: MonacoApi | undefined;

function registerKernelProviders(monaco: MonacoApi): void {
  if (providersFor === monaco) return;
  providersFor = monaco;
  monaco.languages.registerCompletionItemProvider("python", {
    triggerCharacters: ["."],
    async provideCompletionItems(model, position) {
      const client = kernelsByModel.get(model.uri.toString());
      if (!client || client.status === "busy") return { suggestions: [] };   // a busy kernel answers after the cell
      try {
        const r = await client.complete(model.getValue(), model.getOffsetAt(position));
        const start = model.getPositionAt(r.cursorStart);
        const range = { startLineNumber: start.lineNumber, startColumn: start.column, endLineNumber: position.lineNumber, endColumn: position.column };
        return { suggestions: r.matches.map((m) => ({ label: m, insertText: m, kind: monaco.languages.CompletionItemKind.Variable, range })) };
      } catch {
        return { suggestions: [] };
      }
    },
  });
  monaco.languages.registerHoverProvider("python", {
    async provideHover(model, position) {
      const client = kernelsByModel.get(model.uri.toString());
      if (!client || client.status !== "idle" || !model.getWordAtPosition(position)) return null;
      try {
        const text = await client.inspect(model.getValue(), model.getOffsetAt(position));
        return text ? { contents: [{ value: "```text\n" + text.slice(0, 4000) + "\n```" }] } : null;
      } catch {
        return null;
      }
    },
  });
}

export default function CellEditor({ uri, value, language, kernel, focus, onChange, onRun, onEscape, onFocus, label }: {
  uri: string; value: string; language: "python" | "markdown" | "plaintext"; kernel: KernelClient | null; focus: boolean; label: string;
  /** `source`: the editor's text now (React's copy may be a few keystrokes behind). */
  onChange(v: string): void; onRun(kind: RunKind, source: string): void; onEscape(): void; onFocus(): void;
}) {
  const cbs = useRef({ onRun, onEscape, onFocus });
  useEffect(() => { cbs.current = { onRun, onEscape, onFocus }; });
  const editorRef = useRef<MonacoEditorNs.IStandaloneCodeEditor | null>(null);
  const [height, setHeight] = useState(() => Math.max(1, value.split("\n").length) * LINE_HEIGHT + 2 * PADDING);

  useEffect(() => {
    if (!kernel) return;
    kernelsByModel.set(uri, kernel);
    return () => { if (kernelsByModel.get(uri) === kernel) kernelsByModel.delete(uri); };
  }, [uri, kernel]);

  useEffect(() => { if (focus) editorRef.current?.focus(); }, [focus]);

  return (
    <div style={{ height }} className="min-w-0" data-testid="nb-editor">
      {/* Uncontrolled: Monaco holds the text while the cell is edited. A controlled `value` lags fast typing, and the
          wrapper then writes the stale text back over the newer characters. Outside changes remount (Notebook's key). */}
      <MonacoEditor height="100%" path={uri} language={language} defaultValue={value} theme="vs-dark" options={{ ...OPTIONS, ariaLabel: label }}
        onChange={(v) => onChange(v ?? "")}
        onMount={(ed, monaco) => {
          editorRef.current = ed;
          if (ed.getValue() !== value) ed.setValue(value);   // a model kept from before starts from the cell's text
          registerKernelProviders(monaco as unknown as MonacoApi);
          ed.onDidFocusEditorText(() => cbs.current.onFocus());
          ed.onDidContentSizeChange((e) => setHeight(Math.max(LINE_HEIGHT + 2 * PADDING, e.contentHeight)));
          const { KeyMod, KeyCode } = monaco;
          ed.addCommand(KeyMod.Shift | KeyCode.Enter, () => cbs.current.onRun("next", ed.getValue()));
          ed.addCommand(KeyMod.CtrlCmd | KeyCode.Enter, () => cbs.current.onRun("stay", ed.getValue()));
          ed.addCommand(KeyMod.Alt | KeyCode.Enter, () => cbs.current.onRun("insert", ed.getValue()));
          // Tab after a name or a dot completes it; anywhere else it indents
          ed.addCommand(KeyCode.Tab, () => {
            const pos = ed.getPosition();
            const before = pos ? ed.getModel()?.getLineContent(pos.lineNumber).slice(0, pos.column - 1) ?? "" : "";
            if (/[\w.]$/.test(before)) ed.trigger("keyboard", "editor.action.triggerSuggest", {});
            else ed.trigger("keyboard", "tab", null);
          }, "editorTextFocus && !suggestWidgetVisible && !inSnippetMode && !editorHasSelection");
          ed.addCommand(KeyCode.Escape, () => cbs.current.onEscape(), "!suggestWidgetVisible && !findWidgetVisible && !parameterHintsVisible");
          if (focus) {
            ed.focus();
            const end = ed.getModel()?.getFullModelRange().getEndPosition();
            if (end) ed.setPosition(end);
          }
        }} />
    </div>
  );
}

/** A cell that is not being edited: Monaco's colouring as static HTML (Monaco escapes the code it colours). */
export function Colorized({ code, language }: { code: string; language: "python" | "markdown" }) {
  const [html, setHtml] = useState<{ from: string; html: string } | null>(null);
  useEffect(() => {
    let live = true;
    loadMonaco()
      .then((m) => m.editor.colorize(code, language, { tabSize: 4 }))
      .then((h) => { if (live) setHtml({ from: code, html: h }); }, () => {});
    return () => { live = false; };
  }, [code, language]);
  const cls = "min-h-9 overflow-x-auto whitespace-pre-wrap break-words px-4 py-2 font-mono text-body leading-5 text-term-text";
  if (html?.from !== code) return <pre className={cls}>{code}</pre>;
  return <pre className={cls} dangerouslySetInnerHTML={{ __html: html.html }} />;
}
