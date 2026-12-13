"use client";

/** Monaco for the lab screens, served by this app from /monaco/vs and loaded only when first shown. */
import dynamic from "next/dynamic";
import { labsCopy } from "@/components/labs/copy";

export const MonacoEditor = dynamic(() => import("@monaco-editor/react").then((m) => {
  m.loader.config({ paths: { vs: "/monaco/vs" } });
  return m.default;
}), { ssr: false, loading: () => <p className="p-4 text-label text-term-text">{labsCopy.workspace.loading_editor}</p> });

export const EDITOR_OPTIONS = {
  fontSize: 14,
  fontFamily: "'JetBrains Mono', 'Cascadia Code', Consolas, monospace",
  minimap: { enabled: false },
  scrollBeyondLastLine: false,
  automaticLayout: true,
  tabSize: 2,
} as const;
