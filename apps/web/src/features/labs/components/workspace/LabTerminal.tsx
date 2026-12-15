"use client";

/**
 * One terminal of a lab (step 6): xterm.js on a TerminalTransport. It asks the API for a grant (reattaching to
 * `terminalId` when given), so a reload or a remount finds the same shell. Reports status and latency upward for
 * the reconnect strip and the status bar. Loaded with next/dynamic (no SSR).
 *
 * Never log terminal data (plan v1.5 §7).
 */
import { useEffect, useRef } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import "@xterm/xterm/css/xterm.css";
import { labsApi } from "../../api/endpoints";
import { createTerminalTransport, type TerminalTransport, type TransportStatus } from "../../transport";

export interface TerminalEvents {
  onStatus?: (s: TransportStatus, tryNo?: number) => void;
  onLatency?: (ms: number) => void;
}

function themeFromTokens() {
  const css = getComputedStyle(document.documentElement);
  const v = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
  return {
    background: v("--color-term-bg", "#1E2235"),
    foreground: v("--color-term-text", "#E2E8F0"),
    cursor: v("--color-term-prompt", "#34D399"),
    selectionBackground: v("--color-term-line", "#2A3047"),
    green: v("--color-term-prompt", "#34D399"),
    brightGreen: v("--color-term-prompt", "#34D399"),
    blue: v("--color-term-path", "#93C5FD"),
    brightBlue: v("--color-term-path", "#93C5FD"),
  };
}

export default function LabTerminal({ sessionId, terminalId, active, onStatus, onLatency }: {
  sessionId: string; terminalId: string; active: boolean;
} & TerminalEvents) {
  const host = useRef<HTMLDivElement>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const termRef = useRef<Terminal | null>(null);
  const cbs = useRef({ onStatus, onLatency });
  useEffect(() => { cbs.current = { onStatus, onLatency }; });

  useEffect(() => {
    if (!host.current) return;
    let alive = true;
    let transport: TerminalTransport | undefined;
    const term = new Terminal({
      fontFamily: "'JetBrains Mono', 'Cascadia Code', Consolas, monospace",
      fontSize: 14,
      lineHeight: 1.25,
      cursorBlink: true,
      scrollback: 5000,
      theme: themeFromTokens(),
      allowProposedApi: false,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.loadAddon(new WebLinksAddon());
    term.open(host.current);
    // Ctrl+Shift+Esc leaves the terminal (plan §7): Tab is the shell's, so keyboard users need a way out.
    term.attachCustomKeyEventHandler((e) => {
      if (e.type === "keydown" && e.key === "Escape" && e.ctrlKey && e.shiftKey) {
        term.blur();
        host.current?.closest("[data-testid=lab-workspace],[data-testid=assessment-workspace]")?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus();
        return false;
      }
      return true;
    });
    fit.fit();
    termRef.current = term;
    fitRef.current = fit;

    (async () => {
      try {
        const grant = await labsApi.openTerminal(sessionId, { terminalId });
        if (!alive) return;
        transport = await createTerminalTransport(grant);
        if (!alive) { transport.close(); return; }
        transport.onData((d) => term.write(d));
        transport.onStatus((s, info) => cbs.current.onStatus?.(s, info?.code));
        transport.onLatency((ms) => cbs.current.onLatency?.(ms));
        term.onData((d) => transport?.send(d));
        term.onResize(({ cols, rows }) => transport?.resize(cols, rows));
        transport.connect({ wsUrl: grant.wsUrl, ticket: grant.ticket, token: grant.token, terminalName: grant.terminalName, cols: term.cols, rows: term.rows });
      } catch {
        if (alive) cbs.current.onStatus?.("failed");
      }
    })();

    const ro = new ResizeObserver(() => { try { fit.fit(); } catch { /* hidden */ } });
    ro.observe(host.current);
    return () => {
      alive = false;
      ro.disconnect();
      transport?.close();
      term.dispose();
      termRef.current = null;
    };
  }, [sessionId, terminalId]);

  useEffect(() => {
    if (!active) return;
    requestAnimationFrame(() => {
      try { fitRef.current?.fit(); } catch { /* not laid out yet */ }
      termRef.current?.focus();
    });
  }, [active]);

  return <div ref={host} className="h-full w-full bg-term-bg p-2" data-testid={`terminal-${terminalId}`} aria-label="Terminal" />;
}
