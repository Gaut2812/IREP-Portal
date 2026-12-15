"use client";

/**
 * The trainer's live view of a student's terminal (risk 3). xterm with stdin disabled and no onData handler, on a
 * SpectateTransport, which has no send method at all. If read-only cannot be confirmed it shows "Live view
 * unavailable" and nothing else. Loaded with next/dynamic (no SSR).
 */
import { useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { labsCopy } from "@/components/labs/copy";
import type { SpectateLink } from "../../api/schemas";
import { createSpectateTransport } from "../../transport/spectate";

const b = labsCopy.board;

export default function SpectateTerminal({ link }: { link: SpectateLink }) {
  const host = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<"connecting" | "open" | "unavailable" | "closed">("connecting");

  useEffect(() => {
    if (!host.current) return;
    let alive = true;
    const css = getComputedStyle(document.documentElement);
    const v = (n: string, f: string) => css.getPropertyValue(n).trim() || f;
    const term = new Terminal({
      disableStdin: true, cursorBlink: false, fontSize: 13, scrollback: 3000,
      fontFamily: "'JetBrains Mono', 'Cascadia Code', Consolas, monospace",
      theme: { background: v("--color-term-bg", "#1E2235"), foreground: v("--color-term-text", "#E2E8F0"), cursor: v("--color-term-bg", "#1E2235") },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(host.current);
    fit.fit();
    const ro = new ResizeObserver(() => { try { fit.fit(); } catch { /* hidden */ } });
    ro.observe(host.current);
    let transport: Awaited<ReturnType<typeof createSpectateTransport>> | undefined;
    createSpectateTransport(link).then((t) => {
      if (!alive) { t.close(); return; }
      transport = t;
      t.onData((d) => term.write(d));
      t.onStatus((s) => {
        if (!alive) return;
        if (s === "unavailable") { setStatus("unavailable"); t.close(); }
        else if (s === "open") setStatus("open");
        else if (s === "closed" || s === "failed") setStatus((x) => (x === "unavailable" ? x : "closed"));
      });
      t.connect({ wsUrl: link.wsUrl, ticket: link.ticket, token: link.token, terminalName: link.terminalName });
    }).catch(() => alive && setStatus("unavailable"));
    return () => { alive = false; ro.disconnect(); transport?.close(); term.dispose(); };
  }, [link]);

  return (
    <div className="relative h-full min-h-[260px] overflow-hidden rounded-tile bg-term-bg" data-testid="spectate-terminal" data-status={status}>
      <div ref={host} className={status === "unavailable" ? "hidden" : "h-full w-full p-2"} aria-label="Live view, read only" />
      {status === "unavailable" && <p role="alert" className="p-4 text-body text-term-text" data-testid="view-unavailable">{b.view_unavailable}</p>}
      {status === "connecting" && <p className="absolute inset-x-0 top-3 text-center text-label text-term-text opacity-70">{b.connecting_view}</p>}
    </div>
  );
}
