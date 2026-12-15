"use client";

/** Monaco for the lab screens, served by this app from /monaco/vs and loaded only when first shown. */
import dynamic from "next/dynamic";
import { labsCopy } from "@/components/labs/copy";

export type MonacoApi = typeof import("monaco-editor");

let loaded: Promise<MonacoApi> | undefined;
let configured = false;

/**
 * Monaco cancels its own pending work with a `CancellationError` (name and message "Canceled") and does not always
 * catch it: the word highlighter's delayer rejects when an editor goes away within its delay, which in a notebook
 * happens on every Shift+Enter right after typing. VS Code ignores these globally; so do the lab screens, so they do
 * not show up as uncaught errors (or as an issue in the Next dev overlay). Every other rejection is left alone.
 */
function ignoreMonacoCancellations(): void {
  if (typeof window === "undefined") return;
  window.addEventListener("unhandledrejection", (e) => {
    const r: unknown = e.reason;
    if (r instanceof Error && r.name === "Canceled" && r.message === "Canceled") e.preventDefault();
  });
}

function configure(m: typeof import("@monaco-editor/react")): void {
  if (configured) return;
  configured = true;
  m.loader.config({ paths: { vs: "/monaco/vs" } });
  ignoreMonacoCancellations();
}

/** The Monaco API itself (for colourising and language providers), from the same /monaco/vs copy the editor uses. */
export function loadMonaco(): Promise<MonacoApi> {
  loaded ??= import("@monaco-editor/react").then(async (m) => {
    configure(m);
    return (await m.loader.init()) as unknown as MonacoApi;
  });
  return loaded;
}

export const MonacoEditor = dynamic(() => import("@monaco-editor/react").then((m) => {
  configure(m);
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
