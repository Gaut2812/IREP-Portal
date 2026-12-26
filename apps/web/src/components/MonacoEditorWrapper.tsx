"use client";

import React from "react";
import dynamic from "next/dynamic";

const MONACO_LANG_MAP: Record<string, string> = {
  python: "python",
  java: "java",
  cpp: "cpp",
  javascript: "javascript",
};

// Monaco is served by this app (scripts/prepare-browser-assets.mjs), not from cdn.jsdelivr.net: much faster and works offline
const Editor = dynamic(async () => {
  const { default: MonacoEditor, loader } = await import("@monaco-editor/react");
  loader.config({ paths: { vs: "/monaco/vs" } });
  return MonacoEditor;
}, {
  ssr: false,
  loading: () => (
    <div className="w-full h-full bg-[#1B2236] animate-pulse flex items-center justify-center text-xs text-muted font-mono">
      Loading Code Editor...
    </div>
  ),
});

interface MonacoEditorWrapperProps {
  value: string;
  language: string;
  onChange: (val: string) => void;
  readOnly?: boolean;
  fontSize?: number;
  minimap?: boolean;
}

export const MonacoEditorWrapper: React.FC<MonacoEditorWrapperProps> = ({
  value,
  language,
  onChange,
  readOnly = false,
  fontSize = 14,
  minimap = false,
}) => {
  const monacoLang = MONACO_LANG_MAP[language] || "python";

  return (
    <div className="w-full h-full min-w-0 min-h-0">
      <Editor
        height="100%"
        width="100%"
        language={monacoLang}
        value={value}
        theme="vs-dark"
        onChange={(val) => onChange(val || "")}
        options={{
          fontSize,
          fontFamily: "'JetBrains Mono', 'Fira Code', 'Cascadia Code', Consolas, monospace",
          fontLigatures: true,
          minimap: { enabled: minimap },
          bracketPairColorization: { enabled: true },
          guides: { bracketPairs: true, indentation: true },
          autoClosingBrackets: "always",
          formatOnPaste: true,
          quickSuggestions: true,
          smoothScrolling: true,
          scrollBeyondLastLine: false,
          wordWrap: "off",
          lineNumbers: "on",
          renderLineHighlight: "line",
          cursorStyle: "line",
          automaticLayout: true,
          tabSize: 4,
          insertSpaces: true,
          readOnly,
          padding: { top: 12, bottom: 12 },
          scrollbar: {
            verticalScrollbarSize: 8,
            horizontalScrollbarSize: 8,
          },
          overviewRulerLanes: 0,
        }}
      />
    </div>
  );
};

